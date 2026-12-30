import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  Check,
  Download,
  ExternalLink,
  Loader2,
  Package,
  Search,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { CustomSelect } from "../components/ui/CustomSelect";
import { findInstalledResource } from "../lib/marketplaceMatch";
import type { ResourceKind } from "../lib/types";

const PROJECT_TABS = [
  { id: "mod", label: "Моды", kind: "mod" as ResourceKind },
  { id: "modpack", label: "Модпаки", kind: "mod" as ResourceKind },
  { id: "shader", label: "Шейдеры", kind: "shaderpack" as ResourceKind },
  { id: "resourcepack", label: "Ресурспаки", kind: "resourcepack" as ResourceKind },
  { id: "datapack", label: "Датапаки", kind: "datapack" as ResourceKind },
  { id: "world", label: "Карты", kind: "datapack" as ResourceKind },
];

export function MarketplacePage() {
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const openInstance = useAppStore((s) => s.openInstance);
  const openMarketplaceProject = useAppStore((s) => s.openMarketplaceProject);
  const marketplacePreset = useAppStore((s) => s.marketplacePreset);
  const clearMarketplacePreset = useAppStore((s) => s.clearMarketplacePreset);
  const targetInstanceId = useAppStore((s) => s.marketplaceTargetInstanceId);
  const setTargetInstanceId = useAppStore((s) => s.setMarketplaceTargetInstanceId);
  const queryClient = useQueryClient();

  const [source, setSource] = useState<"modrinth" | "curseforge">("modrinth");
  const [projectType, setProjectType] = useState<string>(
    marketplacePreset?.projectType ?? "mod"
  );
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [sort, setSort] = useState("relevance");
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (marketplacePreset) {
      setProjectType(marketplacePreset.projectType);
      setTargetInstanceId(marketplacePreset.instanceId);
      clearMarketplacePreset();
    }
  }, [marketplacePreset, clearMarketplacePreset, setTargetInstanceId]);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });

  const cfApiKey = settingsQuery.data?.curseforgeApiKey ?? "";

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const targetInstance =
    (instancesQuery.data ?? []).find((i) => i.id === targetInstanceId) ??
    instancesQuery.data?.[0] ??
    null;

  const activeKind: ResourceKind =
    PROJECT_TABS.find((t) => t.id === projectType)?.kind ?? "mod";

  const installedResourcesQuery = useQuery({
    queryKey: ["instance-resources", targetInstance?.id, activeKind],
    queryFn: () =>
      targetInstance
        ? api.listInstanceResources(targetInstance.id, activeKind)
        : [],
    enabled: Boolean(targetInstance && projectType !== "modpack"),
  });

  const handleDeleteInstalled = async (
    e: React.MouseEvent,
    projectId: string,
    title: string,
    filePath: string
  ) => {
    e.stopPropagation();
    if (!targetInstance) return;
    setDeletingId(projectId);
    try {
      await api.deleteInstanceResource(filePath);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", targetInstance.id],
      });
      pushToast({
        type: "info",
        title: `Удалено: ${title}`,
        description: `Инстанс «${targetInstance.name}»`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: `Ошибка удаления «${title}»`,
        description: formatError(err),
      });
    } finally {
      setDeletingId(null);
    }
  };

  const searchQuery = useQuery({
    queryKey: [
      "marketplace",
      source,
      projectType,
      submittedQuery,
      sort,
      targetInstance?.mcVersion,
      targetInstance?.loaderType,
    ],
    queryFn: () =>
      api.marketplaceSearch({
        source,
        query: submittedQuery,
        projectType:
          source === "modrinth" && projectType === "world"
            ? "datapack"
            : projectType,
        mcVersion:
          projectType === "modpack" ? null : targetInstance?.mcVersion ?? null,
        loader: projectType === "mod" ? targetInstance?.loaderType ?? null : null,
        sort,
        limit: 24,
        curseforgeApiKey: source === "curseforge" ? cfApiKey : null,
      }),
    enabled: source === "modrinth" || Boolean(cfApiKey.trim()),
  });

  const handleInstallModpack = async (
    e: React.MouseEvent,
    projectId: string,
    title: string,
    iconUrl: string | null
  ) => {
    e.stopPropagation();
    setInstallingId(projectId);
    const toastId = pushToast({
      type: "progress",
      title: `Начата установка модпака «${title}»`,
      description: "Скачивание сборки и файлов модов...",
    });
    try {
      const created = await api.marketplaceInstallModpack({
        source,
        projectId,
        iconUrl,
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
    } catch (err) {
      removeToast(toastId);
      pushToast({
        type: "error",
        title: `Ошибка установки «${title}»`,
        description: formatError(err),
      });
    } finally {
      setInstallingId(null);
    }
  };

  const handleInstallResource = async (
    e: React.MouseEvent,
    projectId: string,
    title: string
  ) => {
    e.stopPropagation();
    if (!targetInstance) {
      pushToast({
        type: "warning",
        title: "Нет целевого инстанса",
        description: "Сначала создайте инстанс в разделе «Инстансы».",
      });
      return;
    }
    if (source !== "modrinth") {
      openMarketplaceProject({ source, projectId, projectType });
      return;
    }
    const kind = PROJECT_TABS.find((t) => t.id === projectType)?.kind ?? "mod";
    setInstallingId(projectId);
    const toastId = pushToast({
      type: "progress",
      title: `Установка «${title}»...`,
      description: `Инстанс: ${targetInstance.name}`,
    });
    try {
      const files = await api.marketplaceInstallProject(
        targetInstance.id,
        projectId,
        null,
        kind
      );
      removeToast(toastId);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", targetInstance.id],
      });
      pushToast({
        type: "success",
        title: `«${title}» установлен`,
        description: `Добавлено файлов (с зависимостями): ${files.length}`,
        action: {
          label: "Открыть инстанс",
          onClick: () => openInstance(targetInstance.id, "mods"),
        },
      });
    } catch (err) {
      removeToast(toastId);
      pushToast({
        type: "error",
        title: `Не удалось установить «${title}»`,
        description: formatError(err),
      });
    } finally {
      setInstallingId(null);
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Маркетплейс
          </h1>
          <p className="text-sm text-zinc-400">
            Моды, модпаки в 1 клик, шейдеры, ресурспаки, датапаки и карты (Modrinth + CurseForge)
          </p>
        </div>

        {/* Target instance CustomSelect */}
        {projectType !== "modpack" && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-400">Инстанс:</span>
            <CustomSelect
              value={targetInstance?.id ?? ""}
              onChange={setTargetInstanceId}
              options={instanceOptions}
              placeholder="Нет инстансов"
              searchable
              className="min-w-[220px]"
            />
          </div>
        )}
      </div>

      {/* Category & Source tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {PROJECT_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setProjectType(tab.id)}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold border transition cursor-pointer ${
                projectType === tab.id
                  ? "glow-pill-emerald"
                  : "border-white/[0.08] bg-[#0b0c10] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#0b0c10] p-1">
          {(["modrinth", "curseforge"] as const).map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => setSource(src)}
              className={`px-3.5 py-1 rounded-full text-xs font-semibold capitalize transition cursor-pointer ${
                source === src
                  ? "text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
              style={source === src ? { backgroundColor: "var(--accent-500)" } : undefined}
            >
              {src}
            </button>
          ))}
        </div>
      </div>

      {/* Search & Sort */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSubmittedQuery(query);
        }}
        className="flex flex-wrap items-center gap-2.5"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск (Sodium, Iris, Create, Fabulously Optimized, BSL...)"
            className="w-full pl-10 pr-4 py-2.5 text-sm rounded-full bg-[#0b0c10] border border-white/[0.09] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />
        </div>
        <CustomSelect
          value={sort}
          onChange={setSort}
          options={[
            { value: "relevance", label: "По релевантности" },
            { value: "downloads", label: "По скачиваниям" },
            { value: "updated", label: "По обновлению" },
            { value: "newest", label: "Сначала новые" },
          ]}
          className="min-w-[175px]"
        />
        <button type="submit" className="btn-luminous px-5 py-2.5 text-xs">
          Найти
        </button>
      </form>

      {source === "curseforge" && !cfApiKey.trim() && (
        <div className="obsidian-panel rounded-2xl p-4 border-amber-500/30 text-xs text-amber-200">
          Для поиска по CurseForge укажите API-ключ в разделе <b>Настройки → Сеть и маркетплейс</b>.
        </div>
      )}

      {/* Results grid */}
      {searchQuery.isLoading ? (
        <div className="py-16 flex justify-center text-zinc-400">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : searchQuery.isError ? (
        <div className="obsidian-panel rounded-2xl border-red-500/30 p-4 text-xs text-red-300">
          {formatError(searchQuery.error)}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(searchQuery.data?.hits ?? []).map((proj) => (
            <div
              key={`${proj.source}-${proj.id}`}
              onClick={() =>
                openMarketplaceProject({
                  source: proj.source === "curseforge" ? "curseforge" : "modrinth",
                  projectId: proj.id,
                  projectType: proj.projectType || projectType,
                })
              }
              className="obsidian-panel rounded-2xl hover:border-white/20 transition p-4 flex gap-3.5 cursor-pointer"
            >
              {proj.iconUrl ? (
                <img
                  src={proj.iconUrl}
                  alt={proj.title}
                  className="relative z-10 w-13 h-13 rounded-2xl object-cover bg-zinc-900 border border-white/10 shrink-0"
                />
              ) : (
                <div className="relative z-10 glow-icon-tile !w-13 !h-13 !rounded-2xl text-zinc-400 shrink-0">
                  <Package className="w-5 h-5" />
                </div>
              )}

              <div className="relative z-10 min-w-0 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-white truncate">
                      {proj.title}
                    </h3>
                    <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                      {proj.downloads >= 1_000_000
                        ? `${(proj.downloads / 1_000_000).toFixed(1)}M ↓`
                        : `${(proj.downloads / 1000).toFixed(1)}k ↓`}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300/80 line-clamp-2 mt-0.5 leading-relaxed">
                    {proj.description}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-zinc-400 truncate">
                    by {proj.author}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        api.openExternalUrl(proj.websiteUrl);
                      }}
                      className="p-1.5 rounded-full bg-black/45 border border-white/15 text-zinc-300 hover:text-white cursor-pointer"
                      title="Открыть в браузере"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>

                    {projectType === "modpack" ? (
                      <button
                        type="button"
                        disabled={installingId === proj.id}
                        onClick={(e) =>
                          handleInstallModpack(e, proj.id, proj.title, proj.iconUrl)
                        }
                        className="group inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-xs font-bold shadow transition cursor-pointer"
                      >
                        {installingId === proj.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5 icon-bounce-hover" />
                        )}
                        Установить
                      </button>
                    ) : (() => {
                      const installedMatch = findInstalledResource(
                        installedResourcesQuery.data ?? [],
                        { slug: proj.slug, title: proj.title }
                      );
                      if (installedMatch) {
                        return (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-700/50 border border-white/10 text-zinc-400 text-xs font-semibold cursor-not-allowed"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Установлено
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === proj.id}
                              onClick={(e) =>
                                handleDeleteInstalled(
                                  e,
                                  proj.id,
                                  proj.title,
                                  installedMatch.path
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-red-500/15 border border-red-500/35 text-red-400 hover:bg-red-500/25 text-xs font-semibold transition cursor-pointer"
                              title="Удалить из инстанса"
                            >
                              {deletingId === proj.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              Удалить
                            </button>
                          </div>
                        );
                      }
                      return (
                        <button
                          type="button"
                          disabled={installingId === proj.id}
                          onClick={(e) => handleInstallResource(e, proj.id, proj.title)}
                          className="group inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-xs font-bold shadow transition cursor-pointer"
                        >
                          {installingId === proj.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 icon-bounce-hover" />
                          )}
                          Установить
                        </button>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
