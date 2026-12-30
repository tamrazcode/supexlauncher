import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  ExternalLink,
  Loader2,
  Package,
  Search,
  Sparkles,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import type { ResourceKind } from "../lib/types";

const PROJECT_TABS = [
  { id: "mod", label: "Моды", kind: "mod" as ResourceKind },
  { id: "modpack", label: "Модпаки", kind: "mod" as ResourceKind },
  { id: "resourcepack", label: "Ресурспаки", kind: "resourcepack" as ResourceKind },
  { id: "shader", label: "Шейдеры", kind: "shaderpack" as ResourceKind },
];

export function MarketplacePage() {
  const showToast = useAppStore((s) => s.showToast);
  const queryClient = useQueryClient();

  const [source, setSource] = useState<"modrinth" | "curseforge">("modrinth");
  const [projectType, setProjectType] = useState<string>("mod");
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [sort, setSort] = useState("relevance");
  const [targetInstanceId, setTargetInstanceId] = useState<string>("");
  const [cfApiKey, setCfApiKey] = useState<string>(
    () => localStorage.getItem("supex_cf_key") ?? ""
  );
  const [installingId, setInstallingId] = useState<string | null>(null);

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const targetInstance =
    (instancesQuery.data ?? []).find((i) => i.id === targetInstanceId) ??
    instancesQuery.data?.[0] ??
    null;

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
        projectType,
        mcVersion: projectType === "modpack" ? null : targetInstance?.mcVersion ?? null,
        loader: projectType === "mod" ? targetInstance?.loaderType ?? null : null,
        sort,
        limit: 24,
        curseforgeApiKey: source === "curseforge" ? cfApiKey : null,
      }),
    enabled: source === "modrinth" || Boolean(cfApiKey.trim()),
  });

  const handleInstall = async (projectId: string, title: string) => {
    if (!targetInstance) {
      showToast("error", "Сначала создайте инстанс, в который нужно установить контент");
      return;
    }
    if (source !== "modrinth") {
      showToast("info", "Откройте страницу проекта на CurseForge для скачивания");
      return;
    }
    const kind =
      PROJECT_TABS.find((t) => t.id === projectType)?.kind ?? "mod";
    setInstallingId(projectId);
    try {
      const files = await api.marketplaceInstallProject(
        targetInstance.id,
        projectId,
        null,
        kind
      );
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", targetInstance.id],
      });
      showToast(
        "success",
        `Установлено «${title}» (${files.length} файл(ов) с зависимостями)`
      );
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setInstallingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            Маркетплейс
          </h1>
          <p className="text-sm text-zinc-400">
            Поиск и установка модов, модпаков, ресурспаков и шейдеров (Modrinth + CurseForge) с автоустановкой зависимостей
          </p>
        </div>

        {/* Target instance selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-400">Инстанс:</span>
          <select
            value={targetInstance?.id ?? ""}
            onChange={(e) => setTargetInstanceId(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-100"
          >
            {(instancesQuery.data ?? []).length === 0 ? (
              <option value="">Нет инстансов</option>
            ) : (
              (instancesQuery.data ?? []).map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name} ({inst.mcVersion} / {inst.loaderType})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Source + Project Type tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {PROJECT_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setProjectType(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                projectType === tab.id
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          {(["modrinth", "curseforge"] as const).map((src) => (
            <button
              key={src}
              onClick={() => setSource(src)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize transition cursor-pointer ${
                source === src
                  ? "bg-emerald-500 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {src}
            </button>
          ))}
        </div>
      </div>

      {/* Search bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSubmittedQuery(query);
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск (Sodium, Iris, JEI, Create, BSL Shaders...)"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="px-3 py-2 text-xs rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-200"
        >
          <option value="relevance">По релевантности</option>
          <option value="downloads">По скачиваниям</option>
          <option value="updated">По обновлению</option>
          <option value="newest">Сначала новые</option>
        </select>
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold cursor-pointer"
        >
          Найти
        </button>
      </form>

      {source === "curseforge" && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 flex flex-wrap items-center gap-3">
          <span className="text-xs text-amber-200">CurseForge API Key:</span>
          <input
            type="password"
            value={cfApiKey}
            onChange={(e) => {
              setCfApiKey(e.target.value);
              localStorage.setItem("supex_cf_key", e.target.value);
            }}
            placeholder="$2a$10$..."
            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs font-mono rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100"
          />
        </div>
      )}

      {/* Results grid */}
      {searchQuery.isLoading ? (
        <div className="py-16 flex justify-center text-zinc-400">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : searchQuery.isError ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">
          {formatError(searchQuery.error)}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(searchQuery.data?.hits ?? []).map((proj) => (
            <div
              key={`${proj.source}-${proj.id}`}
              className={`glow-card ${
                proj.source === "curseforge"
                  ? "glow-card-amber"
                  : projectType === "shader"
                    ? "glow-card-violet"
                    : projectType === "resourcepack"
                      ? "glow-card-blue"
                      : "glow-card-emerald"
              } p-4 flex gap-3.5`}
            >
              {proj.iconUrl ? (
                <img
                  src={proj.iconUrl}
                  alt={proj.title}
                  className="w-12 h-12 rounded-xl object-cover bg-zinc-800 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-zinc-800 flex items-center justify-center text-zinc-500 shrink-0">
                  <Package className="w-5 h-5" />
                </div>
              )}

              <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-zinc-100 truncate">
                      {proj.title}
                    </h3>
                    <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                      {(proj.downloads / 1000).toFixed(1)}k ↓
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5">
                    {proj.description}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-zinc-500 truncate">
                    by {proj.author}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={proj.websiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-zinc-100"
                      title="Открыть на сайте"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    {projectType !== "modpack" && (
                      <button
                        disabled={installingId === proj.id}
                        onClick={() => handleInstall(proj.id, proj.title)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 text-xs font-semibold transition cursor-pointer"
                      >
                        {installingId === proj.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        Установить
                      </button>
                    )}
                    {projectType === "modpack" && (
                      <a
                        href={proj.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-semibold"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Скачать .mrpack
                      </a>
                    )}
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
