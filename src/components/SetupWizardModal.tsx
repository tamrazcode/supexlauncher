import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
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
      <div className="w-full max-w-md rounded-3xl obsidian-modal overflow-hidden p-6 space-y-6">
        {/* Top thin step bars (Reference #4) */}
        <div className="flex items-center justify-center gap-2">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className={`h-1 w-12 rounded-full transition-all ${
                n === step
                  ? "bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.8)]"
                  : n < step
                    ? "bg-emerald-500/50"
                    : "bg-white/15"
              }`}
            />
          ))}
        </div>

        {/* Center icon + heading */}
        <div className="text-center space-y-2">
          <div className="glow-icon-tile mx-auto !w-14 !h-14 !rounded-2xl text-emerald-400">
            {step === 1 ? (
              <FolderOpen className="w-6 h-6" />
            ) : step === 2 ? (
              <Cpu className="w-6 h-6" />
            ) : (
              <User className="w-6 h-6" />
            )}
          </div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            {step === 1
              ? "Добро пожаловать в Supex"
              : step === 2
                ? "Проверка окружения Java"
                : "Ваш игровой профиль"}
          </h2>
          <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
            {step === 1
              ? "Изолированные сборки, общее хранилище ресурсов и быстрая загрузка."
              : step === 2
                ? "Supex автоматически подбирает нужную версию Java для каждого Minecraft."
                : "Введите ник для быстрого старта (Microsoft и Ely.by доступны в Аккаунтах)."}
          </p>
        </div>

        {/* Step body */}
        <div className="space-y-2.5">
          {step === 1 && sysInfoQuery.data && (
            <div className="space-y-2.5">
              <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3.5 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-zinc-100">
                    Папка данных
                  </div>
                  <div className="text-[11px] font-mono text-zinc-400 truncate">
                    {sysInfoQuery.data.dataRoot}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3.5 flex items-center justify-between text-xs text-zinc-400">
                <span>
                  {sysInfoQuery.data.os} ({sysInfoQuery.data.arch})
                </span>
                <span className="glow-pill glow-pill-emerald">
                  {sysInfoQuery.data.totalMemoryMb} MB RAM
                </span>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-2">
              <div className="flex justify-end">
                <button
                  onClick={() => detectMutation.mutate()}
                  className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${detectMutation.isPending ? "animate-spin" : ""}`}
                  />
                  Пересканировать
                </button>
              </div>
              {[
                { major: 21, label: "Java 21", sub: "Minecraft 1.20.5 – 1.21.x", installed: hasJava21 },
                { major: 17, label: "Java 17", sub: "Minecraft 1.17 – 1.20.4", installed: hasJava17 },
                { major: 8, label: "Java 8", sub: "Minecraft 1.7.10 – 1.16.5", installed: hasJava8 },
              ].map((item) => (
                <div
                  key={item.major}
                  className="rounded-2xl bg-white/[0.03] border border-white/[0.08] px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-mono text-xs font-bold">
                      {item.major}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-zinc-100">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-zinc-400">{item.sub}</div>
                    </div>
                  </div>
                  {item.installed ? (
                    <span className="glow-pill glow-pill-emerald">
                      <CheckCircle2 className="w-3 h-3" />
                      OK
                    </span>
                  ) : (
                    <button
                      disabled={installingMajor !== null}
                      onClick={() => handleInstallJava(item.major)}
                      className="glow-pill glow-pill-cyan cursor-pointer hover:brightness-110"
                    >
                      {installingMajor === item.major ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      Скачать
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              {(accountsQuery.data?.length ?? 0) > 0 ? (
                <div className="glow-pill glow-pill-emerald w-full justify-center !py-3 !rounded-2xl">
                  <CheckCircle2 className="w-4 h-4" />
                  Профиль готов: {accountsQuery.data![0].username}
                </div>
              ) : (
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Никнейм Minecraft (например, Steve)"
                  className="w-full px-4 py-3 text-sm rounded-2xl bg-black/50 border border-white/10 text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/60"
                />
              )}
            </div>
          )}
        </div>

        {/* Footer pill buttons (Reference #4) */}
        <div className="flex items-center justify-between pt-2">
          {step > 1 ? (
            <button
              onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.04] border border-white/10 text-xs text-zinc-300 hover:bg-white/[0.08] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Назад
            </button>
          ) : (
            <button
              onClick={finishOnboarding}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.04] border border-white/10 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              Пропустить
            </button>
          )}

          {step < 3 ? (
            <button
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3)}
              className="btn-luminous px-5 py-2 text-xs"
            >
              Далее
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              onClick={finishOnboarding}
              className="btn-luminous px-5 py-2 text-xs"
            >
              <Rocket className="w-3.5 h-3.5" />
              Начать
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
