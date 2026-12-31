import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { CustomSelect } from "../components/ui/CustomSelect";
import { ScreenshotLightbox } from "../components/ScreenshotLightbox";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import type { GlobalScreenshotInfo } from "../lib/types";

function formatBytes(b: number): string {
  if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} МБ`;
  return `${Math.max(1, Math.round(b / 1024))} КБ`;
}

export function ScreenshotsPage() {
  const pushToast = useAppStore((s) => s.pushToast);
  const openInstance = useAppStore((s) => s.openInstance);
  const locale = useAppStore((s) => s.locale);
  const queryClient = useQueryClient();

  const [instanceFilter, setInstanceFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [uploadingPath, setUploadingPath] = useState<string | null>(null);
  const [uploadedLinks, setUploadedLinks] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<GlobalScreenshotInfo | null>(null);

  const screenshotsQuery = useQuery({
    queryKey: ["all-screenshots"],
    queryFn: () => api.listAllScreenshots(),
  });

  const all = screenshotsQuery.data ?? [];

  const instanceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of all) {
      map.set(s.instanceId, s.instanceName);
    }
    return [
      { value: "all", label: `Все инстансы (${all.length})` },
      ...Array.from(map.entries()).map(([id, name]) => ({
        value: id,
        label: name,
      })),
    ];
  }, [all]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((s) => {
      if (instanceFilter !== "all" && s.instanceId !== instanceFilter) {
        return false;
      }
      if (
        q &&
        !s.fileName.toLowerCase().includes(q) &&
        !s.instanceName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [all, instanceFilter, search]);

  const handleCopyImage = async (shot: GlobalScreenshotInfo) => {
    try {
      await api.copyImageToClipboard(shot.path);
      setCopiedPath(shot.path);
      setTimeout(() => setCopiedPath(null), 1800);
      pushToast({
        type: "success",
        title: "Скриншот скопирован",
        description: "Можно сразу вставить через Ctrl+V в Discord или Telegram",
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось скопировать",
        description: formatError(err),
      });
    }
  };

  const handleUpload = async (shot: GlobalScreenshotInfo) => {
    setUploadingPath(shot.path);
    try {
      const url = await api.uploadScreenshotToCatbox(shot.path);
      setUploadedLinks((prev) => ({ ...prev, [shot.path]: url }));
      await api.copyTextToClipboard(url).catch(() => {});
      pushToast({
        type: "success",
        title: "Ссылка скопирована в буфер обмена",
        description: url,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка загрузки скриншота",
        description: formatError(err),
      });
    } finally {
      setUploadingPath(null);
    }
  };

  const handleDelete = async (shot: GlobalScreenshotInfo) => {
    setDeleting(null);
    try {
      await api.deleteScreenshotFile(shot.path);
      await queryClient.invalidateQueries({ queryKey: ["all-screenshots"] });
      await queryClient.invalidateQueries({
        queryKey: ["instance-screenshots", shot.instanceId],
      });
      pushToast({ type: "info", title: `Удалён скриншот ${shot.fileName}` });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка удаления",
        description: formatError(err),
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white flex items-center gap-2.5">
            <Camera className="w-6 h-6" style={{ color: "var(--accent-400)" }} />
            Скриншот-хаб
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Общая галерея скриншотов со всех инстансов — копирование в буфер обмена и быстрая ссылка в 1 клик
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по имени..."
              className="pl-9 pr-3.5 py-2 rounded-2xl border border-white/10 bg-[#0b0c10] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-white/25 w-52"
            />
          </div>

          <CustomSelect
            value={instanceFilter}
            onChange={setInstanceFilter}
            options={instanceOptions}
            className="w-52"
          />
        </div>
      </div>

      {screenshotsQuery.isLoading ? (
        <div className="py-20 flex justify-center text-zinc-500">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="obsidian-panel rounded-3xl py-20 text-center space-y-3">
          <ImageIcon className="w-10 h-10 text-zinc-600 mx-auto" />
          <div className="text-sm font-semibold text-zinc-300">
            Скриншотов пока нет
          </div>
          <p className="text-xs text-zinc-500 max-w-sm mx-auto">
            Нажмите F2 в Minecraft — все скриншоты из любых сборок автоматически появятся здесь.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((shot, idx) => {
            const isCopied = copiedPath === shot.path;
            const isUploading = uploadingPath === shot.path;
            const uploadedUrl = uploadedLinks[shot.path];
            return (
              <div
                key={shot.path}
                className="obsidian-panel rounded-3xl overflow-hidden flex flex-col group border border-white/[0.08] hover:border-white/20 transition"
              >
                <div
                  onClick={() => setLightboxIdx(idx)}
                  className="relative aspect-video bg-black/50 overflow-hidden cursor-zoom-in"
                >
                  <img
                    src={shot.dataUrl}
                    alt={shot.fileName}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openInstance(shot.instanceId, "screenshots");
                    }}
                    className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[10px] font-semibold text-zinc-100 hover:bg-black/85 transition cursor-pointer"
                  >
                    {shot.instanceName}
                  </button>
                </div>

                <div className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-100 truncate">
                        {shot.fileName}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {new Date(shot.modifiedAt * 1000).toLocaleDateString(
                          locale || undefined
                        )}{" "}
                        • {formatBytes(shot.sizeBytes)}
                      </div>
                    </div>
                  </div>

                  {uploadedUrl && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => api.openExternalUrl(uploadedUrl)}
                        className="flex-1 min-w-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-mono text-emerald-300 text-left hover:bg-emerald-500/15 transition cursor-pointer"
                        title="Открыть ссылку в браузере"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{uploadedUrl}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          api.copyTextToClipboard(uploadedUrl).catch(() => {});
                          pushToast({ type: "success", title: "Ссылка скопирована" });
                        }}
                        className="p-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 transition cursor-pointer shrink-0"
                        title="Скопировать ссылку"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleCopyImage(shot)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
                      title="Скопировать картинку в буфер обмена (Ctrl+V)"
                    >
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {isCopied ? "Скопировано" : "Копировать"}
                    </button>

                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => handleUpload(shot)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer disabled:opacity-50"
                      title="Загрузить и получить публичную ссылку"
                    >
                      {isUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                      Ссылка
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        api.openPathInExplorer(
                          shot.path.replace(/[\\/][^\\/]+$/, "")
                        )
                      }
                      className="p-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300 transition cursor-pointer"
                      title="Открыть папку"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleting(shot)}
                      className="p-1.5 rounded-xl border border-red-500/20 bg-red-500/10 hover:bg-red-500/20 text-red-300 transition cursor-pointer"
                      title="Удалить"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {lightboxIdx !== null && (
        <ScreenshotLightbox
          images={filtered.map((s) => ({
            url: s.dataUrl,
            title: `${s.instanceName} — ${s.fileName}`,
            description: formatBytes(s.sizeBytes),
          }))}
          index={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      <ConfirmModal
        open={Boolean(deleting)}
        title="Удалить скриншот?"
        description={deleting?.fileName ?? ""}
        confirmLabel="Удалить"
        danger
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && handleDelete(deleting)}
      />
    </div>
  );
}
