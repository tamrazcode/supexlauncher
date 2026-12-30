import { useRef, useState, type ReactNode } from "react";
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

  if (!enabled) return <>{children}</>;

  const show = () => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (side === "right") {
      setPos({
        top: rect.top + rect.height / 2,
        left: rect.right + 10,
      });
    } else if (side === "top") {
      setPos({
        top: rect.top - 8,
        left: rect.left + rect.width / 2,
      });
    } else {
      setPos({
        top: rect.bottom + 8,
        left: rect.left + rect.width / 2,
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
    >
      {children}
      {pos &&
        createPortal(
          <div
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              transform,
            }}
            className="pointer-events-none z-[120] whitespace-nowrap px-3 py-1.5 rounded-xl bg-[#0c0e13]/95 border border-white/15 text-[11px] font-semibold text-zinc-100 shadow-2xl backdrop-blur-md"
          >
            {label}
          </div>,
          document.body
        )}
    </div>
  );
}
