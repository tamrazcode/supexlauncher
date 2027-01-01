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
        style={
          checked
            ? {
                backgroundColor: "rgba(var(--accent-rgb), 0.35)",
                borderColor: "rgba(var(--accent-rgb), 0.7)",
                boxShadow: "inset 0 0 12px rgba(var(--accent-rgb), 0.55)",
              }
            : undefined
        }
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-[background-color,border-color,box-shadow] duration-300 ease-out active:scale-95 cursor-pointer ${
          checked ? "" : "bg-white/[0.06] border-white/15"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
            checked ? "translate-x-5.5" : "translate-x-1"
          }`}
        />
      </button>
    </label>
  );
}
