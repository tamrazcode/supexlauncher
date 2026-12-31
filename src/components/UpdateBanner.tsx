import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, Loader2, Sparkles, X } from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";

export function UpdateBanner() {
  const locale = useAppStore((s) => s.locale);
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
    staleTime: 60 * 1000,
  });

  const autoCheckEnabled = settingsQuery.data?.autoCheckUpdates ?? true;

  // Periodic background check every 20 minutes + on window focus
  const updateQuery = useQuery({
    queryKey: ["app-update"],
    queryFn: () => api.checkForUpdates(),
    enabled: autoCheckEnabled,
    staleTime: 15 * 60 * 1000,
    refetchInterval: 20 * 60 * 1000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const info = updateQuery.data;
  if (dismissed || !info || !info.hasUpdate) return null;

  const handleInstall = async () => {
    if (!info.downloadUrl) {
      api.openExternalUrl(info.htmlUrl);
      return;
    }
    setInstalling(true);
    const toastId = pushToast({
      type: "progress",
      title:
        locale === "ru"
          ? `Скачивание обновления Supex v${info.latestVersion}...`
          : `Downloading Supex v${info.latestVersion}...`,
      description:
        locale === "ru"
          ? "После загрузки лаунчер обновится и перезапустится автоматически"
          : "Launcher will update and restart automatically once downloaded",
    });
    try {
      await api.installUpdate(info);
      removeToast(toastId);
      pushToast({
        type: "success",
        title:
          locale === "ru"
            ? `Supex v${info.latestVersion} загружен — перезапуск...`
            : `Supex v${info.latestVersion} downloaded — restarting...`,
      });
    } catch (e) {
      removeToast(toastId);
      pushToast({
        type: "error",
        title: "Ошибка автообновления",
        description: formatError(e),
      });
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="mb-6 obsidian-panel rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="relative z-10 flex items-center gap-3 min-w-0">
        <div
          className="glow-icon-tile !w-9 !h-9 shrink-0"
          style={{ color: "var(--accent-400)" }}
        >
          <Sparkles className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-white">
              {locale === "ru"
                ? "Доступна новая версия Supex"
                : "New Supex update available"}
            </span>
            <span className="glow-pill glow-pill-emerald font-mono">
              v{info.latestVersion}
            </span>
          </div>
          {info.body && (
            <p className="text-xs text-zinc-300 truncate max-w-xl mt-0.5">
              {info.body
                .split("\n")[0]
                .replace(/^#+\s*/, "")
                .replace(/\*\*/g, "")}
            </p>
          )}
        </div>
      </div>

      <div className="relative z-10 flex items-center gap-2">
        <button
          type="button"
          onClick={() => api.openExternalUrl(info.htmlUrl)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/15 bg-black/40 text-zinc-200 hover:text-white text-xs transition cursor-pointer"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          GitHub
        </button>
        <button
          type="button"
          onClick={handleInstall}
          disabled={installing}
          className="btn-luminous px-4 py-1.5 text-xs"
        >
          {installing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          {installing
            ? locale === "ru"
              ? "Обновление..."
              : "Updating..."
            : locale === "ru"
              ? "Обновить"
              : "Update now"}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          title="Скрыть"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
