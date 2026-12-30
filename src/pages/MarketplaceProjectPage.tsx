import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  X,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { CustomSelect } from "../components/ui/CustomSelect";
import type { ResourceKind } from "../lib/types";

/** Lightweight safe Markdown -> JSX renderer for Modrinth project descriptions */
function SimpleMarkdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-2 text-xs text-zinc-300 leading-relaxed break-words">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith("### "))
          return (
            <h4 key={i} className="text-sm font-bold text-white pt-2">
              {trimmed.slice(4)}
            </h4>
          );
        if (trimmed.startsWith("## "))
          return (
            <h3 key={i} className="text-base font-bold text-white pt-3">
              {trimmed.slice(3)}
            </h3>
          );
        if (trimmed.startsWith("# "))
          return (
            <h2 key={i} className="text-lg font-bold text-white pt-3">
              {trimmed.slice(2)}
            </h2>
          );
        const imgMatch = trimmed.match(/^!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/);
        if (imgMatch) {
          return (
            <img
              key={i}
              src={imgMatch[2]}
              alt={imgMatch[1]}
              className="max-w-full rounded-2xl border border-white/10 my-2"
            />
          );
        }
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <div key={i} className="flex gap-2 pl-2">
              <span className="text-emerald-400">•</span>
              <span>{trimmed.slice(2).replace(/\*\*/g, "")}</span>
            </div>
          );
        }
        return <p key={i}>{trimmed.replace(/\*\*/g, "")}</p>;
      })}
    </div>
  );
}

export function MarketplaceProjectPage() {
  const selected = useAppStore((s) => s.selectedProject);
  const setPage = useAppStore((s) => s.setPage);
  const openInstance = useAppStore((s) => s.openInstance);
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"description" | "gallery" | "versions">("description");
  const [targetInstanceId, setTargetInstanceId] = useState<string>("");
  const [modpackName, setModpackName] = useState<string>("");
  const [installingVersionId, setInstallingVersionId] = useState<string | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const targetInstance =
    (instancesQuery.data ?? []).find((i) => i.id === targetInstanceId) ??
    instancesQuery.data?.[0] ??
    null;

  const detailsQuery = useQuery({
    queryKey: ["mp-details", selected?.source, selected?.projectId],
    queryFn: () =>
      api.marketplaceGetProjectDetails(
        selected!.source,
        selected!.projectId,
        settingsQuery.data?.curseforgeApiKey ?? null
      ),
    enabled: Boolean(selected),
  });

  const versionsQuery = useQuery({
    queryKey: ["mp-versions", selected?.projectId],
    queryFn: () => api.marketplaceGetVersions(selected!.projectId, null, null),
    enabled: Boolean(selected && selected.source === "modrinth"),
  });

  const details = detailsQuery.data;
  const isModpack =
    (details?.projectType ?? selected?.projectType) === "modpack";

  const resourceKind: ResourceKind = useMemo(() => {
    const pt = details?.projectType ?? selected?.projectType ?? "mod";
    if (pt === "shader") return "shaderpack";
    if (pt === "resourcepack") return "resourcepack";
    if (pt === "datapack") return "datapack";
    return "mod";
  }, [details?.projectType, selected?.projectType]);

  if (!selected) {
    return (
      <button
        onClick={() => setPage("marketplace")}
        className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Назад в маркетплейс
      </button>
    );
  }

  const handleInstall = async (versionId: string | null) => {
    if (!details) return;
    setInstallingVersionId(versionId ?? "latest");
    const toastId = pushToast({
      type: "progress",
      title: `Установка «${details.title}»...`,
      description: isModpack
        ? "Создание нового инстанса и скачивание сборки"
        : `Инстанс: ${targetInstance?.name ?? "—"}`,
    });

    try {
      if (isModpack) {
        const created = await api.marketplaceInstallModpack({
          source: details.source,
          projectId: details.id,
          versionId,
          nameOverride: modpackName.trim() || null,
          iconUrl: details.iconUrl,
        });
        removeToast(toastId);
        await queryClient.invalidateQueries({ queryKey: ["instances"] });
        pushToast({
          type: "success",
          title: `Модпак «${created.name}» установлен`,
          description: `Minecraft ${created.mcVersion} (${created.loaderType})`,
          action: {
            label: "Открыть инстанс",
            onClick: () => openInstance(created.id),
          },
        });
      } else {
        if (!targetInstance) {
          removeToast(toastId);
          pushToast({
            type: "warning",
            title: "Выберите целевой инстанс",
            description: "Создайте инстанс в разделе «Инстансы».",
          });
          return;
        }
        const files = await api.marketplaceInstallProject(
          targetInstance.id,
          details.id,
          versionId,
          resourceKind
        );
        removeToast(toastId);
        await queryClient.invalidateQueries({
          queryKey: ["instance-resources", targetInstance.id],
        });
        pushToast({
          type: "success",
          title: `«${details.title}» установлен`,
          description: `Файлов установлено: ${files.length}`,
          action: {
            label: "Открыть инстанс",
            onClick: () => openInstance(targetInstance.id, "mods"),
          },
        });
      }
    } catch (err) {
      removeToast(toastId);
      pushToast({
        type: "error",
        title: "Ошибка установки",
        description: formatError(err),
      });
    } finally {
      setInstallingVersionId(null);
    }
  };

  const instanceOptions = (instancesQuery.data ?? []).map((inst) => ({
    value: inst.id,
    label: inst.name,
    sublabel: `${inst.mcVersion} • ${inst.loaderType}`,
    icon: inst.iconDataUrl ? (
      <img src={inst.iconDataUrl} alt="" className="w-4 h-4 rounded object-cover" />
    ) : (
      <Boxes className="w-3.5 h-3.5 text-emerald-400" />
    ),
  }));

  return (
    <div className="space-y-6">
      {/* Top navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setPage("marketplace")}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/[0.04] border border-white/10 text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Назад в маркетплейс
        </button>

        {details && (
          <div className="flex items-center gap-2">
            <span className="glow-pill glow-pill-emerald capitalize">
              {details.source}
            </span>
            <button
              type="button"
              onClick={() => api.openExternalUrl(details.websiteUrl)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-xs text-zinc-300 hover:text-white cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Открыть оригинал
            </button>
          </div>
        )}
      </div>

      {detailsQuery.isLoading ? (
        <div className="py-24 flex justify-center text-zinc-400">
          <Loader2 className="w-7 h-7 animate-spin" />
        </div>
      ) : detailsQuery.isError || !details ? (
        <div className="obsidian-panel rounded-2xl p-6 text-xs text-red-300">
          {formatError(detailsQuery.error)}
        </div>
      ) : (
        <>
          {/* Hero Card */}
          <div className="glow-card glow-card-emerald p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="relative z-10 flex items-start gap-4 min-w-0">
              {details.iconUrl ? (
                <img
                  src={details.iconUrl}
                  alt={details.title}
                  className="w-18 h-18 rounded-2xl object-cover bg-zinc-900 border border-white/15 shrink-0"
                />
              ) : (
                <div className="glow-icon-tile !w-18 !h-18 !rounded-2xl text-emerald-300 shrink-0">
                  <Package className="w-8 h-8" />
                </div>
              )}

              <div className="min-w-0 space-y-1.5">
                <h1 className="text-2xl font-bold text-white tracking-tight">
                  {details.title}
                </h1>
                <p className="text-xs text-zinc-300 max-w-2xl leading-relaxed">
                  {details.description}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="glow-pill glow-pill-zinc font-mono">
                    {details.downloads.toLocaleString()} скачиваний
                  </span>
                  {details.license && (
                    <span className="glow-pill glow-pill-blue">
                      {details.license}
                    </span>
                  )}
                  {details.loaders.slice(0, 4).map((l) => (
                    <span key={l} className="glow-pill glow-pill-violet capitalize">
                      {l}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Install action box */}
            <div className="relative z-10 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
              {isModpack ? (
                <input
                  value={modpackName}
                  onChange={(e) => setModpackName(e.target.value)}
                  placeholder="Имя инстанса (необяз.)"
                  className="px-3.5 py-2 text-xs rounded-full bg-black/50 border border-white/15 text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400"
                />
              ) : (
                <CustomSelect
                  value={targetInstance?.id ?? ""}
                  onChange={setTargetInstanceId}
                  options={instanceOptions}
                  placeholder="Выберите инстанс"
                  searchable
                  className="min-w-[200px]"
                />
              )}

              <button
                type="button"
                disabled={installingVersionId !== null}
                onClick={() => handleInstall(null)}
                className="btn-luminous px-5 py-2.5 text-xs"
              >
                {installingVersionId === "latest" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                {isModpack ? "Установить модпак" : "Установить"}
              </button>
            </div>
          </div>

          {/* Project sub-tabs */}
          <div className="flex items-center gap-2 border-b border-white/[0.08]">
            {(
              [
                { id: "description", label: "Описание", icon: Package },
                {
                  id: "gallery",
                  label: `Галерея (${details.gallery.length})`,
                  icon: ImageIcon,
                },
                {
                  id: "versions",
                  label: `Версии (${versionsQuery.data?.length ?? 0})`,
                  icon: Layers,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
                    tab === item.id
                      ? ""
                      : "border-transparent text-zinc-400 hover:text-white"
                  }`}
                  style={
                    tab === item.id
                      ? { borderColor: "var(--accent-400)", color: "var(--accent-400)" }
                      : undefined
                  }
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Tab content */}
          {tab === "description" && (
            <div className="obsidian-panel rounded-3xl p-6">
              {details.bodyFormat === "html" ? (
                <div className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">
                  {details.body.replace(/<[^>]+>/g, "")}
                </div>
              ) : (
                <SimpleMarkdown text={details.body || details.description} />
              )}
            </div>
          )}

          {tab === "gallery" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {details.gallery.length === 0 ? (
                <div className="col-span-full obsidian-panel rounded-2xl py-12 text-center text-xs text-zinc-500">
                  У этого проекта нет скриншотов в галерее.
                </div>
              ) : (
                details.gallery.map((img, idx) => (
                  <button
                    key={img.url}
                    type="button"
                    onClick={() => setLightboxIdx(idx)}
                    className="group obsidian-panel rounded-2xl overflow-hidden text-left hover:border-emerald-500/40 transition cursor-pointer"
                  >
                    <img
                      src={img.url}
                      alt={img.title ?? ""}
                      className="w-full h-44 object-cover group-hover:scale-[1.03] transition"
                    />
                    {img.title && (
                      <div className="px-3.5 py-2 text-xs font-medium text-zinc-200 truncate">
                        {img.title}
                      </div>
                    )}
                  </button>
                ))
              )}
            </div>
          )}

          {tab === "versions" && (
            <div className="obsidian-panel rounded-3xl divide-y divide-white/[0.06] overflow-hidden">
              {(versionsQuery.data ?? []).slice(0, 50).map((ver) => (
                <div
                  key={ver.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-white/[0.02]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-white">
                        {ver.name}
                      </span>
                      <span
                        className={`glow-pill !text-[10px] ${
                          ver.versionType === "release"
                            ? "glow-pill-emerald"
                            : ver.versionType === "beta"
                              ? "glow-pill-amber"
                              : "glow-pill-red"
                        }`}
                      >
                        {ver.versionType}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">
                        {ver.gameVersions.slice(0, 4).join(", ")}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 font-mono">
                      {ver.loaders.join(", ")} • {ver.fileName}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={installingVersionId !== null}
                    onClick={() => handleInstall(ver.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-xs font-bold cursor-pointer"
                  >
                    {installingVersionId === ver.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Установить
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Gallery Lightbox */}
      {details && lightboxIdx !== null && details.gallery[lightboxIdx] && (
        <div
          onClick={() => setLightboxIdx(null)}
          className="fixed inset-0 z-[95] bg-black/90 backdrop-blur-md flex items-center justify-center p-6"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxIdx(
                (lightboxIdx - 1 + details.gallery.length) % details.gallery.length
              );
            }}
            className="p-3 rounded-full bg-white/10 hover:bg-white/20 text-white mr-4 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[85vh] flex flex-col items-center gap-3"
          >
            <img
              src={details.gallery[lightboxIdx].url}
              alt=""
              className="max-h-[75vh] rounded-2xl border border-white/15 shadow-2xl"
            />
            {details.gallery[lightboxIdx].title && (
              <div className="text-sm font-medium text-zinc-200">
                {details.gallery[lightboxIdx].title}
              </div>
            )}
            <button
              type="button"
              onClick={() => setLightboxIdx(null)}
              className="absolute -top-3 -right-3 p-2 rounded-full bg-zinc-900 border border-white/15 text-white hover:bg-red-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxIdx((lightboxIdx + 1) % details.gallery.length);
            }}
            className="p-3 rounded-full bg-white/10 hover:bg-white/20 text-white ml-4 cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}
