import { useState } from "react";
import { Bell, CheckCircle2, Info, Trash2, AlertTriangle, XCircle, X } from "lucide-react";
import { useAppStore } from "../stores/appStore";

export function NotificationCenter() {
  const history = useAppStore((s) => s.notificationHistory);
  const clearHistory = useAppStore((s) => s.clearNotificationHistory);
  const [open, setOpen] = useState(false);

  const iconFor = (type: string) => {
    switch (type) {
      case "error":
        return <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />;
      case "success":
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case "warning":
        return <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
      default:
        return <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Уведомления"
        title="Уведомления"
        className="relative p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {history.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-500 text-[10px] font-bold text-black flex items-center justify-center">
            {history.length > 9 ? "9+" : history.length}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed right-4 top-14 z-[140] w-80 sm:w-96 max-h-[70vh] rounded-2xl obsidian-modal border border-white/10 shadow-2xl flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
            <span className="text-xs font-semibold text-white">
              Центр уведомлений ({history.length})
            </span>
            <div className="flex items-center gap-1">
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={clearHistory}
                  title="Очистить"
                  aria-label="Очистить"
                  className="p-1.5 rounded-full text-zinc-400 hover:text-red-400 hover:bg-white/10 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="Закрыть"
                aria-label="Закрыть"
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto divide-y divide-white/[0.05]">
            {history.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-zinc-500">
                Нет уведомлений
              </div>
            ) : (
              history.map((item) => (
                <div key={item.id} className="px-4 py-3 flex items-start gap-2.5">
                  <div className="mt-0.5">{iconFor(item.type)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-white leading-snug">
                      {item.title}
                    </div>
                    {item.description && (
                      <div className="text-[11px] text-zinc-400 mt-0.5 break-words">
                        {item.description}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
