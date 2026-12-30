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
    <div className="mb-5 rounded-2xl border border-emerald-500/35 bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300 shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-emerald-200">
              {locale === "ru"
                ? "Доступна новая версия Supex"
                : "New Supex update available"}
            </span>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-emerald-500 text-zinc-950 font-bold">
              v{info.latestVersion}
            </span>
            <span className="text-[11px] text-zinc-400 font-mono hidden sm:inline">
              (v{info.currentVersion} → v{info.latestVersion})
            </span>
          </div>
          {info.body && (
            <p className="text-xs text-zinc-300 truncate max-w-xl mt-0.5">
              {info.body.split("\n")[0]}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <a
          href={info.htmlUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900/70 text-zinc-300 hover:text-zinc-100 text-xs transition"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          GitHub
        </a>
        <button
          onClick={handleInstall}
          disabled={installing}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60 text-xs font-semibold transition cursor-pointer"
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
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition cursor-pointer"
          title="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
