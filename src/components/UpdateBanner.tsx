import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, Loader2, Sparkles, X } from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";

export function UpdateBanner() {
  const locale = useAppStore((s) => s.locale);
  const showToast = useAppStore((s) => s.showToast);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);

  const updateQuery = useQuery({
    queryKey: ["app-update"],
    queryFn: () => api.checkForUpdates(),
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  const info = updateQuery.data;
  if (dismissed || !info || !info.hasUpdate) return null;

  const handleInstall = async () => {
    if (!info.downloadUrl) {
      window.open(info.htmlUrl, "_blank");
      return;
    }
    setInstalling(true);
    try {
      await api.installUpdate(info);
      showToast(
        "success",
        locale === "ru"
          ? `Установщик Supex v${info.latestVersion} запущен`
          : `Supex v${info.latestVersion} installer launched`
      );
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="mb-6 glow-card glow-card-emerald !rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="relative z-10 flex items-center gap-3 min-w-0">
        <div className="glow-icon-tile !w-9 !h-9 text-emerald-300 shrink-0">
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
              {info.body.split("\n")[0]}
            </p>
          )}
        </div>
      </div>

      <div className="relative z-10 flex items-center gap-2">
        <a
          href={info.htmlUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/15 bg-black/40 text-zinc-200 hover:text-white text-xs transition"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          GitHub
        </a>
        <button
          onClick={handleInstall}
          disabled={installing}
          className="btn-luminous px-4 py-1.5 text-xs"
        >
          {installing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          {locale === "ru" ? "Обновить" : "Update now"}
        </button>
        <button
          onClick={() => setDismissed(true)}
          className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          title="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
