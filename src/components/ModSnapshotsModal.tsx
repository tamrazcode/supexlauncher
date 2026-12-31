import { useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Loader2, Plus, RotateCcw, X } from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";

interface ModSnapshotsModalProps {
  open: boolean;
  instanceId: string;
  onClose: () => void;
}

export function ModSnapshotsModal({
  open,
  instanceId,
  onClose,
}: ModSnapshotsModalProps) {
  const pushToast = useAppStore((s) => s.pushToast);
  const locale = useAppStore((s) => s.locale);
  const queryClient = useQueryClient();

  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const snapshotsQuery = useQuery({
    queryKey: ["mod-snapshots", instanceId],
    queryFn: () => api.listModSnapshots(instanceId),
    enabled: open,
  });

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await api.createModSnapshot(
        instanceId,
        label.trim() || "Ручной снапшот модов"
      );
      setLabel("");
      await queryClient.invalidateQueries({
        queryKey: ["mod-snapshots", instanceId],
      });
      pushToast({ type: "success", title: "Снапшот модов создан" });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка создания снапшота",
        description: formatError(err),
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (snapId: string, snapLabel: string) => {
    setRestoringId(snapId);
    try {
      const count = await api.restoreModSnapshot(instanceId, snapId);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", instanceId, "mod"],
      });
      pushToast({
        type: "success",
        title: `Откат выполнен: «${snapLabel}»`,
        description: `Восстановлено модов: ${count}`,
      });
      onClose();
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка отката",
        description: formatError(err),
      });
    } finally {
      setRestoringId(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl border border-white/15 bg-[#101218] p-6 space-y-5 shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <History
                className="w-4 h-4"
                style={{ color: "var(--accent-400)" }}
              />
              Снапшоты и откат сборки
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Создаются автоматически перед обновлением модов и восстанавливаются мгновенно из CAS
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

        <form onSubmit={handleCreate} className="flex gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Название снапшота (например: Рабочая сборка)"
            className="flex-1 px-3.5 py-2 rounded-2xl border border-white/10 bg-black/50 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-white/25"
          />
          <button
            type="submit"
            disabled={creating}
            className="btn-luminous px-4 py-2 text-xs shrink-0"
          >
            {creating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            Сохранить
          </button>
        </form>

        <div className="max-h-[45vh] overflow-y-auto space-y-2 pr-1">
          {snapshotsQuery.isLoading ? (
            <div className="py-10 flex justify-center text-zinc-500">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : (snapshotsQuery.data?.length ?? 0) === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 py-10 text-center text-xs text-zinc-500">
              Снапшотов пока нет. Создайте первый выше или обновите моды.
            </div>
          ) : (
            (snapshotsQuery.data ?? []).map((snap) => (
              <div
                key={snap.id}
                className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">
                    {snap.label}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    {new Date(snap.createdAt * 1000).toLocaleString(
                      locale || undefined
                    )}{" "}
                    • Модов: {snap.modCount}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={restoringId !== null}
                  onClick={() => handleRestore(snap.id, snap.label)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white text-zinc-100 hover:text-zinc-950 text-xs font-bold transition cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {restoringId === snap.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  Откатить
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
