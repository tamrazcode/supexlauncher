import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Clock,
  Download,
  FolderOpen,
  LayoutGrid,
  List,
  Loader2,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Terminal,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";
import { InstanceAvatar } from "../components/InstanceIconPicker";
import { ImportInstanceModal } from "../components/ImportInstanceModal";
import { useInstanceContextMenu } from "../hooks/useInstanceContextMenu";

function formatPlaytime(seconds: number, locale: string): string {
  if (seconds < 60) return locale === "ru" ? "< 1 мин" : "< 1 min";
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return locale === "ru" ? `${mins} мин` : `${mins}m`;
  const hrs = (mins / 60).toFixed(1);
  return locale === "ru" ? `${hrs} ч` : `${hrs}h`;
}

function pillToneForLoader(loader: string): string {
  switch (loader.toLowerCase()) {
    case "fabric":
      return "glow-pill-blue";
    case "forge":
    case "neoforge":
      return "glow-pill-amber";
    case "quilt":
      return "glow-pill-violet";
    default:
      return "glow-pill-emerald";
  }
}

export function InstancesPage() {
  const locale = useAppStore((s) => s.locale);
  const statuses = useAppStore((s) => s.statuses);
  const openInstance = useAppStore((s) => s.openInstance);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);

  const [search, setSearch] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const instanceCtx = useInstanceContextMenu();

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
        <span className="glow-pill glow-pill-emerald">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
          {t.instances.running}
        </span>
      );
    }
    if (st === "crashed") {
      return <span className="glow-pill glow-pill-red">{t.instances.crashed}</span>;
    }
    return (
      <span className="glow-pill glow-pill-cyan">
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
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {t.instances.title}
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">{t.instances.subtitle}</p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-semibold text-zinc-200 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Импорт сборки
          </button>
          <button
            onClick={() => setCreateModalOpen(true)}
            className="btn-luminous px-5 py-2.5 text-sm"
          >
            <Plus className="w-4 h-4" />
            {t.instances.newInstance}
          </button>
        </div>
      </div>

      {/* Search & view toggle */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.instances.searchPlaceholder}
            className="w-full pl-10 pr-4 py-2.5 text-sm rounded-full bg-[#0b0c10] border border-white/[0.09] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        <div className="flex items-center rounded-full border border-white/[0.09] bg-[#0b0c10] p-1">
          <button
            onClick={() => setViewMode("grid")}
            className={`p-2 rounded-full transition cursor-pointer ${
              viewMode === "grid"
                ? "bg-white/10 text-white"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            onClick={() => setViewMode("list")}
            className={`p-2 rounded-full transition cursor-pointer ${
              viewMode === "list"
                ? "bg-white/10 text-white"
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
        <div className="obsidian-modal rounded-3xl py-16 px-6 text-center max-w-xl mx-auto">
          <div className="glow-icon-tile mx-auto mb-4 !w-12 !h-12 text-emerald-400">
            <Sparkles className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-bold text-white mb-1.5">
            {t.instances.emptyTitle}
          </h3>
          <p className="text-sm text-zinc-400 max-w-md mx-auto mb-6">
            {t.instances.emptyDesc}
          </p>
          <button
            onClick={() => setCreateModalOpen(true)}
            className="btn-luminous px-5 py-2.5 text-xs"
          >
            <Plus className="w-4 h-4" />
            {t.instances.newInstance}
          </button>
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((inst) => {
            const st = statuses[inst.id]?.status;
            const busy =
              st === "preparing" ||
              st === "downloading" ||
              st === "launching" ||
              st === "running";
            const pillTone = pillToneForLoader(inst.loaderType);

            return (
              <div
                key={inst.id}
                onClick={() => openInstance(inst.id)}
                onContextMenu={(e) => instanceCtx.openForInstance(e, inst)}
                className="obsidian-panel rounded-2xl hover:border-white/20 transition p-5 cursor-pointer flex flex-col justify-between min-h-[210px]"
              >
                <div className="relative z-10 space-y-4">
                  {/* Top icon tile + status pill */}
                  <div className="flex items-start justify-between gap-2">
                    <InstanceAvatar
                      iconPath={inst.iconPath}
                      iconDataUrl={inst.iconDataUrl}
                      size={44}
                    />
                    {statusBadge(inst.id) ?? (
                      <span className={`glow-pill ${pillTone} capitalize`}>
                        {inst.loaderType}
                      </span>
                    )}
                  </div>

                  {/* Title & meta */}
                  <div>
                    <h3 className="font-bold text-lg tracking-tight text-white truncate">
                      {inst.name}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-1 flex items-center gap-2">
                      <span className="font-mono text-zinc-200">
                        Minecraft {inst.mcVersion}
                      </span>
                      {inst.groupName && (
                        <>
                          <span>•</span>
                          <span>{inst.groupName}</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {/* Bottom row inside luminous glow */}
                <div className="relative z-10 flex items-center justify-between pt-5 mt-3">
                  <span className="inline-flex items-center gap-1.5 text-xs text-zinc-200/80 font-medium">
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
                      className="p-2 rounded-full bg-black/45 border border-white/15 text-zinc-200 hover:bg-black/70 transition cursor-pointer"
                      title={t.detail.console}
                    >
                      <Terminal className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        api.openPathInExplorer(inst.dirPath);
                      }}
                      className="p-2 rounded-full bg-black/45 border border-white/15 text-zinc-200 hover:bg-black/70 transition cursor-pointer"
                      title={t.instances.openFolder}
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                    {busy ? (
                      <button
                        onClick={(e) => handleKill(e, inst.id)}
                        className="glow-pill glow-pill-red !py-1.5 !px-3.5 cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        {t.instances.stop}
                      </button>
                    ) : (
                      <button
                        onClick={(e) => handleLaunch(e, inst.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold shadow-lg transition cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        {t.instances.play}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="obsidian-panel rounded-3xl divide-y divide-white/[0.06] overflow-hidden">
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
                onContextMenu={(e) => instanceCtx.openForInstance(e, inst)}
                className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.03] transition cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <InstanceAvatar
                    iconPath={inst.iconPath}
                    iconDataUrl={inst.iconDataUrl}
                    size={38}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {inst.name}
                    </div>
                    <div className="text-xs text-zinc-400 font-mono">
                      {inst.mcVersion} • {inst.loaderType}
                    </div>
                  </div>
                  {statusBadge(inst.id)}
                </div>

                <div className="flex items-center gap-2">
                  {busy ? (
                    <button
                      onClick={(e) => handleKill(e, inst.id)}
                      className="glow-pill glow-pill-red !py-1.5 !px-3.5 cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      {t.instances.stop}
                    </button>
                  ) : (
                    <button
                      onClick={(e) => handleLaunch(e, inst.id)}
                      className="btn-luminous px-4 py-1.5 text-xs"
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
      {instanceCtx.modals}
      <ImportInstanceModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
      />
    </div>
  );
}
