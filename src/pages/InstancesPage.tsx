import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Clock,
  FolderOpen,
  LayoutGrid,
  List,
  Loader2,
  Play,
  Plus,
  Search,
  Square,
  Terminal,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";

function formatPlaytime(seconds: number, locale: string): string {
  if (seconds < 60) return locale === "ru" ? "< 1 мин" : "< 1 min";
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return locale === "ru" ? `${mins} мин` : `${mins}m`;
  const hrs = (mins / 60).toFixed(1);
  return locale === "ru" ? `${hrs} ч` : `${hrs}h`;
}

export function InstancesPage() {
  const locale = useAppStore((s) => s.locale);
  const statuses = useAppStore((s) => s.statuses);
  const openInstance = useAppStore((s) => s.openInstance);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);

  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (instancesQuery.data ?? []).filter((inst) => {
      if (!q) return true;
      return (
        inst.name.toLowerCase().includes(q) ||
        inst.mcVersion.toLowerCase().includes(q) ||
        (inst.groupName ?? "").toLowerCase().includes(q)
      );
    });
  }, [instancesQuery.data, search]);

  const handleLaunch = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      await api.launchInstance(id);
    } catch (err) {
      showToast("error", formatError(err));
    }
  };

  const handleKill = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      await api.killInstance(id);
    } catch (err) {
      showToast("error", formatError(err));
    }
  };

  const statusBadge = (id: string) => {
    const st = statuses[id]?.status;
    if (!st || st === "exited") return null;
    if (st === "running") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          {t.instances.running}
        </span>
      );
    }
    if (st === "crashed") {
      return (
        <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
          {t.instances.crashed}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
        <Loader2 className="w-3 h-3 animate-spin" />
        {st === "downloading"
          ? t.instances.downloading
          : st === "launching"
            ? t.instances.launching
            : t.instances.preparing}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            {t.instances.title}
          </h1>
          <p className="text-sm text-zinc-400">{t.instances.subtitle}</p>
        </div>

        <button
          onClick={() => setCreateModalOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 text-zinc-950 font-semibold text-sm hover:bg-emerald-400 transition shadow-lg shadow-emerald-500/15 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          {t.instances.newInstance}
        </button>
      </div>

      {/* Search & view toggle */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.instances.searchPlaceholder}
            className="w-full pl-9 pr-3 py-2 text-sm rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        <div className="flex items-center rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          <button
            onClick={() => setViewMode("grid")}
            className={`p-1.5 rounded-lg transition cursor-pointer ${
              viewMode === "grid"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            onClick={() => setViewMode("list")}
            className={`p-1.5 rounded-lg transition cursor-pointer ${
              viewMode === "list"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Content */}
      {instancesQuery.isLoading ? (
        <div className="py-20 flex justify-center text-zinc-500">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 py-16 px-6 text-center">
          <h3 className="text-base font-semibold text-zinc-200 mb-1.5">
            {t.instances.emptyTitle}
          </h3>
          <p className="text-sm text-zinc-500 max-w-md mx-auto mb-5">
            {t.instances.emptyDesc}
          </p>
          <button
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 font-semibold text-xs hover:bg-emerald-400 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {t.instances.newInstance}
          </button>
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((inst) => {
            const st = statuses[inst.id]?.status;
            const busy =
              st === "preparing" ||
              st === "downloading" ||
              st === "launching" ||
              st === "running";

            return (
              <div
                key={inst.id}
                onClick={() => openInstance(inst.id)}
                className="group rounded-2xl border border-zinc-800/90 bg-zinc-900/60 hover:bg-zinc-900 hover:border-zinc-700 p-4 transition cursor-pointer flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-semibold text-sm text-zinc-100 truncate">
                        {inst.name}
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                      <span className="font-mono px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-200">
                        {inst.mcVersion}
                      </span>
                      <span className="capitalize px-2 py-0.5 rounded-md bg-zinc-800/60 text-zinc-400">
                        {inst.loaderType}
                      </span>
                      {inst.groupName && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300">
                          {inst.groupName}
                        </span>
                      )}
                    </div>
                  </div>
                  {statusBadge(inst.id)}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-zinc-800/70">
                  <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
                    <Clock className="w-3.5 h-3.5" />
                    {inst.playtimeSeconds > 0
                      ? formatPlaytime(inst.playtimeSeconds, locale)
                      : t.instances.neverPlayed}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openInstance(inst.id, "console");
                      }}
                      className="p-2 rounded-lg border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
                      title={t.detail.console}
                    >
                      <Terminal className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        api.openPathInExplorer(inst.dirPath);
                      }}
                      className="p-2 rounded-lg border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
                      title={t.instances.openFolder}
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                    {busy ? (
                      <button
                        onClick={(e) => handleKill(e, inst.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 hover:bg-red-500/25 text-xs font-semibold transition cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        {t.instances.stop}
                      </button>
                    ) : (
                      <button
                        onClick={(e) => handleLaunch(e, inst.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold transition cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        {t.instances.play}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 divide-y divide-zinc-800/80 overflow-hidden">
          {filtered.map((inst) => {
            const st = statuses[inst.id]?.status;
            const busy =
              st === "preparing" ||
              st === "downloading" ||
              st === "launching" ||
              st === "running";
            return (
              <div
                key={inst.id}
                onClick={() => openInstance(inst.id)}
                className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-zinc-900 transition cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-zinc-100 truncate">
                      {inst.name}
                    </div>
                    <div className="text-xs text-zinc-500 font-mono">
                      {inst.mcVersion} • {inst.loaderType}
                    </div>
                  </div>
                  {statusBadge(inst.id)}
                </div>

                <div className="flex items-center gap-2">
                  {busy ? (
                    <button
                      onClick={(e) => handleKill(e, inst.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 text-xs font-semibold cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      {t.instances.stop}
                    </button>
                  ) : (
                    <button
                      onClick={(e) => handleLaunch(e, inst.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      {t.instances.play}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
