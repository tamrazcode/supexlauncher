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
  const [remainingMs, setRemainingMs] = useState(item.durationMs);

  useEffect(() => {
    if (item.durationMs <= 0) return;
    if (paused) return;
    const step = 50;
    const timer = window.setInterval(() => {
      setRemainingMs((prev) => {
        const next = prev - step;
        if (next <= 0) {
          window.clearInterval(timer);
          removeToast(item.id);
          return 0;
        }
        return next;
      });
    }, step);
    return () => window.clearInterval(timer);
  }, [item.id, item.durationMs, paused, removeToast]);

  const pct =
    item.durationMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / item.durationMs) * 100))
      : 100;

  const tone =
    item.type === "error"
      ? {
          border: "border-red-500/45",
          bar: "bg-red-400",
          icon: <XCircle className="w-4 h-4 text-red-400 shrink-0" />,
        }
      : item.type === "success"
        ? {
            border: "border-emerald-500/45",
            bar: "bg-emerald-400",
            icon: <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />,
          }
        : item.type === "warning"
          ? {
              border: "border-amber-500/45",
              bar: "bg-amber-400",
              icon: <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />,
            }
          : item.type === "progress"
            ? {
                border: "border-cyan-500/45",
                bar: "bg-cyan-400",
                icon: <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />,
              }
            : {
                border: "border-sky-500/45",
                bar: "bg-sky-400",
                icon: <Info className="w-4 h-4 text-sky-400 shrink-0" />,
              };

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`relative overflow-hidden rounded-2xl obsidian-modal border ${tone.border} px-4 py-3 shadow-2xl w-80 sm:w-96 transition-all`}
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
          className="p-1 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {item.durationMs > 0 && (
        <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/5">
          <div
            className={`h-full ${tone.bar} transition-[width] duration-75`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-14 right-4 z-[70] flex flex-col gap-2.5 pointer-events-none">
      {toasts.slice(-5).map((item) => (
        <div key={item.id} className="pointer-events-auto">
          <ToastCard item={item} />
        </div>
      ))}
    </div>
  );
}
