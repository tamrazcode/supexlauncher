import { useEffect } from "react";
import { CheckCircle2, Download, X, XCircle } from "lucide-react";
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
  const tasks = Object.values(tasksMap);

  // Auto-dismiss finished tasks after 4 seconds so they never pile up
  useEffect(() => {
    const timers: number[] = [];
    for (const task of tasks) {
      if (task.status !== "running") {
        const delay = task.status === "failed" ? 6500 : 3800;
        const id = window.setTimeout(() => dismissTask(task.taskId), delay);
        timers.push(id);
      }
    }
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [tasks, dismissTask]);

  if (tasks.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-40 w-80 space-y-2">
      {tasks.map((task) => {
        const pct =
          task.bytesTotal > 0
            ? Math.min(100, Math.round((task.bytesDownloaded / task.bytesTotal) * 100))
            : task.total > 0
              ? Math.min(100, Math.round((task.current / task.total) * 100))
              : 0;
        const isRunning = task.status === "running";

        return (
          <div
            key={task.taskId}
            className="obsidian-modal rounded-2xl p-3.5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2 min-w-0">
                {task.status === "completed" ? (
                  <CheckCircle2
                    className="w-4 h-4 shrink-0"
                    style={{ color: "var(--accent-400)" }}
                  />
                ) : task.status === "failed" || task.status === "cancelled" ? (
                  <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                ) : (
                  <Download
                    className="w-4 h-4 animate-pulse shrink-0"
                    style={{ color: "var(--accent-400)" }}
                  />
                )}
                <p className="text-xs font-medium text-zinc-100 truncate">
                  {task.title}
                </p>
              </div>
              {isRunning ? (
                <button
                  onClick={() => api.cancelTask(task.taskId)}
                  className="text-zinc-500 hover:text-red-400 transition cursor-pointer"
                  title="Отменить"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  onClick={() => dismissTask(task.taskId)}
                  className="text-zinc-500 hover:text-zinc-200 transition cursor-pointer"
                  title="Скрыть"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isRunning && (
              <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden mb-1.5">
                <div
                  className="h-full transition-all duration-150"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: "var(--accent-500)",
                  }}
                />
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
              <span>
                {task.status === "completed"
                  ? "Готово"
                  : `${task.current}/${task.total} • ${pct}%`}
              </span>
              <span>
                {isRunning && task.speedBps > 0
                  ? `${formatBytes(task.speedBps)}/s`
                  : formatBytes(task.bytesDownloaded)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
