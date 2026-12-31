import { useEffect, useState } from "react";
import { Activity, Cpu, MemoryStick } from "lucide-react";
import { api } from "../lib/tauri";
import type { ProcessStats } from "../lib/types";

interface ProcessMonitorBarProps {
  instanceId: string;
  running: boolean;
  maxMemoryMb?: number | null;
}

function Sparkline({
  values,
  max,
  color,
}: {
  values: number[];
  max: number;
  color: string;
}) {
  if (values.length < 2) return null;
  const w = 88;
  const h = 24;
  const safeMax = Math.max(1, max);
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - Math.min(1, Math.max(0, v / safeMax)) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} className="overflow-visible shrink-0">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

export function ProcessMonitorBar({
  instanceId,
  running,
  maxMemoryMb,
}: ProcessMonitorBarProps) {
  const [stats, setStats] = useState<ProcessStats | null>(null);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);

  useEffect(() => {
    if (!running) {
      setStats(null);
      setRamHistory([]);
      setCpuHistory([]);
      return;
    }
    let alive = true;
    const poll = async () => {
      try {
        const s = await api.getInstanceProcessStats(instanceId);
        if (!alive || !s) return;
        setStats(s);
        setRamHistory((prev) => [...prev.slice(-24), s.memoryMb]);
        setCpuHistory((prev) => [...prev.slice(-24), s.cpuPercent]);
      } catch {
        // ignore transient poll errors
      }
    };
    poll();
    const t = window.setInterval(poll, 2000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [instanceId, running]);

  if (!running || !stats) return null;

  const limitMb = maxMemoryMb && maxMemoryMb > 0 ? maxMemoryMb : 4096;
  const ramMax = Math.max(limitMb, ...ramHistory, 512);
  const mins = Math.floor(stats.uptimeSecs / 60);
  const secs = stats.uptimeSecs % 60;

  return (
    <div className="obsidian-panel rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-4 border border-white/[0.08]">
      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
        <Activity className="w-3.5 h-3.5 animate-pulse" />
        <span>Процесс активен</span>
        <span className="font-mono text-[11px] text-zinc-400">
          • {mins}:{String(secs).padStart(2, "0")}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-5">
        <div className="flex items-center gap-2.5">
          <MemoryStick className="w-3.5 h-3.5 text-sky-400" />
          <div className="text-xs">
            <span className="font-mono font-bold text-white">
              {stats.memoryMb} МБ
            </span>
            <span className="text-zinc-500 font-mono"> / {limitMb} МБ</span>
          </div>
          <Sparkline values={ramHistory} max={ramMax} color="#38bdf8" />
        </div>

        <div className="flex items-center gap-2.5">
          <Cpu className="w-3.5 h-3.5 text-amber-400" />
          <div className="text-xs">
            <span className="font-mono font-bold text-white">
              {stats.cpuPercent.toFixed(0)}%
            </span>
            <span className="text-zinc-500"> CPU</span>
          </div>
          <Sparkline values={cpuHistory} max={100} color="#fbbf24" />
        </div>
      </div>
    </div>
  );
}
