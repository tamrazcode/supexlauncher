import { useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  FolderArchive,
  HardDrive,
  Loader2,
  Package,
  RefreshCw,
  X,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import type { DetectedExternalInstance } from "../lib/types";

interface ImportInstanceModalProps {
  open: boolean;
  onClose: () => void;
}

export function ImportInstanceModal({
  open,
  onClose,
}: ImportInstanceModalProps) {
  const pushToast = useAppStore((s) => s.pushToast);
  const openInstance = useAppStore((s) => s.openInstance);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"launchers" | "archive" | "code">("launchers");
  const [importingPath, setImportingPath] = useState<string | null>(null);
  const [archivePath, setArchivePath] = useState("");
  const [archiveName, setArchiveName] = useState("");
  const [importingArchive, setImportingArchive] = useState(false);
  const [shareCode, setShareCode] = useState("");
  const [shareName, setShareName] = useState("");
  const [importingCode, setImportingCode] = useState(false);

  const detectedQuery = useQuery({
    queryKey: ["external-launchers"],
    queryFn: () => api.scanExternalLaunchers(),
    enabled: open,
  });

  if (!open) return null;

  const handleImportExternal = async (item: DetectedExternalInstance) => {
    setImportingPath(item.path);
    try {
      const created = await api.importExternalInstance({
        sourcePath: item.path,
        name: item.name,
        mcVersion: item.mcVersion,
        loaderType: item.loaderType,
        loaderVersion: item.loaderVersion,
      });
      await queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast({
        type: "success",
        title: `Импортировано: ${created.name}`,
        description: `Из ${item.launcherName}`,
      });
      onClose();
      openInstance(created.id);
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка импорта",
        description: formatError(err),
      });
    } finally {
      setImportingPath(null);
    }
  };

  const handleImportArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = archivePath.trim().replace(/^"|"$/g, "");
    if (!p) return;
    setImportingArchive(true);
    try {
      const created = p.toLowerCase().endsWith(".mrpack")
        ? await api.installModpackMrpack(p, archiveName.trim() || null)
        : await api.importCurseforgeZip(p, archiveName.trim() || null);
      await queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast({
        type: "success",
        title: `Сборка «${created.name}» импортирована`,
      });
      setArchivePath("");
      setArchiveName("");
      onClose();
      openInstance(created.id);
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка импорта архива",
        description: formatError(err),
      });
    } finally {
      setImportingArchive(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-3xl border border-white/15 bg-[#101218] p-6 space-y-5 shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white">
              Импорт сборок из других лаунчеров
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Prism Launcher, MultiMC, Modrinth App, XMCL, CurseForge, .minecraft и архивы .mrpack / .zip
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-black/50 border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setTab("launchers")}
            className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              tab === "launchers"
                ? "text-zinc-950"
                : "text-zinc-400 hover:text-white"
            }`}
            style={
              tab === "launchers"
                ? { backgroundColor: "var(--accent-500)" }
                : undefined
            }
          >
            <HardDrive className="w-3.5 h-3.5" />
            На ПК ({detectedQuery.data?.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("archive")}
            className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              tab === "archive"
                ? "text-zinc-950"
                : "text-zinc-400 hover:text-white"
            }`}
            style={
              tab === "archive"
                ? { backgroundColor: "var(--accent-500)" }
                : undefined
            }
          >
            <FolderArchive className="w-3.5 h-3.5" />
            .mrpack / .zip
          </button>
          <button
            type="button"
            onClick={() => setTab("code")}
            className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              tab === "code"
                ? "text-zinc-950"
                : "text-zinc-400 hover:text-white"
            }`}
            style={
              tab === "code"
                ? { backgroundColor: "var(--accent-500)" }
                : undefined
            }
          >
            <Package className="w-3.5 h-3.5" />
            Код SUPEX1
          </button>
        </div>

        {tab === "launchers" ? (
          <div className="space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => detectedQuery.refetch()}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${detectedQuery.isFetching ? "animate-spin" : ""}`}
                />
                Пересканировать
              </button>
            </div>

            {detectedQuery.isLoading ? (
              <div className="py-12 flex justify-center text-zinc-500">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
            ) : (detectedQuery.data?.length ?? 0) === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 py-12 text-center text-xs text-zinc-500">
                Инстансы других лаунчеров на этом ПК не обнаружены.
              </div>
            ) : (
              <div className="max-h-[45vh] overflow-y-auto space-y-2 pr-1">
                {(detectedQuery.data ?? []).map((item) => {
                  const busy = importingPath === item.path;
                  return (
                    <div
                      key={item.path}
                      className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white truncate">
                            {item.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-semibold text-zinc-300 shrink-0">
                            {item.launcherName}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-zinc-400 mt-1">
                          <span className="font-mono">{item.mcVersion}</span>
                          <span>•</span>
                          <span className="capitalize">{item.loaderType}</span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Package className="w-3 h-3" />
                            Модов: {item.modCount}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={importingPath !== null}
                        onClick={() => handleImportExternal(item)}
                        className="btn-luminous px-4 py-2 text-xs shrink-0 disabled:opacity-50"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        Импорт
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : tab === "archive" ? (
          <form onSubmit={handleImportArchive} className="space-y-3.5">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Путь к файлу `.mrpack` или CurseForge `.zip`
              </label>
              <input
                value={archivePath}
                onChange={(e) => setArchivePath(e.target.value)}
                placeholder="C:\Users\...\Downloads\modpack.mrpack"
                required
                className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white font-mono outline-none focus:border-white/25"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Название инстанса (необязательно)
              </label>
              <input
                value={archiveName}
                onChange={(e) => setArchiveName(e.target.value)}
                placeholder="Взять из архива"
                className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none focus:border-white/25"
              />
            </div>
            <button
              type="submit"
              disabled={importingArchive}
              className="w-full btn-luminous py-2.5 text-xs justify-center"
            >
              {importingArchive ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Импортировать архив
            </button>
          </form>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!shareCode.trim()) return;
              setImportingCode(true);
              try {
                const created = await api.importInstanceShareCode(
                  shareCode.trim(),
                  shareName.trim() || null
                );
                await queryClient.invalidateQueries({ queryKey: ["instances"] });
                pushToast({
                  type: "success",
                  title: `Сборка «${created.name}» загружена по коду`,
                });
                setShareCode("");
                setShareName("");
                onClose();
                openInstance(created.id);
              } catch (err) {
                pushToast({
                  type: "error",
                  title: "Ошибка импорта по коду",
                  description: formatError(err),
                });
              } finally {
                setImportingCode(false);
              }
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Вставьте код сборки (начинается с SUPEX1:)
              </label>
              <textarea
                value={shareCode}
                onChange={(e) => setShareCode(e.target.value)}
                rows={4}
                placeholder="SUPEX1:..."
                required
                className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white font-mono outline-none focus:border-white/25"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Название инстанса (необязательно)
              </label>
              <input
                value={shareName}
                onChange={(e) => setShareName(e.target.value)}
                placeholder="Взять из кода сборки"
                className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none focus:border-white/25"
              />
            </div>
            <button
              type="submit"
              disabled={importingCode}
              className="w-full btn-luminous py-2.5 text-xs justify-center"
            >
              {importingCode ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Создать сборку по коду
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
