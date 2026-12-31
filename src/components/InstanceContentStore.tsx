import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Download,
  Loader2,
  Package,
  Search,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore, type DetailTabId } from "../stores/appStore";
import { CustomSelect } from "./ui/CustomSelect";
import { Pagination } from "./Pagination";
import { findInstalledResource } from "../lib/marketplaceMatch";
import {
  getCategoriesForType,
  groupCategories,
  SORT_OPTIONS,
} from "../lib/modrinthCategories";
import type { InstalledResource, Instance, ResourceKind } from "../lib/types";

const PAGE_SIZE = 24;

interface InstanceContentStoreProps {
  instance: Instance;
  kind: ResourceKind;
  installed: InstalledResource[];
  onBackToInstalled: () => void;
  /** Required for datapacks: they are installed into a concrete world. */
  worldFolder?: string;
}

function kindToProjectType(kind: ResourceKind): string {
  if (kind === "plugin") return "plugin";
  if (kind === "resourcepack") return "resourcepack";
  if (kind === "shaderpack") return "shader";
  if (kind === "datapack") return "datapack";
  return "mod";
}

function kindToTab(kind: ResourceKind): DetailTabId {
  if (kind === "datapack") return "datapacks";
  if (kind === "resourcepack") return "resourcepacks";
  if (kind === "shaderpack") return "shaderpacks";
  return "mods";
}

function kindLabel(kind: ResourceKind): string {
  if (kind === "plugin") return "плагинов";
  if (kind === "datapack") return "датапаков";
  if (kind === "resourcepack") return "ресурспаков";
  if (kind === "shaderpack") return "шейдеров";
  return "модов";
}

export function InstanceContentStore({
  instance,
  kind,
  installed,
  onBackToInstalled,
  worldFolder,
}: InstanceContentStoreProps) {
  const openMarketplaceProject = useAppStore((s) => s.openMarketplaceProject);
  const setMarketplaceTargetInstanceId = useAppStore(
    (s) => s.setMarketplaceTargetInstanceId
  );
  const setMarketplaceTargetWorld = useAppStore(
    (s) => s.setMarketplaceTargetWorld
  );
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const queryClient = useQueryClient();

  const [source, setSource] = useState<"modrinth" | "curseforge">("modrinth");
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [sort, setSort] = useState("relevance");

  // Live debounced search as the user types (no Enter required)
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === submittedQuery) return;
    const timer = window.setTimeout(() => {
      setSubmittedQuery(trimmed);
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [query, submittedQuery]);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const topRef = useRef<HTMLDivElement>(null);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });
  const cfApiKey = settingsQuery.data?.curseforgeApiKey ?? "";
  const projectType = kindToProjectType(kind);
  const categoryGroups = groupCategories(getCategoriesForType(projectType));

  // Switching between Mods / Resourcepacks / Shaders starts a fresh store view
  useEffect(() => {
    setSelectedCategories([]);
    setPage(1);
  }, [kind]);

  const goToPage = (p: number) => {
    setPage(p);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const toggleCategory = (id: string) => {
    setSelectedCategories((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
    setPage(1);
  };

  const searchQuery = useQuery({
    queryKey: [
      "instance-store",
      source,
      projectType,
      submittedQuery,
      sort,
      instance.mcVersion,
      instance.loaderType,
      selectedCategories.join(","),
      page,
    ],
    queryFn: () =>
      api.marketplaceSearch({
        source,
        query: submittedQuery,
        projectType,
        mcVersion: instance.mcVersion,
        loader:
          (kind === "mod" || kind === "plugin") &&
          instance.loaderType !== "vanilla" &&
          instance.loaderType !== "vanilla-server"
            ? instance.loaderType
            : null,
        categories: selectedCategories.length > 0 ? selectedCategories : null,
        sort,
        offset: (page - 1) * PAGE_SIZE,
        limit: PAGE_SIZE,
        curseforgeApiKey: source === "curseforge" ? cfApiKey : null,
      }),
    placeholderData: keepPreviousData,
    enabled: source === "modrinth" || Boolean(cfApiKey.trim()),
  });

  const totalHits = searchQuery.data?.totalHits ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalHits / PAGE_SIZE));

  const handleInstall = async (
    e: React.MouseEvent,
    projectId: string,
    title: string
  ) => {
    e.stopPropagation();
    if (kind === "datapack" && !worldFolder) {
      pushToast({
        type: "warning",
        title: "Выберите мир",
        description: "Датапаки ставятся в папку конкретного мира.",
      });
      return;
    }
    setInstallingId(projectId);
    const toastId = pushToast({
      type: "progress",
      title: `Установка «${title}»...`,
      description:
        kind === "datapack" && worldFolder
          ? `Мир «${worldFolder}» • инстанс «${instance.name}»`
          : `Инстанс «${instance.name}» (${instance.mcVersion})`,
    });
    try {
      const files = await api.marketplaceInstallProject(
        instance.id,
        projectId,
        null,
        kind,
        kind === "datapack" ? worldFolder ?? null : null
      );
      removeToast(toastId);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", instance.id],
      });
      if (kind === "datapack") {
        await queryClient.invalidateQueries({
          queryKey: ["instance-worlds", instance.id],
        });
      }
      pushToast({
        type: "success",
        title: `Установлено: ${title}`,
        description: `Файлов: ${files.length}`,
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

  const handleDelete = async (
    e: React.MouseEvent,
    projectId: string,
    title: string,
    filePath: string
  ) => {
    e.stopPropagation();
    setDeletingId(projectId);
    try {
      await api.deleteInstanceResource(filePath);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", instance.id],
      });
      pushToast({
        type: "info",
        title: `Удалено: ${title}`,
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

  return (
    <div ref={topRef} className="space-y-4 scroll-mt-4">
      {/* Store Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToInstalled}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-zinc-200 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            К установленным
          </button>
          <span className="text-xs text-zinc-400">
            Магазин {kindLabel(kind)} для{" "}
            <strong className="text-zinc-200 font-mono">
              {instance.mcVersion}
            </strong>
            {kind === "mod" && instance.loaderType !== "vanilla" && (
              <span className="capitalize"> • {instance.loaderType}</span>
            )}
            {kind === "datapack" && worldFolder && (
              <> • мир «{worldFolder}»</>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#0b0c10] p-1">
          {(["modrinth", "curseforge"] as const).map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => {
                setSource(src);
                setSelectedCategories([]);
                setPage(1);
              }}
              className={`px-3 py-1 rounded-full text-xs font-semibold capitalize transition cursor-pointer ${
                source === src
                  ? "text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
              style={
                source === src
                  ? { backgroundColor: "var(--accent-500)" }
                  : undefined
              }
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
          setSubmittedQuery(query.trim());
          setPage(1);
        }}
        className="flex flex-wrap items-center gap-2.5"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Поиск ${kindLabel(kind)}...`}
            className="w-full pl-10 pr-4 py-2 text-sm rounded-full bg-black/40 border border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
        </div>
        <CustomSelect
          value={sort}
          onChange={(value) => {
            setSort(value);
            setPage(1);
          }}
          options={SORT_OPTIONS}
          className="w-56"
        />
        <button type="submit" className="btn-luminous px-5 py-2 text-xs">
          Найти
        </button>
      </form>

      {/* Modrinth-style category chips for this content type */}
      {source === "modrinth" && (
        <div className="space-y-2">
          {categoryGroups.map(([group, chips]) => (
            <div key={group} className="flex items-start gap-3">
              <span className="w-32 shrink-0 pt-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                {group}
              </span>
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {chips.map((c) => {
                  const active = selectedCategories.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleCategory(c.id)}
                      className={`px-3 py-1 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                        active
                          ? "accent-active"
                          : "border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09]"
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {selectedCategories.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategories([]);
                setPage(1);
              }}
              className="ml-[8.75rem] px-3 py-1 rounded-full text-[11px] font-semibold text-zinc-400 hover:text-white cursor-pointer"
            >
              Сбросить категории
            </button>
          )}
        </div>
      )}

      {/* Results */}
      {source === "curseforge" && !cfApiKey.trim() ? (
        <div className="obsidian-panel rounded-2xl p-5 text-xs text-amber-300">
          Для поиска по CurseForge укажите API-ключ в Настройках → Сеть и маркетплейс.
        </div>
      ) : searchQuery.isLoading ? (
        <div className="py-16 flex justify-center text-zinc-500">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : searchQuery.isError ? (
        <div className="obsidian-panel rounded-2xl border-red-500/30 p-4 text-xs text-red-300">
          {formatError(searchQuery.error)}
        </div>
      ) : (searchQuery.data?.hits.length ?? 0) === 0 ? (
        <div className="obsidian-panel rounded-2xl py-12 text-center space-y-3">
          <div className="text-xs text-zinc-400">
            Ничего не нашлось. Попробуйте изменить запрос или снять фильтры.
          </div>
          {selectedCategories.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategories([]);
                setPage(1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Сбросить категории
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
            <span>
              Найдено:{" "}
              <strong className="font-mono text-zinc-200">
                {totalHits.toLocaleString()}
              </strong>
            </span>
            <span className="font-mono">
              Страница {page} / {totalPages.toLocaleString()}
            </span>
          </div>
          <div
            className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 transition-opacity ${
              searchQuery.isPlaceholderData ? "opacity-50" : ""
            }`}
          >
            {(searchQuery.data?.hits ?? []).map((proj) => {
              const installedMatch = findInstalledResource(installed, {
                slug: proj.slug,
                title: proj.title,
              });
              return (
                <div
                  key={`${proj.source}-${proj.id}`}
                  onClick={() => {
                    setMarketplaceTargetInstanceId(instance.id);
                    if (kind === "datapack") {
                      setMarketplaceTargetWorld(worldFolder ?? "");
                    }
                    openMarketplaceProject({
                      source:
                        proj.source === "curseforge" ? "curseforge" : "modrinth",
                      projectId: proj.id,
                      projectType: proj.projectType || projectType,
                      returnToInstanceId: instance.id,
                      returnToTab: kindToTab(kind),
                    });
                  }}
                  className="obsidian-panel rounded-2xl hover:border-white/20 transition p-4 flex gap-3.5 cursor-pointer"
                >
                  {proj.iconUrl ? (
                    <img
                      src={proj.iconUrl}
                      alt={proj.title}
                      className="w-12 h-12 rounded-xl object-cover bg-zinc-900 border border-white/10 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-400 shrink-0">
                      <Package className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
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
                      <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5 leading-relaxed">
                        {proj.description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-zinc-500 truncate">
                        by {proj.author}
                      </span>

                      {installedMatch ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-700/50 border border-white/10 text-zinc-400 text-[11px] font-semibold cursor-not-allowed"
                          >
                            <Check className="w-3 h-3" />
                            Установлено
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === proj.id}
                            onClick={(e) =>
                              handleDelete(
                                e,
                                proj.id,
                                proj.title,
                                installedMatch.path
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-500/15 border border-red-500/35 text-red-400 hover:bg-red-500/25 text-[11px] font-semibold transition cursor-pointer"
                          >
                            {deletingId === proj.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            Удалить
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={installingId === proj.id}
                          onClick={(e) => handleInstall(e, proj.id, proj.title)}
                          className="btn-luminous group inline-flex items-center gap-1.5 px-3.5 py-1.5 disabled:opacity-50 text-xs font-bold"
                        >
                          {installingId === proj.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 icon-bounce-hover" />
                          )}
                          Установить
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <Pagination page={page} totalPages={totalPages} onChange={goToPage} />
        </>
      )}
    </div>
  );
}
