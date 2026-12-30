import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const estWidth = 220;
  const estHeight = menu.items.length * 36 + (menu.title ? 34 : 14);
  const left = Math.min(menu.x, window.innerWidth - estWidth - 10);
  const top = Math.min(menu.y, window.innerHeight - estHeight - 10);

  return createPortal(
    <div
      ref={ref}
      style={{
        position: "fixed",
        left: Math.max(8, left),
        top: Math.max(8, top),
        width: estWidth,
      }}
      className="z-[95] rounded-2xl obsidian-modal p-1.5 shadow-2xl space-y-0.5 select-none"
    >
      {menu.title && (
        <div className="px-2.5 py-1.5 text-[11px] font-bold text-zinc-400 truncate">
          {menu.title}
        </div>
      )}
      {menu.items.map((item, idx) => (
        <button
          key={idx}
          type="button"
          disabled={item.disabled}
          onClick={() => {
            onClose();
            item.onClick();
          }}
          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs font-medium transition disabled:opacity-40 cursor-pointer ${
            item.danger
              ? "text-red-300 hover:bg-red-500/15 hover:text-red-200"
              : "text-zinc-200 hover:bg-white/[0.08] hover:text-white"
          }`}
        >
          {item.icon && <span className="shrink-0 opacity-85">{item.icon}</span>}
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>,
    document.body
  );
}
