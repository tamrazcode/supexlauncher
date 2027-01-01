import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
  XCircle,
} from "lucide-react";
import { useAppStore, type ToastItem } from "../../stores/appStore";

function ToastCard({ item }: { item: ToastItem }) {
  const removeToast = useAppStore((s) => s.removeToast);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (item.durationMs <= 0 || paused) return;
    const timer = window.setTimeout(() => removeToast(item.id), item.durationMs);
    return () => window.clearTimeout(timer);
  }, [item.id, item.durationMs, paused, removeToast]);

  const tone =
    item.type === "error"
      ? {
          border: "border-red-500/45",
          icon: <XCircle className="w-4 h-4 text-red-400 shrink-0" />,
        }
      : item.type === "success"
        ? {
            border: "border-emerald-500/45",
            icon: <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />,
          }
        : item.type === "warning"
          ? {
              border: "border-amber-500/45",
              icon: <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />,
            }
          : item.type === "progress"
            ? {
                border: "border-cyan-500/45",
                icon: <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />,
              }
            : {
                border: "border-sky-500/45",
                icon: <Info className="w-4 h-4 text-sky-400 shrink-0" />,
              };

  return (
    <div
      role={item.type === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`rounded-2xl obsidian-modal border ${tone.border} px-4 py-3 shadow-2xl w-80 sm:w-96 transition-all`}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5">{tone.icon}</div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-xs font-semibold text-white leading-snug">
            {item.title}
          </div>
          {item.description && (
            <div className="text-[11px] text-zinc-400 leading-relaxed break-words">
              {item.description}
            </div>
          )}
          {item.action && (
            <button
              type="button"
              onClick={() => {
                item.action?.onClick();
                removeToast(item.id);
              }}
              className="mt-1.5 inline-flex items-center px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-emerald-300 transition cursor-pointer"
            >
              {item.action.label}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => removeToast(item.id)}
          aria-label="Закрыть"
          title="Закрыть"
          className="p-1 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-14 right-4 z-[150] flex flex-col gap-2.5 pointer-events-none"
    >
      {toasts.slice(-5).map((item) => (
        <div key={item.id} className="pointer-events-auto">
          <ToastCard item={item} />
        </div>
      ))}
    </div>
  );
}
