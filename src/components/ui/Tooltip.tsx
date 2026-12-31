import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface TooltipProps {
  label: string;
  children: ReactNode;
  side?: "right" | "top" | "bottom";
  enabled?: boolean;
}

export function Tooltip({
  label,
  children,
  side = "right",
  enabled = true,
}: TooltipProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  if (!enabled) return <>{children}</>;

  const show = () => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (side === "right") {
      setPos({
        top: Math.max(20, Math.min(vh - 20, rect.top + rect.height / 2)),
        left: Math.min(vw - 140, rect.right + pad),
      });
    } else if (side === "top") {
      setPos({
        top: Math.max(36, rect.top - 8),
        left: Math.max(80, Math.min(vw - 80, rect.left + rect.width / 2)),
      });
    } else {
      setPos({
        top: Math.min(vh - 36, rect.bottom + 8),
        left: Math.max(80, Math.min(vw - 80, rect.left + rect.width / 2)),
      });
    }
  };

  const hide = () => setPos(null);

  const transform =
    side === "right"
      ? "translateY(-50%)"
      : side === "top"
        ? "translate(-50%, -100%)"
        : "translateX(-50%)";

  return (
    <div
      ref={wrapRef}
      className="inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onMouseDown={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {pos &&
        label &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              transform,
            }}
            className="pointer-events-none z-[120] whitespace-nowrap px-3 py-1.5 rounded-xl obsidian-modal text-[11px] font-semibold text-zinc-100 shadow-2xl backdrop-blur-md"
          >
            {label}
          </div>,
          document.body
        )}
    </div>
  );
}
