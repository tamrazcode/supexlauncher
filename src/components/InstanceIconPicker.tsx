import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Anvil,
  Boxes,
  Compass,
  Crown,
  Flame,
  FlaskConical,
  Gem,
  Pickaxe,
  RotateCcw,
  Shield,
  Sparkles,
  Swords,
  Upload,
  Wand2,
  X,
} from "lucide-react";

export const ICON_PRESETS = [
  { id: "emerald", label: "Изумруд", icon: Gem, color: "text-emerald-400" },
  { id: "diamond", label: "Алмаз", icon: Sparkles, color: "text-cyan-400" },
  { id: "pickaxe", label: "Кирка", icon: Pickaxe, color: "text-sky-400" },
  { id: "sword", label: "Меч", icon: Swords, color: "text-rose-400" },
  { id: "nether", label: "Незер", icon: Flame, color: "text-orange-400" },
  { id: "magic", label: "Магия", icon: Wand2, color: "text-violet-400" },
  { id: "potion", label: "Зелье", icon: FlaskConical, color: "text-fuchsia-400" },
  { id: "anvil", label: "Наковальня", icon: Anvil, color: "text-zinc-300" },
  { id: "shield", label: "Щит", icon: Shield, color: "text-blue-400" },
  { id: "compass", label: "Компас", icon: Compass, color: "text-amber-400" },
  { id: "crown", label: "Корона", icon: Crown, color: "text-yellow-400" },
  { id: "block", label: "Блок", icon: Boxes, color: "text-emerald-300" },
] as const;

export function InstanceAvatar({
  iconPath,
  iconDataUrl,
  size = 40,
  className = "",
}: {
  iconPath?: string | null;
  iconDataUrl?: string | null;
  size?: number;
  className?: string;
}) {
  if (iconDataUrl || (iconPath && iconPath.startsWith("data:"))) {
    return (
      <img
        src={iconDataUrl || iconPath || ""}
        alt=""
        style={{ width: size, height: size }}
        className={`rounded-2xl object-cover border border-white/15 bg-zinc-900 shrink-0 ${className}`}
      />
    );
  }

  const presetId = iconPath?.startsWith("preset:")
    ? iconPath.slice("preset:".length)
    : "block";
  const preset =
    ICON_PRESETS.find((p) => p.id === presetId) ?? ICON_PRESETS[ICON_PRESETS.length - 1];
  const Icon = preset.icon;

  return (
    <div
      style={{ width: size, height: size }}
      className={`glow-icon-tile !rounded-2xl shrink-0 ${preset.color} ${className}`}
    >
      <Icon className="w-1/2 h-1/2" />
    </div>
  );
}

interface InstanceIconPickerProps {
  iconPath?: string | null;
  iconDataUrl?: string | null;
  onChange: (value: { iconPath: string | null; iconDataUrl: string | null }) => void;
}

export function InstanceIconPicker({
  iconPath,
  iconDataUrl,
  onChange,
}: InstanceIconPickerProps) {
  const [open, setOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      onChange({ iconPath: dataUrl, iconDataUrl: dataUrl });
      setOpen(false);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div className="relative inline-flex items-center gap-3">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group relative cursor-pointer"
        title="Изменить иконку инстанса"
      >
        <InstanceAvatar iconPath={iconPath} iconDataUrl={iconDataUrl} size={52} />
        <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center text-[10px] font-bold shadow">
          ✎
        </span>
      </button>

      {open &&
        createPortal(
          <div
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[85] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl obsidian-modal p-5 space-y-4 shadow-2xl"
            >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Иконка инстанса</h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-full text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {ICON_PRESETS.map((p) => {
                const Icon = p.icon;
                const active = iconPath === `preset:${p.id}`;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onChange({ iconPath: `preset:${p.id}`, iconDataUrl: null });
                      setOpen(false);
                    }}
                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-2xl border transition cursor-pointer ${
                      active
                        ? "border-emerald-400/60 bg-emerald-500/15"
                        : "border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07]"
                    }`}
                  >
                    <Icon className={`w-5 h-5 ${p.color}`} />
                    <span className="text-[10px] text-zinc-300">{p.label}</span>
                  </button>
                );
              })}
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleFile}
              className="hidden"
            />

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  onChange({ iconPath: null, iconDataUrl: null });
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Сбросить
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="btn-luminous px-4 py-1.5 text-xs"
              >
                <Upload className="w-3.5 h-3.5" />
                Загрузить с ПК
              </button>
            </div>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
}
