interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
}

export function Switch({ checked, onChange, label, description }: SwitchProps) {
  return (
    <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
      {(label || description) && (
        <div className="min-w-0">
          {label && <div className="text-xs font-medium text-zinc-100">{label}</div>}
          {description && (
            <div className="text-[11px] text-zinc-500 mt-0.5">{description}</div>
          )}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition cursor-pointer ${
          checked
            ? "bg-emerald-500/35 border-emerald-400/60 shadow-[inset_0_0_12px_rgba(16,185,129,0.5)]"
            : "bg-white/[0.06] border-white/15"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
            checked ? "translate-x-5.5" : "translate-x-1"
          }`}
        />
      </button>
    </label>
  );
}
