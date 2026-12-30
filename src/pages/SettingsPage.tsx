import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  RefreshCw,
  Save,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";
import type { AppSettings } from "../lib/types";

const JAVA_VERSIONS = [8, 17, 21] as const;

export function SettingsPage() {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });

  const sysInfoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: () => api.getSystemInfo(),
  });

  const javaQuery = useQuery({
    queryKey: ["java-runtimes"],
    queryFn: () => api.listJavaRuntimes(),
  });

  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [installingMajor, setInstallingMajor] = useState<number | null>(null);

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft(settingsQuery.data);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: (next: AppSettings) => api.updateAppSettings(next),
    onSuccess: (saved) => {
      queryClient.setQueryData(["app-settings"], saved);
      setLocale(saved.locale === "en" ? "en" : "ru");
      showToast("success", t.detail.saved);
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  const detectMutation = useMutation({
    mutationFn: () => api.detectJavaRuntimes(),
    onSuccess: (list) => {
      queryClient.setQueryData(["java-runtimes"], list);
      showToast(
        "success",
        locale === "ru"
          ? `Найдено Java-рантаймов: ${list.length}`
          : `Detected ${list.length} Java runtimes`
      );
    },
    onError: (e) => showToast("error", formatError(e)),
  });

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

  if (!draft) {
    return (
      <div className="py-16 flex justify-center text-zinc-500">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  const maxSystemRam = Math.min(
    32768,
    Math.max(4096, Math.floor((sysInfoQuery.data?.totalMemoryMb ?? 16384) / 512) * 512)
  );

  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
        {t.settings.title}
      </h1>

      {/* General & Downloads */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-100">
          {t.settings.general}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">
              {t.settings.language}
            </label>
            <select
              value={draft.locale}
              onChange={(e) => setDraft({ ...draft, locale: e.target.value })}
              className="w-full px-3 py-2 text-sm rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100"
            >
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-zinc-400">{t.settings.maxDownloads}</span>
              <span className="font-mono text-emerald-300">
                {draft.maxConcurrentDownloads}
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={24}
              value={draft.maxConcurrentDownloads}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  maxConcurrentDownloads: Number(e.target.value),
                })
              }
              className="w-full accent-emerald-500 mt-2"
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-zinc-400">{t.settings.defaultRam}</span>
            <span className="font-mono text-emerald-300">
              {draft.defaultMaxMemoryMb} MB
              {sysInfoQuery.data && (
                <span className="text-zinc-500">
                  {" "}
                  / {sysInfoQuery.data.totalMemoryMb} MB RAM
                </span>
              )}
            </span>
          </div>
          <input
            type="range"
            min={1024}
            max={maxSystemRam}
            step={512}
            value={draft.defaultMaxMemoryMb}
            onChange={(e) =>
              setDraft({ ...draft, defaultMaxMemoryMb: Number(e.target.value) })
            }
            className="w-full accent-emerald-500"
          />
        </div>

        <div className="flex justify-end pt-2">
          <button
            onClick={() => saveMutation.mutate(draft)}
            disabled={saveMutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold transition cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {t.settings.saveSettings}
          </button>
        </div>
      </section>

      {/* Java Runtimes */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {t.settings.java}
            </h2>
          </div>

          <button
            onClick={() => detectMutation.mutate()}
            disabled={detectMutation.isPending}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${detectMutation.isPending ? "animate-spin" : ""}`}
            />
            {t.settings.detectJava}
          </button>
        </div>

        {/* One-click Adoptium installers */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-zinc-400 mr-1">
            {t.settings.installJava}:
          </span>
          {JAVA_VERSIONS.map((major) => (
            <button
              key={major}
              disabled={installingMajor !== null}
              onClick={() => handleInstallJava(major)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 text-xs font-medium transition cursor-pointer"
            >
              {installingMajor === major ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Java {major}
            </button>
          ))}
        </div>

        {/* Detected list */}
        <div className="space-y-2">
          {(javaQuery.data ?? []).length === 0 ? (
            <div className="text-xs text-zinc-500 py-3">
              Java пока не обнаружена — нажмите «{t.settings.detectJava}» или установите Adoptium выше.
            </div>
          ) : (
            (javaQuery.data ?? []).map((rt) => (
              <div
                key={rt.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-zinc-800 bg-zinc-950/70"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-emerald-300 font-mono">
                      Java {rt.majorVersion}
                    </span>
                    <span className="text-xs text-zinc-300 font-mono">
                      {rt.fullVersion}
                    </span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                      {rt.arch}
                    </span>
                    {rt.vendor && (
                      <span className="text-[11px] text-zinc-500">
                        {rt.vendor}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                    {rt.path}
                  </div>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 shrink-0">
                  {rt.isManaged ? t.settings.managed : t.settings.systemJava}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* System & Storage */}
      {sysInfoQuery.data && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-100">
            {t.settings.system}
          </h2>
          <div className="flex items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <div className="text-zinc-400 mb-0.5">{t.settings.dataRoot}</div>
              <div className="font-mono text-zinc-200 break-all">
                {sysInfoQuery.data.dataRoot}
              </div>
            </div>
            <button
              onClick={() => api.openPathInExplorer(sysInfoQuery.data.dataRoot)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 shrink-0 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {t.instances.openFolder}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/70">
            <div className="text-[11px] text-zinc-500 font-mono">
              Supex v{sysInfoQuery.data.appVersion} • {sysInfoQuery.data.os} (
              {sysInfoQuery.data.arch}) • RAM: {sysInfoQuery.data.totalMemoryMb} MB
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  try {
                    const rep = await api.runStorageGc();
                    showToast(
                      "success",
                      `Очищено файлов: ${rep.removedFiles} (${(rep.freedBytes / (1024 * 1024)).toFixed(1)} МБ)`
                    );
                  } catch (e) {
                    showToast("error", formatError(e));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-800 bg-zinc-900 text-xs text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                Очистить хранилище (GC)
              </button>
              <button
                onClick={async () => {
                  try {
                    const info = await api.checkForUpdates();
                    queryClient.setQueryData(["app-update"], info);
                    if (info.hasUpdate) {
                      showToast("info", `Доступно обновление Supex v${info.latestVersion}`);
                    } else {
                      showToast("success", `У вас актуальная версия Supex v${info.currentVersion}`);
                    }
                  } catch (e) {
                    showToast("error", formatError(e));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-800 bg-zinc-900 text-xs text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {locale === "ru" ? "Проверить обновления" : "Check for updates"}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
