import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export interface LightboxImage {
  url: string;
  title?: string | null;
}

interface ScreenshotLightboxProps {
  images: LightboxImage[];
  index: number;
  onChangeIndex: (next: number) => void;
  onClose: () => void;
}

export function ScreenshotLightbox({
  images,
  index,
  onChangeIndex,
  onClose,
}: ScreenshotLightboxProps) {
  const [zoom, setZoom] = useState(1);

  const safeIdx = Math.max(0, Math.min(images.length - 1, index));
  const current = images[safeIdx];
  const hasPrev = safeIdx > 0;
  const hasNext = safeIdx < images.length - 1;

  useEffect(() => {
    setZoom(1);
  }, [safeIdx]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && hasPrev) onChangeIndex(safeIdx - 1);
      else if (e.key === "ArrowRight" && hasNext) onChangeIndex(safeIdx + 1);
      else if (e.key === "+" || e.key === "=")
        setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
      else if (e.key === "-")
        setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      else if (e.key === "0") setZoom(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [safeIdx, hasPrev, hasNext, onChangeIndex, onClose]);

  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.2 : -0.2;
      setZoom((z) => Math.max(0.5, Math.min(4, +(z + delta).toFixed(2))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [current]);

  if (!current) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="force-dark fixed inset-0 z-[110] bg-black/92 backdrop-blur-md flex flex-col select-none"
      onClick={onClose}
    >
      {/* Top toolbar (cleanly above everything, never covered by titlebar) */}
      <div
        className="shrink-0 flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/10 bg-black/60"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="px-2.5 py-1 rounded-full bg-white/10 font-mono text-xs text-zinc-200 shrink-0">
            {safeIdx + 1} / {images.length}
          </span>
          {current.title && (
            <span className="text-xs font-medium text-zinc-300 truncate">
              {current.title}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={zoom <= 0.5}
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
            className="p-2 rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
            title="Уменьшить (-)"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="w-12 text-center font-mono text-xs text-zinc-200">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            disabled={zoom >= 4}
            onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}
            className="p-2 rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
            title="Увеличить (+)"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={zoom === 1}
            onClick={() => setZoom(1)}
            className="p-2 rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
            title="Сбросить масштаб (0)"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-2 p-2 rounded-full bg-white/10 text-white hover:bg-red-500/80 transition cursor-pointer"
            title="Закрыть (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main viewport with Prev / Next buttons */}
      <div
        ref={viewportRef}
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-auto p-6"
      >
        <button
          type="button"
          disabled={!hasPrev}
          onClick={(e) => {
            e.stopPropagation();
            if (hasPrev) onChangeIndex(safeIdx - 1);
          }}
          className={`fixed left-5 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full border transition ${
            hasPrev
              ? "bg-black/70 border-white/20 text-white hover:bg-white/20 cursor-pointer"
              : "bg-black/30 border-white/5 text-zinc-600 cursor-not-allowed"
          }`}
          title="Предыдущий (←)"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <img
          src={current.url}
          alt={current.title ?? ""}
          onClick={(e) => e.stopPropagation()}
          style={{
            transform: `scale(${zoom})`,
            transition: "transform 160ms ease-out",
          }}
          className="max-w-[85vw] max-h-[80vh] rounded-2xl border border-white/15 object-contain shadow-2xl"
        />

        <button
          type="button"
          disabled={!hasNext}
          onClick={(e) => {
            e.stopPropagation();
            if (hasNext) onChangeIndex(safeIdx + 1);
          }}
          className={`fixed right-5 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full border transition ${
            hasNext
              ? "bg-black/70 border-white/20 text-white hover:bg-white/20 cursor-pointer"
              : "bg-black/30 border-white/5 text-zinc-600 cursor-not-allowed"
          }`}
          title="Следующий (→)"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
    </div>,
    document.body
  );
}
