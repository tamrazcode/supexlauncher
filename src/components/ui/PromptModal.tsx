import { useEffect, useState } from "react";
import { X } from "lucide-react";

interface PromptModalProps {
  open: boolean;
  title: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

export function PromptModal({
  open,
  title,
  initialValue,
  placeholder = "",
  confirmLabel = "Сохранить",
  onConfirm,
  onCancel,
}: PromptModalProps) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);

  if (!open) return null;

  return (
    <div
      onClick={onCancel}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onConfirm(value.trim());
        }}
        className="w-full max-w-sm rounded-3xl obsidian-modal p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-full text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          className="w-full px-3.5 py-2.5 text-sm rounded-2xl bg-black/50 border border-white/15 text-white focus:outline-none focus:border-[var(--accent-400)] select-text"
        />

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-full bg-white/[0.05] border border-white/10 text-xs text-zinc-300 hover:bg-white/10 cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={!value.trim()}
            className="btn-luminous px-5 py-2 text-xs"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
