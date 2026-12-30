import { ArrowDown, ArrowUp, Ban, Cpu, SlidersHorizontal } from "lucide-react";

export type MemoryMode = "unassigned" | "auto" | "manual";

interface JavaMemorySelectorProps {
  mode: MemoryMode;
  minMb: number;
  maxMb: number;
  totalSystemMb: number;
  availableSystemMb: number;
  onChange: (next: { mode: MemoryMode; minMb: number; maxMb: number }) => void;
}

const PRESETS_GB = [2, 4, 6, 8, 12, 16];

function formatGb(mb: number): string {
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function JavaMemorySelector({
  mode,
  minMb,
  maxMb,
  totalSystemMb,
  availableSystemMb,
  onChange,
}: JavaMemorySelectorProps) {
  const safeTotal = Math.max(4096, totalSystemMb || 16384);
  const safeAvailable = Math.min(safeTotal, availableSystemMb || Math.floor(safeTotal * 0.5));
  const usedSystemMb = Math.max(0, safeTotal - safeAvailable);
  const sliderMax = Math.min(32768, Math.floor(safeTotal / 512) * 512);

  const autoMax = Math.max(
    1024,
    Math.floor(Math.min(8192, Math.max(2048, safeAvailable / 2)) / 512) * 512
  );
  const effectiveMin = mode === "auto" ? 512 : minMb;
  const effectiveMax = mode === "auto" ? autoMax : maxMb;

  const usedPct = Math.min(100, (usedSystemMb / safeTotal) * 100);
  const allocStartPct = Math.min(100, (effectiveMin / safeTotal) * 100);
  const allocEndPct = Math.min(100, (effectiveMax / safeTotal) * 100);

  const modes: { id: MemoryMode; label: string; icon: typeof Cpu }[] = [
    { id: "unassigned", label: "Не назначено", icon: Ban },
    { id: "auto", label: "Автоматически", icon: Cpu },
    { id: "manual", label: "Вручную", icon: SlidersHorizontal },
  ];

  return (
    <div className="obsidian-panel rounded-3xl p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="glow-icon-tile !w-9 !h-9"
            style={{ color: "var(--accent-400)" }}
          >
            <Cpu className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">Память Java</h2>
            <p className="text-[11px] text-zinc-400">
              Назначение оперативной памяти для JVM (-Xms / -Xmx)
            </p>
          </div>
        </div>

        {/* 3-way segmented mode switcher */}
        <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/40 p-1 gap-0.5">
          {modes.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() =>
                  onChange({
                    mode: m.id,
                    minMb,
                    maxMb,
                  })
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  active
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-zinc-100"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* System memory live bar */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-zinc-400">
            <Cpu className="w-3.5 h-3.5" />
            Свободная память системы:{" "}
            <strong className="font-mono text-zinc-200">
              {formatGb(safeAvailable)} / {formatGb(safeTotal)}
            </strong>
          </span>
          <span className="font-mono text-zinc-300">
            {mode === "unassigned"
              ? "Выделено: по умолчанию JVM"
              : mode === "auto"
                ? `Автовыделение: ${effectiveMin} MB – ${effectiveMax} MB`
                : `Выделено: ${effectiveMin} MB – ${effectiveMax} MB`}
          </span>
        </div>

        <div className="relative h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
          {/* Used by OS */}
          <div
            className="absolute inset-y-0 left-0 bg-zinc-500/45 transition-all duration-300"
            style={{ width: `${usedPct}%` }}
            title="Занято системой"
          />
          {/* Allocated min -> max range */}
          {mode !== "unassigned" && (
            <div
              className="absolute inset-y-0 rounded-full transition-all duration-200"
              style={{
                left: `${Math.min(allocStartPct, 96)}%`,
                width: `${Math.max(2, allocEndPct - allocStartPct)}%`,
                background: `linear-gradient(90deg, #f97316 0%, var(--accent-500) 100%)`,
              }}
            />
          )}
        </div>
      </div>

      {/* Manual sliders + numeric inputs */}
      {mode === "manual" ? (
        <div className="space-y-4 pt-1">
          {/* Min RAM */}
          <div className="flex items-center gap-4">
            <div className="w-40 shrink-0 flex items-center gap-2 text-xs font-medium text-zinc-200">
              <ArrowDown className="w-3.5 h-3.5 text-orange-400" />
              Минимальная память
            </div>
            <input
              type="range"
              min={256}
              max={sliderMax}
              step={256}
              value={minMb}
              onChange={(e) => {
                const nextMin = Number(e.target.value);
                onChange({
                  mode,
                  minMb: nextMin,
                  maxMb: Math.max(maxMb, nextMin),
                });
              }}
              className="flex-1"
              style={{ accentColor: "#f97316" }}
            />
            <div className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-white/10 bg-black/40 w-28 shrink-0">
              <input
                type="number"
                min={256}
                max={sliderMax}
                step={256}
                value={minMb}
                onChange={(e) => {
                  const v = Math.max(256, Math.min(sliderMax, Number(e.target.value) || 256));
                  onChange({ mode, minMb: v, maxMb: Math.max(maxMb, v) });
                }}
                className="w-full bg-transparent text-right font-mono text-xs text-zinc-100 focus:outline-none"
              />
              <span className="text-[11px] font-mono text-zinc-500">MB</span>
            </div>
          </div>

          {/* Max RAM */}
          <div className="flex items-center gap-4">
            <div className="w-40 shrink-0 flex items-center gap-2 text-xs font-medium text-zinc-200">
              <ArrowUp
                className="w-3.5 h-3.5"
                style={{ color: "var(--accent-400)" }}
              />
              Максимальная память
            </div>
            <input
              type="range"
              min={512}
              max={sliderMax}
              step={256}
              value={maxMb}
              onChange={(e) => {
                const nextMax = Number(e.target.value);
                onChange({
                  mode,
                  minMb: Math.min(minMb, nextMax),
                  maxMb: nextMax,
                });
              }}
              className="flex-1"
            />
            <div className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-white/10 bg-black/40 w-28 shrink-0">
              <input
                type="number"
                min={512}
                max={sliderMax}
                step={256}
                value={maxMb}
                onChange={(e) => {
                  const v = Math.max(512, Math.min(sliderMax, Number(e.target.value) || 1024));
                  onChange({ mode, minMb: Math.min(minMb, v), maxMb: v });
                }}
                className="w-full bg-transparent text-right font-mono text-xs text-zinc-100 focus:outline-none"
              />
              <span className="text-[11px] font-mono text-zinc-500">MB</span>
            </div>
          </div>

          {/* Quick presets */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-zinc-400 mr-1">Предустановки:</span>
            {PRESETS_GB.filter((gb) => gb * 1024 <= sliderMax).map((gb) => {
              const targetMb = gb * 1024;
              const active = maxMb === targetMb;
              return (
                <button
                  key={gb}
                  type="button"
                  onClick={() =>
                    onChange({
                      mode: "manual",
                      minMb: Math.min(minMb, targetMb),
                      maxMb: targetMb,
                    })
                  }
                  className={`px-3 py-1 rounded-full text-xs font-mono font-semibold border transition cursor-pointer ${
                    active
                      ? "accent-active"
                      : "border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:bg-white/[0.08]"
                  }`}
                >
                  {gb} GB
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.07] bg-black/30 px-4 py-3 text-xs text-zinc-400">
          {mode === "unassigned"
            ? "Аргументы -Xms и -Xmx не передаются — JVM самостоятельно управляет выделением памяти."
            : `Supex автоматически выделит оптимальный объём памяти при запуске (сейчас: ${effectiveMin} MB – ${effectiveMax} MB с учётом свободной ОЗУ).`}
        </div>
      )}
    </div>
  );
}
