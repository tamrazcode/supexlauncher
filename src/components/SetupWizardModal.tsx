import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  RefreshCw,
  Rocket,
  User,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";

interface SetupWizardModalProps {
  open: boolean;
  onClose: () => void;
}

export function SetupWizardModal({ open, onClose }: SetupWizardModalProps) {
  const showToast = useAppStore((s) => s.showToast);
  const queryClient = useQueryClient();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [username, setUsername] = useState("");
  const [installingMajor, setInstallingMajor] = useState<number | null>(null);

  const sysInfoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: () => api.getSystemInfo(),
    enabled: open,
  });

  const javaQuery = useQuery({
    queryKey: ["java-runtimes"],
    queryFn: () => api.listJavaRuntimes(),
    enabled: open,
  });

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
    enabled: open,
  });

  const detectMutation = useMutation({
    mutationFn: () => api.detectJavaRuntimes(),
    onSuccess: (list) => queryClient.setQueryData(["java-runtimes"], list),
    onError: (e) => showToast("error", formatError(e)),
  });

  const finishOnboarding = async () => {
    try {
      if (username.trim() && (accountsQuery.data?.length ?? 0) === 0) {
        await api.createOfflineAccount({ username: username.trim() });
        await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      }
      await api.setOnboardingCompleted(true);
      await queryClient.invalidateQueries({ queryKey: ["onboarding"] });
      onClose();
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const handleInstallJava = async (major: number) => {
    setInstallingMajor(major);
    try {
      await api.installAdoptiumJava(major);
      await queryClient.invalidateQueries({ queryKey: ["java-runtimes"] });
      showToast("success", `Adoptium Temurin Java ${major} установлена`);
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setInstallingMajor(null);
    }
  };

  if (!open) return null;

  const runtimes = javaQuery.data ?? [];
  const hasJava21 = runtimes.some((r) => r.majorVersion === 21);
  const hasJava17 = runtimes.some((r) => r.majorVersion === 17);
  const hasJava8 = runtimes.some((r) => r.majorVersion === 8);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-zinc-800 bg-gradient-to-r from-emerald-500/10 to-transparent">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center text-zinc-950 font-black text-xl">
              S
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-100">
                Добро пожаловать в Supex
              </h2>
              <p className="text-xs text-zinc-400">
                Быстрая настройка лаунчера • Шаг {step} из 3
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className={`h-1 rounded-full transition ${
                  n <= step ? "bg-emerald-500" : "bg-zinc-800"
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <FolderOpen className="w-4 h-4 text-emerald-400" />
                Хранилище данных и система
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Supex хранит все версии Minecraft, библиотеки, ассеты и изолированные инстансы в единой директории, экономя место на диске.
              </p>
              {sysInfoQuery.data && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 space-y-2 text-xs">
                  <div className="text-zinc-500">Папка данных (Data Root)</div>
                  <div className="font-mono text-zinc-200 break-all">
                    {sysInfoQuery.data.dataRoot}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-zinc-800/70 text-[11px] text-zinc-400">
                    <span>
                      ОС: {sysInfoQuery.data.os} ({sysInfoQuery.data.arch})
                    </span>
                    <span>RAM: {sysInfoQuery.data.totalMemoryMb} MB</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Cpu className="w-4 h-4 text-emerald-400" />
                  Проверка Java
                </div>
                <button
                  onClick={() => detectMutation.mutate()}
                  className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${detectMutation.isPending ? "animate-spin" : ""}`}
                  />
                  Пересканировать
                </button>
              </div>
              <p className="text-xs text-zinc-400">
                Для Minecraft 1.21+ нужна Java 21, для 1.18–1.20.4 — Java 17, для 1.12.2 и ниже — Java 8. Supex также умеет докачивать нужную Java автоматически при запуске.
              </p>

              <div className="space-y-2">
                {[
                  { major: 21, label: "Java 21 (MC 1.20.5 – 1.21.x)", installed: hasJava21 },
                  { major: 17, label: "Java 17 (MC 1.17 – 1.20.4)", installed: hasJava17 },
                  { major: 8, label: "Java 8 (MC 1.7.10 – 1.16.5)", installed: hasJava8 },
                ].map((item) => (
                  <div
                    key={item.major}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-zinc-800 bg-zinc-950"
                  >
                    <div className="text-xs font-medium text-zinc-200">
                      {item.label}
                    </div>
                    {item.installed ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-medium">
                        <CheckCircle2 className="w-4 h-4" />
                        Найдена
                      </span>
                    ) : (
                      <button
                        disabled={installingMajor !== null}
                        onClick={() => handleInstallJava(item.major)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 text-xs font-medium cursor-pointer"
                      >
                        {installingMajor === item.major ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        Установить
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <User className="w-4 h-4 text-emerald-400" />
                Ваш игровой профиль
              </div>
              <p className="text-xs text-zinc-400">
                Введите никнейм для оффлайн-игры (поддержка лицензии Microsoft и Ely.by/Yggdrasil будет добавлена в следующем обновлении).
              </p>

              {(accountsQuery.data?.length ?? 0) > 0 ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Активный профиль уже создан: {accountsQuery.data![0].username}
                </div>
              ) : (
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Никнейм Minecraft (3–16 символов)
                  </label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Steve"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-zinc-800 bg-zinc-950/60">
          {step > 1 ? (
            <button
              onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3)}
              className="px-3.5 py-2 rounded-xl border border-zinc-800 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
            >
              Назад
            </button>
          ) : (
            <button
              onClick={finishOnboarding}
              className="text-xs text-zinc-500 hover:text-zinc-300 cursor-pointer"
            >
              Пропустить
            </button>
          )}

          {step < 3 ? (
            <button
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3)}
              className="px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold transition cursor-pointer"
            >
              Далее
            </button>
          ) : (
            <button
              onClick={finishOnboarding}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold transition cursor-pointer"
            >
              <Rocket className="w-3.5 h-3.5" />
              Начать работу
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
