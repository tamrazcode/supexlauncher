import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  Bookmark,
  Briefcase,
  Compass,
  Folder,
  FolderKanban,
  Gamepad2,
  Layers,
  Server,
  Shield,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  GROUP_COLORS,
  getGroupColor,
  type InstanceGroup,
} from "../lib/instanceGroups";

export const GROUP_ICON_PRESETS = [
  { id: "folder", label: "Папка", icon: Folder },
  { id: "kanban", label: "Сборки", icon: FolderKanban },
  { id: "archive", label: "Архив", icon: Archive },
  { id: "layers", label: "Слои", icon: Layers },
  { id: "briefcase", label: "Портфель", icon: Briefcase },
  { id: "bookmark", label: "Закладки", icon: Bookmark },
  { id: "gamepad", label: "Игры", icon: Gamepad2 },
  { id: "server", label: "Серверы", icon: Server },
  { id: "compass", label: "Приключения", icon: Compass },
  { id: "shield", label: "Выживание", icon: Shield },
  { id: "sparkles", label: "Шейдеры", icon: Sparkles },
];

export function GroupIconAvatar({
  icon,
  color,
  size = 38,
}: {
  icon: string;
  color: string;
  size?: number;
}) {
  const col = getGroupColor(color);
  if (icon.startsWith("data:image/")) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderColor: `rgba(${col.rgb}, 0.55)`,
        }}
        className="rounded-xl overflow-hidden border bg-black/50 shrink-0"
      >
        <img src={icon} alt="" className="w-full h-full object-cover" />
      </div>
    );
  }
  const preset =
    GROUP_ICON_PRESETS.find((p) => p.id === icon) ?? GROUP_ICON_PRESETS[0];
  const Icon = preset.icon;
  return (
    <div
      style={{
        width: size,
        height: size,
        backgroundColor: `rgba(${col.rgb}, 0.16)`,
        borderColor: `rgba(${col.rgb}, 0.45)`,
        color: col.hex,
      }}
      className="rounded-xl border flex items-center justify-center shrink-0"
    >
      <Icon style={{ width: Math.round(size * 0.48), height: Math.round(size * 0.48) }} />
    </div>
  );
}

interface GroupEditorModalProps {
  initial?: InstanceGroup | null;
  onClose: () => void;
  onSave: (data: { name: string; color: string; icon: string }) => void;
}

export function GroupEditorModal({
  initial,
  onClose,
  onSave,
}: GroupEditorModalProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [color, setColor] = useState(initial?.color ?? "emerald");
  const [icon, setIcon] = useState(initial?.icon ?? "folder");
  const fileRef = useRef<HTMLInputElement>(null);

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setIcon(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl solid-popover p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white">
            {initial ? "Настройка группы" : "Новая группа инстансов"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preview + Name */}
        <div className="flex items-center gap-3.5">
          <GroupIconAvatar icon={icon} color={color} size={48} />
          <div className="flex-1 min-w-0">
            <label className="block text-xs text-zinc-400 mb-1">
              Название группы
            </label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: Модпаки, Выживание..."
              className="w-full px-3.5 py-2 text-sm rounded-xl bg-black/45 border border-white/12 text-white placeholder:text-zinc-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Color picker */}
        <div className="space-y-2">
          <div className="text-xs text-zinc-400">Цвет группы</div>
          <div className="flex flex-wrap gap-2">
            {GROUP_COLORS.map((c) => {
              const active = color === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setColor(c.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                    active
                      ? "border-white/50 bg-white/12 text-white"
                      : "border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full"
                    style={{ backgroundColor: c.hex }}
                  />
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Icon picker + upload */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-400">Иконка группы</span>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline cursor-pointer"
              style={{ color: "var(--accent-400)" }}
            >
              <Upload className="w-3 h-3" />
              Своя картинка
            </button>
          </div>
          <div className="grid grid-cols-6 gap-2">
            {GROUP_ICON_PRESETS.map((p) => {
              const Icon = p.icon;
              const active = icon === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setIcon(p.id)}
                  title={p.label}
                  className={`h-10 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                    active
                      ? "accent-active"
                      : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09]"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full border border-white/10 text-xs font-semibold text-zinc-300 hover:bg-white/10 cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => {
              if (!name.trim()) return;
              onSave({ name: name.trim(), color, icon });
            }}
            className="btn-luminous px-5 py-2 text-xs"
          >
            {initial ? "Сохранить" : "Создать группу"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
