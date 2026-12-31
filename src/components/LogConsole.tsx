import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDownToLine,
  Copy,
  OctagonX,
  Search,
  Trash2,
} from "lucide-react";
import { useAppStore } from "../stores/appStore";
import { api, formatError } from "../lib/tauri";
import { getDict } from "../i18n";
import type { InstanceLogEvent } from "../lib/types";

const EMPTY_LOGS: InstanceLogEvent[] = [];

interface LogConsoleProps {
  instanceId: string;
}

const LEVELS = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"] as const;

export function LogConsole({ instanceId }: LogConsoleProps) {
  const logs = useAppStore((s) => s.logs[instanceId] ?? EMPTY_LOGS);
  const status = useAppStore((s) => s.statuses[instanceId]?.status);
  const clearLogs = useAppStore((s) => s.clearLogs);
  const showToast = useAppStore((s) => s.showToast);
  const locale = useAppStore((s) => s.locale);
  const t = getDict(locale);

  const [query, setQuery] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [enabledLevels, setEnabledLevels] = useState<Record<string, boolean>>({
    DEBUG: true,
    INFO: true,
    WARN: true,
    ERROR: true,
    FATAL: true,
  });

  const parentRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (!enabledLevels[entry.level]) return false;
      if (q && !entry.line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, query, enabledLevels]);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 22,
    overscan: 30,
  });

  useEffect(() => {
    if (autoScroll && filtered.length > 0) {
      virtualizer.scrollToIndex(filtered.length - 1, { align: "end" });
    }
  }, [filtered.length, autoScroll, virtualizer]);

  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const onScroll = () => {
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distFromBottom > 48 && autoScroll) {
        setAutoScroll(false);
      } else if (distFromBottom <= 16 && !autoScroll) {
        setAutoScroll(true);
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [autoScroll]);

  const isRunning =
    status === "running" ||
    status === "launching" ||
    status === "preparing" ||
    status === "downloading";

  const handleCopy = async () => {
    try {
      await api.copyTextToClipboard(filtered.map((l) => l.line).join("\n"));
      showToast("success", locale === "ru" ? "Логи скопированы" : "Logs copied");
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const handleKill = async () => {
    try {
      await api.killInstance(instanceId);
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const levelColor = (level: string) => {
    switch (level) {
      case "FATAL":
        return "text-rose-400 font-semibold";
      case "ERROR":
        return "text-red-400";
      case "WARN":
        return "text-amber-300";
      case "DEBUG":
        return "text-zinc-500";
      default:
        return "text-zinc-200";
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-230px)] min-h-[360px] rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900/70">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.console.search}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        <div className="flex items-center gap-1">
          {LEVELS.map((lvl) => (
            <button
              key={lvl}
              onClick={() =>
                setEnabledLevels((prev) => ({ ...prev, [lvl]: !prev[lvl] }))
              }
              className={`px-2 py-1 text-[11px] font-medium rounded-md border transition cursor-pointer ${
                enabledLevels[lvl]
                  ? "border-zinc-700 bg-zinc-800 text-zinc-100"
                  : "border-zinc-800/60 bg-transparent text-zinc-600"
              }`}
            >
              {lvl}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 ml-auto">
          <button
            onClick={() => setAutoScroll((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border transition cursor-pointer ${
              autoScroll
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            {t.console.autoScroll}
          </button>

          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            {t.console.copy}
          </button>

          <button
            onClick={() => clearLogs(instanceId)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t.console.clear}
          </button>

          {isRunning && (
            <button
              onClick={handleKill}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 hover:bg-red-500/25 transition cursor-pointer"
            >
              <OctagonX className="w-3.5 h-3.5" />
              {t.console.kill}
            </button>
          )}
        </div>
      </div>

      {/* Virtualized log list */}
      <div
        ref={parentRef}
        data-no-i18n="true"
        className="flex-1 overflow-auto font-mono text-xs p-3 select-text"
      >
        {filtered.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-sm font-sans">
            {t.console.empty}
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vItem) => {
              const entry = filtered[vItem.index];
              return (
                <div
                  key={vItem.key}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vItem.start}px)`,
                  }}
                  className={`whitespace-pre leading-[22px] ${levelColor(entry.level)}`}
                >
                  {entry.line}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
