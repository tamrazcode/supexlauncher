import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Loader2, X } from "lucide-react";
import type { Instance } from "../lib/types";

interface CloneInstanceModalProps {
  instance: Instance | null;
  onClose: () => void;
  onConfirm: (opts: {
    newName: string;
    copyMods: boolean;
    copyResourcepacks: boolean;
    copyShaderpacks: boolean;
    copyConfigs: boolean;
    copyWorlds: boolean;
    copyScreenshots: boolean;
  }) => Promise<void>;
}

export function CloneInstanceModal({
  instance,
  onClose,
  onConfirm,
}: CloneInstanceModalProps) {
  const [newName, setNewName] = useState(
    instance ? `${instance.name} (Копия)` : ""
  );
  const [copyMods, setCopyMods] = useState(true);
  const [copyResourcepacks, setCopyResourcepacks] = useState(true);
  const [copyShaderpacks, setCopyShaderpacks] = useState(true);
  const [copyConfigs, setCopyConfigs] = useState(true);
  const [copyWorlds, setCopyWorlds] = useState(false);
  const [copyScreenshots, setCopyScreenshots] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!instance) return;
    setNewName(`${instance.name} (Копия)`);
    setCopyMods(true);
    setCopyResourcepacks(true);
    setCopyShaderpacks(true);
    setCopyConfigs(true);
    setCopyWorlds(false);
    setCopyScreenshots(false);
  }, [instance?.id]);

  useEffect(() => {
    if (!instance) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [instance, busy, onClose]);

  if (!instance) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onConfirm({
        newName: newName.trim() || `${instance.name} (Копия)`,
        copyMods,
        copyResourcepacks,
        copyShaderpacks,
        copyConfigs,
        copyWorlds,
        copyScreenshots,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const toggles = [
    { label: "Моды (hardlinks — почти 0 МБ)", value: copyMods, set: setCopyMods },
    { label: "Конфиги и настройки игры", value: copyConfigs, set: setCopyConfigs },
    { label: "Ресурспаки", value: copyResourcepacks, set: setCopyResourcepacks },
    { label: "Шейдеры", value: copyShaderpacks, set: setCopyShaderpacks },
    { label: "Миры (saves)", value: copyWorlds, set: setCopyWorlds },
    { label: "Скриншоты", value: copyScreenshots, set: setCopyScreenshots },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl obsidian-modal p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Copy className="w-4 h-4" style={{ color: "var(--accent-400)" }} />
            Клонировать сборку
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Название копии
          </label>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none focus:border-white/25"
          />
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-zinc-300">
            Что перенести в копию:
          </div>
          {toggles.map((item) => (
            <label
              key={item.label}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.05] text-xs text-zinc-200 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={item.value}
                onChange={(e) => item.set(e.target.checked)}
              />
              {item.label}
            </label>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full border border-white/10 bg-white/[0.04] text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={busy}
            className="btn-luminous px-5 py-2 text-xs"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            Клонировать
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
