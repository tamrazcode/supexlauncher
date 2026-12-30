import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  icon?: ReactNode;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  searchable?: boolean;
  className?: string;
  disabled?: boolean;
}

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "Выберите...",
  searchable = false,
  className = "",
  disabled = false,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 220 });

  const selected = options.find((o) => o.value === value) ?? null;

  const filtered = searchable && query.trim()
    ? options.filter(
        (o) =>
          o.label.toLowerCase().includes(query.trim().toLowerCase()) ||
          (o.sublabel ?? "").toLowerCase().includes(query.trim().toLowerCase())
      )
    : options;

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const spaceBelow = window.innerHeight - rect.bottom;
      const menuHeight = Math.min(280, options.length * 40 + (searchable ? 46 : 16));
      const top =
        spaceBelow < menuHeight && rect.top > menuHeight
          ? rect.top - menuHeight - 6
          : rect.bottom + 6;
      setCoords({
        top: Math.max(8, top),
        left: Math.min(rect.left, window.innerWidth - Math.max(rect.width, 200) - 8),
        width: Math.max(rect.width, 190),
      });
    };
    updatePos();

    const onMouseDown = (e: MouseEvent) => {
      if (
        !triggerRef.current?.contains(e.target as Node) &&
        !menuRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };

    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open, options.length, searchable]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
        className={`inline-flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-[#0b0c10] border border-white/[0.1] hover:border-white/20 text-xs text-zinc-100 transition disabled:opacity-50 cursor-pointer ${className}`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          {selected?.icon}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
            }}
            className="z-[90] rounded-2xl obsidian-modal p-1.5 shadow-2xl max-h-72 flex flex-col"
          >
            {searchable && (
              <div className="relative mb-1.5 px-1 pt-0.5">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-black/50 border border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
                />
              </div>
            )}
            <div className="overflow-y-auto space-y-0.5">
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-zinc-500">
                  Ничего не найдено
                </div>
              ) : (
                filtered.map((opt) => {
                  const active = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition cursor-pointer ${
                        active
                          ? "accent-active border"
                          : "text-zinc-200 hover:bg-white/[0.06] border border-transparent"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {opt.icon}
                        <div className="min-w-0">
                          <div className="truncate font-medium">{opt.label}</div>
                          {opt.sublabel && (
                            <div className="text-[10px] text-zinc-500 truncate">
                              {opt.sublabel}
                            </div>
                          )}
                        </div>
                      </div>
                      {active && (
                        <Check
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: "var(--accent-400)" }}
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
