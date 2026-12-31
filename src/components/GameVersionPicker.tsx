import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { api } from "../lib/tauri";

interface GameVersionPickerProps {
  value: string;
  onChange: (version: string) => void;
}

/** Modrinth-style game version chips with search and a "show all versions" toggle. */
export function GameVersionPicker({ value, onChange }: GameVersionPickerProps) {
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const manifestQuery = useQuery({
    queryKey: ["mc-versions"],
    queryFn: () => api.fetchMcVersions(false),
    staleTime: 1000 * 60 * 30,
  });

  const versions = useMemo(() => {
    const all = manifestQuery.data?.versions ?? [];
    const filtered = showAll ? all : all.filter((v) => v.type === "release");
    const q = search.trim().toLowerCase();
    return q ? filtered.filter((v) => v.id.toLowerCase().includes(q)) : filtered;
  }, [manifestQuery.data, showAll, search]);

  return (
    <div className="space-y-2.5">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Поиск версии..."
          className="w-full pl-8 pr-3 py-2 text-xs rounded-full bg-black/40 border border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
        />
      </div>

      {manifestQuery.isLoading ? (
        <div className="py-6 flex justify-center text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin" />
        </div>
      ) : (
        <div className="max-h-44 overflow-y-auto pr-1 flex flex-wrap gap-1.5">
          {versions.length === 0 ? (
            <div className="text-xs text-zinc-500 py-2">Версии не найдены</div>
          ) : (
            versions.map((v) => {
              const active = value === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onChange(active ? "" : v.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-medium border transition cursor-pointer ${
                    active
                      ? "accent-active"
                      : "border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09]"
                  }`}
                >
                  {v.id}
                </button>
              );
            })
          )}
        </div>
      )}

      <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={showAll}
          onChange={(e) => setShowAll(e.target.checked)}
        />
        Показать все версии (снапшоты)
      </label>
    </div>
  );
}
