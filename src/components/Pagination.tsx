import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface PaginationProps {
  page: number; // 1-based
  totalPages: number;
  onChange: (page: number) => void;
}

function buildPageList(page: number, total: number): (number | "…")[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const set = new Set<number>([1, total, page, page - 1, page + 1]);
  if (page <= 3) {
    [2, 3, 4].forEach((n) => set.add(n));
  }
  if (page >= total - 2) {
    [total - 1, total - 2, total - 3].forEach((n) => set.add(n));
  }
  const sorted = [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  sorted.forEach((n, idx) => {
    if (idx > 0 && n - sorted[idx - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

export function Pagination({ page, totalPages, onChange }: PaginationProps) {
  if (totalPages <= 1) return null;
  const items = buildPageList(page, totalPages);
  const canPrev = page > 1;
  const canNext = page < totalPages;

  return (
    <div className="flex items-center justify-center gap-1.5 py-2 select-none">
      <button
        type="button"
        disabled={!canPrev}
        onClick={() => onChange(page - 1)}
        className="w-9 h-9 rounded-full flex items-center justify-center border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      {items.map((it, idx) =>
        it === "…" ? (
          <span key={`gap-${idx}`} className="w-7 text-center text-zinc-500 text-sm">
            …
          </span>
        ) : (
          <button
            key={it}
            type="button"
            onClick={() => onChange(it)}
            className={`min-w-9 h-9 px-2 rounded-full text-xs font-semibold font-mono border transition cursor-pointer ${
              it === page
                ? "accent-active"
                : "border-transparent text-zinc-300 hover:bg-white/[0.08]"
            }`}
          >
            {it}
          </button>
        )
      )}

      <button
        type="button"
        disabled={!canNext}
        onClick={() => onChange(page + 1)}
        className="w-9 h-9 rounded-full flex items-center justify-center border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

/**
 * Client-side pagination for lists that are already loaded in memory.
 * `resetKey` resets to the first page when switching tab / instance / world.
 */
export function usePagination<T>(items: T[], pageSize: number, resetKey: string) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const safePage = Math.min(page, totalPages);
  return {
    page: safePage,
    totalPages,
    total: items.length,
    setPage,
    items: items.slice((safePage - 1) * pageSize, safePage * pageSize),
  };
}
