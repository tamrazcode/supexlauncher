import { useState, type ReactNode } from "react";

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
  const [visible, setVisible] = useState(false);

  if (!enabled) return <>{children}</>;

  const posClass =
    side === "right"
      ? "left-full top-1/2 -translate-y-1/2 ml-2.5"
      : side === "top"
        ? "bottom-full left-1/2 -translate-x-1/2 mb-2"
        : "top-full left-1/2 -translate-x-1/2 mt-2";

  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
    >
      {children}
      {visible && (
        <div
          className={`pointer-events-none absolute z-[85] ${posClass} whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#0d0f14] border border-white/15 text-[11px] font-medium text-zinc-100 shadow-xl`}
        >
          {label}
        </div>
      )}
    </div>
  );
}
