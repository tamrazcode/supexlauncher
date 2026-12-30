import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  X,
  XCircle,
} from "lucide-react";
import { useAppStore } from "../stores/appStore";
import { api } from "../lib/tauri";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TaskDrawer() {
  const tasksMap = useAppStore((s) => s.tasks);
  const dismissTask = useAppStore((s) => s.dismissTask);
  const [expandedDone, setExpandedDone] = useState(false);

  const allTasks = Object.values(tasksMap);
  if (allTasks.length === 0) return null;

  const runningTasks = allTasks.filter((t) => t.status === "running");
  const finishedTasks = allTasks.filter((t) => t.status !== "running");

  // Show at most ONE active task card at a time
  const activeTask = runningTasks[runningTasks.length - 1] ?? null;
  const extraRunning = Math.max(0, runningTasks.length - 1);

  const clearAllFinished = () => {
    for (const t of finishedTasks) {
      dismissTask(t.taskId);
    }
    setExpandedDone(false);
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 w-80 flex flex-col items-end gap-2">
      {/* Expanded finished tasks panel */}
      {expandedDone && finishedTasks.length > 0 && (
        <div className="w-full obsidian-modal rounded-2xl p-2.5 shadow-2xl max-h-60 overflow-y-auto space-y-1.5">
          {finishedTasks.map((task) => {
            const failed =
              task.status === "failed" || task.status === "cancelled";
            return (
              <div
                key={task.taskId}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.06]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {failed ? (
                    <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                  ) : (
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: "var(--accent-400)" }}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-zinc-100 truncate">
                      {task.title}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      {failed ? "Ошибка / Отменено" : "Готово"} •{" "}
                      {formatBytes(task.bytesDownloaded)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissTask(task.taskId)}
                  className="text-zinc-500 hover:text-zinc-200 transition cursor-pointer shrink-0"
                  title="Скрыть"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Single active running task card */}
      {activeTask && (() => {
        const pct =
          activeTask.bytesTotal > 0
            ? Math.min(
                100,
                Math.round(
                  (activeTask.bytesDownloaded / activeTask.bytesTotal) * 100
                )
              )
            : activeTask.total > 0
              ? Math.min(
                  100,
                  Math.round((activeTask.current / activeTask.total) * 100)
                )
              : 0;

        return (
          <div className="w-full obsidian-modal rounded-2xl p-3.5 shadow-2xl">
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2 min-w-0">
                <Download
                  className="w-4 h-4 animate-pulse shrink-0"
                  style={{ color: "var(--accent-400)" }}
                />
                <p className="text-xs font-medium text-zinc-100 truncate">
                  {activeTask.title}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {extraRunning > 0 && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-white/10 text-zinc-300">
                    +{extraRunning}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => api.cancelTask(activeTask.taskId)}
                  className="text-zinc-500 hover:text-red-400 transition cursor-pointer"
                  title="Отменить"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden mb-1.5">
              <div
                className="h-full transition-all duration-150"
                style={{
                  width: `${pct}%`,
                  backgroundColor: "var(--accent-500)",
                }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
              <span>
                {activeTask.current}/{activeTask.total} • {pct}%
              </span>
              <span>
                {activeTask.speedBps > 0
                  ? `${formatBytes(activeTask.speedBps)}/s`
                  : formatBytes(activeTask.bytesDownloaded)}
              </span>
            </div>
          </div>
        );
      })()}

      {/* Compact collapsible pill for all finished tasks */}
      {finishedTasks.length > 0 && (
        <div className="obsidian-modal rounded-full px-3.5 py-1.5 shadow-xl flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setExpandedDone((v) => !v)}
            className="flex items-center gap-2 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
          >
            <CheckCircle2
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: "var(--accent-400)" }}
            />
            <span>Завершено: {finishedTasks.length}</span>
            {expandedDone ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
            )}
          </button>
          <button
            type="button"
            onClick={clearAllFinished}
            className="text-zinc-500 hover:text-zinc-200 transition cursor-pointer"
            title="Очистить все"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
