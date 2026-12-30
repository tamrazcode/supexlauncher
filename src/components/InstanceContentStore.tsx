import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { findInstalledResource } from "../lib/marketplaceMatch";
import type { InstalledResource, Instance, ResourceKind } from "../lib/types";

interface InstanceContentStoreProps {
  instance: Instance;
  kind: ResourceKind;
  installed: InstalledResource[];
  onBackToInstalled: () => void;
}

function kindToProjectType(kind: ResourceKind): string {
  if (kind === "resourcepack") return "resourcepack";
  if (kind === "shaderpack") return "shader";
  if (kind === "datapack") return "datapack";
  return "mod";
}

function kindToTab(kind: ResourceKind): DetailTabId {
  if (kind === "resourcepack") return "resourcepacks";
  if (kind === "shaderpack") return "shaderpacks";
  return "mods";
}

function kindLabel(kind: ResourceKind): string {
  if (kind === "resourcepack") return "ресурспаков";
  if (kind === "shaderpack") return "шейдеров";
  return "модов";
}

export function InstanceContentStore({
  instance,
  kind,
  installed,
  onBackToInstalled,
}: InstanceContentStoreProps) {
  const openMarketplaceProject = useAppStore((s) => s.openMarketplaceProject);
  const setMarketplaceTargetInstanceId = useAppStore(
    (s) => s.setMarketplaceTargetInstanceId
  );
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const queryClient = useQueryClient();

  const [source, setSource] = useState<"modrinth" | "curseforge">("modrinth");
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [sort, setSort] = useState("relevance");
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });
  const cfApiKey = settingsQuery.data?.curseforgeApiKey ?? "";
  const projectType = kindToProjectType(kind);

  const searchQuery = useQuery({
    queryKey: [
      "instance-store",
      source,
      projectType,
      submittedQuery,
      sort,
      instance.mcVersion,
      instance.loaderType,
    ],
    queryFn: () =>
      api.marketplaceSearch({
        source,
        query: submittedQuery,
        projectType,
        mcVersion: instance.mcVersion,
        loader: kind === "mod" ? instance.loaderType : null,
        sort,
        limit: 24,
        curseforgeApiKey: source === "curseforge" ? cfApiKey : null,
      }),
    enabled: source === "modrinth" || Boolean(cfApiKey.trim()),
  });

  const handleInstall = async (
    e: React.MouseEvent,
    projectId: string,
    title: string
  ) => {
    e.stopPropagation();
    setInstallingId(projectId);
    const toastId = pushToast({
      type: "progress",
      title: `Установка «${title}»...`,
      description: `Инстанс «${instance.name}» (${instance.mcVersion})`,
    });
    try {
      const files = await api.marketplaceInstallProject(
        instance.id,
        projectId,
        null,
        kind
      );
      removeToast(toastId);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", instance.id],
      });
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
    <div className="space-y-4">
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
          </span>
        </div>

        <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#0b0c10] p-1">
          {(["modrinth", "curseforge"] as const).map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => setSource(src)}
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
          onChange={setSort}
          options={[
            { value: "relevance", label: "По релевантности" },
            { value: "downloads", label: "По загрузкам" },
            { value: "updated", label: "Недавно обновлённые" },
            { value: "newest", label: "Новые" },
          ]}
          className="w-52"
        />
        <button type="submit" className="btn-luminous px-5 py-2 text-xs">
          Найти
        </button>
      </form>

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
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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
                        className="group inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-xs font-bold transition cursor-pointer"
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
      )}
    </div>
  );
}
