import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BookOpen,
  Boxes,
  Bug,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  MessageSquare,
  Monitor,
  Package,
  Scale,
  Server,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { CustomSelect } from "../components/ui/CustomSelect";
import { RichMarkdown } from "../components/RichMarkdown";
import { ScreenshotLightbox } from "../components/ScreenshotLightbox";
import { findAllInstalledResources } from "../lib/marketplaceMatch";
import type { ResourceKind } from "../lib/types";

function formatShortNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatDateRu(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const locale = useAppStore.getState().locale || undefined;
  return d.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatEnvLabel(client: string | null, server: string | null): {
  label: string;
  icon: "client" | "server" | "both";
}[] {
  const res: { label: string; icon: "client" | "server" | "both" }[] = [];
  const cSupported = client === "required" || client === "optional";
  const sSupported = server === "required" || server === "optional";
  if (cSupported && sSupported) {
    res.push({
      label:
        client === "required" && server === "required"
          ? "Клиент и сервер (обязательно)"
          : "Клиент и сервер",
      icon: "both",
    });
  } else {
    if (cSupported) {
      res.push({
        label: client === "required" ? "Клиент" : "Клиент (опционально)",
        icon: "client",
      });
    }
    if (sSupported) {
      res.push({
        label: server === "required" ? "Сервер" : "Сервер (опционально)",
        icon: "server",
      });
    }
  }
  return res;
}

export function MarketplaceProjectPage() {
  const selected = useAppStore((s) => s.selectedProject);
  const projectHistory = useAppStore((s) => s.projectHistory);
  const openMarketplaceProject = useAppStore((s) => s.openMarketplaceProject);
  const goBackMarketplaceProject = useAppStore((s) => s.goBackMarketplaceProject);
  const setPage = useAppStore((s) => s.setPage);
  const openInstance = useAppStore((s) => s.openInstance);
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const targetInstanceId = useAppStore((s) => s.marketplaceTargetInstanceId);
  const setTargetInstanceId = useAppStore((s) => s.setMarketplaceTargetInstanceId);
  const targetWorld = useAppStore((s) => s.marketplaceTargetWorld);
  const setTargetWorld = useAppStore((s) => s.setMarketplaceTargetWorld);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"description" | "gallery" | "versions">("description");
  const [modpackName, setModpackName] = useState<string>("");
  const [installingVersionId, setInstallingVersionId] = useState<string | null>(null);
  const [deletingInstalled, setDeletingInstalled] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [showAllVersions, setShowAllVersions] = useState(false);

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
    queryKey: [
      "mp-details",
      selected?.source,
      selected?.projectId,
      selected?.source === "curseforge"
        ? Boolean(settingsQuery.data?.curseforgeApiKey)
        : true,
    ],
    queryFn: () =>
      api.marketplaceGetProjectDetails(
        selected!.source,
        selected!.projectId,
        settingsQuery.data?.curseforgeApiKey ?? null
      ),
    enabled: Boolean(
      selected &&
        (selected.source !== "curseforge" || settingsQuery.isSuccess)
    ),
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
    if (pt === "plugin") return "plugin";
    return "mod";
  }, [details?.projectType, selected?.projectType]);
  const isDatapack = !isModpack && resourceKind === "datapack";

  const worldsQuery = useQuery({
    queryKey: ["instance-worlds", targetInstance?.id],
    queryFn: () =>
      targetInstance ? api.listInstanceWorlds(targetInstance.id) : [],
    enabled: Boolean(targetInstance && isDatapack),
  });
  const worldOptions = worldsQuery.data ?? [];
  const activeWorld = worldOptions.some((w) => w.folderName === targetWorld)
    ? targetWorld
    : worldOptions[0]?.folderName ?? "";

  const installedResourcesQuery = useQuery({
    queryKey: [
      "instance-resources",
      targetInstance?.id,
      resourceKind,
      isDatapack ? activeWorld : "",
    ],
    queryFn: () => {
      if (!targetInstance) return [];
      if (isDatapack) {
        return activeWorld
          ? api.listWorldResources(targetInstance.id, activeWorld, "datapack")
          : [];
      }
      return api.listInstanceResources(targetInstance.id, resourceKind);
    },
    enabled: Boolean(
      targetInstance && !isModpack && (!isDatapack || activeWorld)
    ),
  });

  const installedMatches = useMemo(() => {
    if (!details || isModpack) return [];
    return findAllInstalledResources(installedResourcesQuery.data ?? [], {
      slug: details.slug,
      title: details.title,
    });
  }, [details, isModpack, installedResourcesQuery.data]);
  const installedMatch = installedMatches[0];

  // Collect unique dependencies from the most relevant version (matching target instance MC/loader if any, else latest).
  const activeVersionDeps = useMemo(() => {
    const versions = versionsQuery.data ?? [];
    if (versions.length === 0) return [];
    const matched = targetInstance
      ? versions.find(
          (v) =>
            v.gameVersions.includes(targetInstance.mcVersion) &&
            (targetInstance.loaderType === "vanilla" ||
              v.loaders.includes(targetInstance.loaderType))
        )
      : undefined;
    const picked = matched ?? versions[0];
    const map = new Map<string, { projectId: string; dependencyType: string }>();
    for (const d of picked.dependencies ?? []) {
      if (!d.projectId || d.projectId === selected?.projectId) continue;
      if (!map.has(d.projectId)) {
        map.set(d.projectId, {
          projectId: d.projectId,
          dependencyType: d.dependencyType,
        });
      }
    }
    const order: Record<string, number> = {
      required: 0,
      optional: 1,
      incompatible: 2,
      embedded: 3,
    };
    return Array.from(map.values()).sort(
      (a, b) => (order[a.dependencyType] ?? 9) - (order[b.dependencyType] ?? 9)
    );
  }, [versionsQuery.data, targetInstance, selected?.projectId]);

  const depProjectIds = useMemo(
    () => activeVersionDeps.map((d) => d.projectId),
    [activeVersionDeps]
  );

  const depProjectsQuery = useQuery({
    queryKey: ["mp-dep-projects", depProjectIds.join(",")],
    queryFn: () => api.marketplaceGetProjectsBatch(depProjectIds),
    enabled: depProjectIds.length > 0 && selected?.source === "modrinth",
    staleTime: 5 * 60 * 1000,
  });

  const resolvedDeps = useMemo(() => {
    const byId = new Map(
      (depProjectsQuery.data ?? []).map((p) => [p.projectId, p])
    );
    const installedList = installedResourcesQuery.data ?? [];
    return activeVersionDeps
      .map((d) => {
        const meta = byId.get(d.projectId);
        if (!meta) return null;
        const isInstalled =
          !isModpack &&
          findAllInstalledResources(installedList, {
            slug: meta.slug,
            title: meta.title,
          }).length > 0;
        return {
          ...meta,
          dependencyType: d.dependencyType,
          isInstalled,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [activeVersionDeps, depProjectsQuery.data, installedResourcesQuery.data, isModpack]);

  // Which row in the Modrinth version list is actually installed in the target instance.
  const installedVersionIds = useMemo(() => {
    const ids = new Set<string>();
    if (installedMatches.length === 0) return ids;
    for (const installed of installedMatches) {
      const installedSha = installed.sha1?.toLowerCase() ?? "";
      const installedFile = installed.fileName.toLowerCase();
      const installedVersion = (installed.version ?? "").toLowerCase();
      const match = (versionsQuery.data ?? []).find((ver) => {
        if (installedSha && ver.sha1 && ver.sha1.toLowerCase() === installedSha) {
          return true;
        }
        if (ver.fileName.toLowerCase() === installedFile) return true;
        return Boolean(
          installedVersion &&
            ver.versionNumber.toLowerCase() === installedVersion
        );
      });
      if (match) ids.add(match.id);
    }
    return ids;
  }, [installedMatches, versionsQuery.data]);

  const handleDeleteInstalled = async () => {
    if (installedMatches.length === 0 || !targetInstance || !details) return;
    setDeletingInstalled(true);
    try {
      for (const installed of installedMatches) {
        await api.deleteInstanceResource(installed.path).catch(() => {});
      }
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", targetInstance.id],
      });
      if (isDatapack) {
        await queryClient.invalidateQueries({
          queryKey: ["instance-worlds", targetInstance.id],
        });
      }
      pushToast({
        type: "info",
        title: `Удалено: ${details.title}`,
        description: isDatapack
          ? `Мир «${activeWorld}» • инстанс «${targetInstance.name}»`
          : `Инстанс «${targetInstance.name}»`,
      });
    } catch (e) {
      pushToast({
        type: "error",
        title: "Ошибка удаления",
        description: formatError(e),
      });
    } finally {
      setDeletingInstalled(false);
    }
  };

  const sortedVersions = useMemo(() => {
    const raw = details?.gameVersions ?? [];
    return [...raw].reverse();
  }, [details?.gameVersions]);

  const visibleGameVersions = showAllVersions
    ? sortedVersions
    : sortedVersions.slice(0, 12);

  const envBadges = details
    ? formatEnvLabel(details.clientSide, details.serverSide)
    : [];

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
    if (isDatapack && !activeWorld) {
      pushToast({
        type: "warning",
        title: "Выберите мир",
        description:
          "Датапаки ставятся в папку конкретного мира. Сначала создайте мир в инстансе.",
      });
      return;
    }
    setInstallingVersionId(versionId ?? "latest");
    const toastId = pushToast({
      type: "progress",
      title: `Установка «${details.title}»...`,
      description: isModpack
        ? "Создание нового инстанса и скачивание сборки"
        : isDatapack
          ? `Мир «${activeWorld}» • инстанс «${targetInstance?.name ?? "—"}»`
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
        const installedFiles = await api.marketplaceInstallProject(
          targetInstance.id,
          details.id,
          versionId,
          resourceKind,
          isDatapack ? activeWorld : null
        );
        // Switching versions: remove the old file so two versions of one mod
        // do not end up in the same folder.
        for (const installed of installedMatches) {
          const replacedByNewFile = installedFiles.some(
            (name) =>
              name.toLowerCase() === installed.fileName.toLowerCase()
          );
          if (!replacedByNewFile) {
            await api.deleteInstanceResource(installed.path).catch(() => {});
          }
        }
        removeToast(toastId);
        await queryClient.invalidateQueries({
          queryKey: ["instance-resources", targetInstance.id],
        });
        if (isDatapack) {
          await queryClient.invalidateQueries({
            queryKey: ["instance-worlds", targetInstance.id],
          });
        }
        pushToast({
          type: "success",
          title: `Установлено: ${details.title}`,
          description: isDatapack
            ? `Файлов: ${installedFiles.length} • Мир «${activeWorld}» • Инстанс «${targetInstance.name}»`
            : `Файлов: ${installedFiles.length} • Инстанс «${targetInstance.name}»`,
        });
      }
    } catch (e) {
      removeToast(toastId);
      pushToast({
        type: "error",
        title: `Ошибка установки «${details.title}»`,
        description: formatError(e),
      });
    } finally {
      setInstallingVersionId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top breadcrumb bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => goBackMarketplaceProject()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full border border-white/10 bg-white/[0.04] text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {projectHistory.length > 0
            ? "Назад к предыдущему моду"
            : selected.returnToInstanceId
              ? "Назад к инстансу"
              : "Назад в магазин сборок"}
        </button>

        {!isModpack && (instancesQuery.data?.length ?? 0) > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-400">Целевой инстанс:</span>
            <CustomSelect
              value={targetInstance?.id ?? ""}
              onChange={setTargetInstanceId}
              options={(instancesQuery.data ?? []).map((inst) => ({
                value: inst.id,
                label: inst.name,
                sublabel: `${inst.mcVersion} • ${inst.loaderType}`,
                icon: (
                  <Boxes
                    className="w-3.5 h-3.5"
                    style={{ color: "var(--accent-400)" }}
                  />
                ),
              }))}
              className="w-60"
            />
          </div>
        )}
        {isDatapack && (
          worldsQuery.isLoading ? null : worldOptions.length === 0 ? (
            <span className="text-xs text-amber-300">
              В инстансе нет миров — создайте мир, чтобы ставить датапаки
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-zinc-400">Мир:</span>
              <CustomSelect
                value={activeWorld}
                onChange={setTargetWorld}
                options={worldOptions.map((w) => ({
                  value: w.folderName,
                  label: w.folderName,
                  sublabel: `${w.datapacks.length} датапаков`,
                }))}
                className="w-56"
              />
            </div>
          )
        )}
      </div>

      {detailsQuery.isLoading ? (
        <div className="py-24 flex justify-center text-zinc-500">
          <Loader2 className="w-7 h-7 animate-spin" />
        </div>
      ) : detailsQuery.isError || !details ? (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">
          {formatError(detailsQuery.error)}
        </div>
      ) : (
        <>
          {/* Hero banner card */}
          <div className="obsidian-panel rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="relative z-10 flex items-start gap-4 min-w-0">
              {details.iconUrl ? (
                <img
                  src={details.iconUrl}
                  alt={details.title}
                  className="w-20 h-20 rounded-2xl object-cover border border-white/15 bg-black/50 shrink-0 shadow-lg"
                />
              ) : (
                <div
                  className="glow-icon-tile !w-20 !h-20 !rounded-2xl shrink-0"
                  style={{ color: "var(--accent-400)" }}
                >
                  <Package className="w-9 h-9" />
                </div>
              )}

              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    {details.title}
                  </h1>
                  <span className="glow-pill glow-pill-emerald capitalize">
                    {details.projectType}
                  </span>
                  <span className="glow-pill glow-pill-zinc capitalize">
                    {details.source}
                  </span>
                </div>

                <p className="text-sm text-zinc-300 leading-relaxed max-w-3xl">
                  {details.description}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1.5 font-mono text-zinc-200">
                    <Download className="w-3.5 h-3.5 text-zinc-400" />
                    {formatShortNumber(details.downloads)}
                  </span>
                  {details.followers > 0 && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-zinc-200">
                      <Heart className="w-3.5 h-3.5 text-zinc-400" />
                      {formatShortNumber(details.followers)}
                    </span>
                  )}
                  {details.categories.slice(0, 4).map((cat) => (
                    <span
                      key={cat}
                      className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[11px] text-zinc-300 capitalize"
                    >
                      {cat}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Install / Installed + Delete CTA */}
            <div className="relative z-10 flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2.5 shrink-0">
              {isModpack && (
                <input
                  value={modpackName}
                  onChange={(e) => setModpackName(e.target.value)}
                  placeholder={`Имя сборки (${details.title})`}
                  className="px-3.5 py-2 text-xs rounded-full bg-black/50 border border-white/15 text-white placeholder:text-zinc-500 focus:outline-none w-56"
                />
              )}
              {installedMatch && !isModpack ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-zinc-700/50 border border-white/10 text-zinc-400 text-xs font-semibold cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Установлено
                  </button>
                  <button
                    type="button"
                    disabled={deletingInstalled}
                    onClick={handleDeleteInstalled}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-red-500/15 border border-red-500/35 text-red-400 hover:bg-red-500/25 text-xs font-semibold transition cursor-pointer"
                  >
                    {deletingInstalled ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                    Удалить
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={installingVersionId !== null}
                  onClick={() => handleInstall(null)}
                  className="group btn-luminous px-6 py-2.5 text-xs"
                >
                  {installingVersionId === "latest" ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4 icon-bounce-hover" />
                  )}
                  {isModpack ? "Установить модпак" : "Скачать последнюю"}
                </button>
              )}
            </div>
          </div>

          {/* Pill-style navigation tabs (Modrinth-style) */}
          <div className="inline-flex items-center gap-1 p-1 rounded-full border border-white/[0.08] bg-black/50">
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
                  label: `Версии (${versionsQuery.data?.length ?? "—"})`,
                  icon: Layers,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    active
                      ? "accent-active border"
                      : "text-zinc-400 hover:text-white border border-transparent"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Main 2-column Modrinth layout: ALWAYS side-by-side (Content left + Metadata sidebar right) */}
          <div className="flex flex-col md:flex-row items-start gap-5">
            {/* Left primary column */}
            <div className="flex-1 min-w-0 w-full">
              {tab === "description" && (
                <div className="obsidian-panel rounded-3xl p-6">
                  {details.body ? (
                    <RichMarkdown
                      content={details.body}
                      format={details.bodyFormat}
                    />
                  ) : (
                    <p className="text-sm text-zinc-400">{details.description}</p>
                  )}
                </div>
              )}

              {tab === "gallery" && (
                <div>
                  {details.gallery.length === 0 ? (
                    <div className="obsidian-panel rounded-3xl py-16 text-center text-xs text-zinc-500">
                      Автор не добавил скриншоты в галерею.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {details.gallery.map((img, idx) => (
                        <button
                          key={img.url}
                          type="button"
                          onClick={() => setLightboxIdx(idx)}
                          className="group obsidian-panel rounded-2xl overflow-hidden text-left hover:border-white/25 transition cursor-pointer"
                        >
                          <div className="aspect-video overflow-hidden bg-black/60">
                            <img
                              src={img.url}
                              alt={img.title ?? ""}
                              className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                            />
                          </div>
                          {(img.title || img.description) && (
                            <div className="p-3.5">
                              {img.title && (
                                <div className="text-xs font-semibold text-white truncate">
                                  {img.title}
                                </div>
                              )}
                              {img.description && (
                                <div className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5">
                                  {img.description}
                                </div>
                              )}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === "versions" && (
                <div className="obsidian-panel rounded-3xl overflow-hidden divide-y divide-white/[0.06]">
                  {versionsQuery.isLoading ? (
                    <div className="py-12 flex justify-center text-zinc-500">
                      <Loader2 className="w-5 h-5 animate-spin" />
                    </div>
                  ) : (versionsQuery.data?.length ?? 0) === 0 ? (
                    <div className="py-12 text-center text-xs text-zinc-500">
                      {details.source === "curseforge"
                        ? "Для CurseForge используйте кнопку «Скачать последнюю» выше."
                        : "Версии не найдены."}
                    </div>
                  ) : (
                    (versionsQuery.data ?? []).slice(0, 60).map((ver) => (
                      <div
                        key={ver.id}
                        className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.025] transition"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-white">
                              {ver.name}
                            </span>
                            <span
                              className={`glow-pill text-[10px] ${
                                ver.versionType === "release"
                                  ? "glow-pill-emerald"
                                  : ver.versionType === "beta"
                                    ? "glow-pill-amber"
                                    : "glow-pill-red"
                              }`}
                            >
                              {ver.versionType}
                            </span>
                            <span className="text-[11px] font-mono text-zinc-500">
                              {ver.versionNumber}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-zinc-400">
                            <span className="font-mono">
                              MC: {ver.gameVersions.slice(0, 5).join(", ")}
                              {ver.gameVersions.length > 5
                                ? ` +${ver.gameVersions.length - 5}`
                                : ""}
                            </span>
                            <span>•</span>
                            <span className="capitalize">
                              {ver.loaders.join(", ") || "—"}
                            </span>
                            {ver.datePublished && (
                              <>
                                <span>•</span>
                                <span>{formatDateRu(ver.datePublished)}</span>
                              </>
                            )}
                            {ver.size && (
                              <>
                                <span>•</span>
                                <span>{(ver.size / 1024).toFixed(0)} KB</span>
                              </>
                            )}
                          </div>
                        </div>

                        {(() => {
                          const isCurrent = installedVersionIds.has(ver.id);
                          const alreadyInstalled = Boolean(installedMatch);
                          return (
                            <button
                              type="button"
                              disabled={isCurrent || installingVersionId !== null}
                              onClick={() => handleInstall(ver.id)}
                              className={
                                isCurrent
                                  ? "inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-zinc-700/50 border border-white/10 text-zinc-400 text-xs font-semibold shrink-0 cursor-not-allowed"
                                  : "btn-luminous px-4 py-1.5 text-xs shrink-0"
                              }
                            >
                              {isCurrent ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : installingVersionId === ver.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              {isCurrent
                                ? "Установлено"
                                : alreadyInstalled
                                  ? "Переустановить"
                                  : "Установить"}
                            </button>
                          );
                        })()}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Right Modrinth-style sidebar (always pinned to the right of Description / Gallery / Versions) */}
            <aside className="w-full md:w-[280px] shrink-0 space-y-4">
              {/* 1. Compatibility card */}
              <div className="obsidian-panel rounded-3xl p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <CheckCircle2
                    className="w-4 h-4"
                    style={{ color: "var(--accent-400)" }}
                  />
                  Совместимость
                </div>

                {sortedVersions.length > 0 && (
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                    <div className="text-[11px] font-semibold text-zinc-400">
                      Minecraft: Java Edition
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {visibleGameVersions.map((gv) => (
                        <span
                          key={gv}
                          className="px-2 py-0.5 rounded-lg bg-white/[0.06] border border-white/[0.08] font-mono text-[11px] text-zinc-200"
                        >
                          {gv}
                        </span>
                      ))}
                    </div>
                    {sortedVersions.length > 12 && (
                      <button
                        type="button"
                        onClick={() => setShowAllVersions((v) => !v)}
                        className="text-[11px] font-medium hover:underline cursor-pointer"
                        style={{ color: "var(--accent-400)" }}
                      >
                        {showAllVersions
                          ? "Свернуть"
                          : `Показать все (${sortedVersions.length})`}
                      </button>
                    )}
                  </div>
                )}

                {details.loaders.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold text-zinc-400">
                      Платформы
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {details.loaders.map((loader) => (
                        <span
                          key={loader}
                          className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[11px] font-medium text-zinc-200 capitalize"
                        >
                          {loader}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {envBadges.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold text-zinc-400">
                      Поддерживаемые окружения
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {envBadges.map((env) => (
                        <span
                          key={env.label}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.09] text-[11px] font-medium text-zinc-200"
                        >
                          {env.icon === "server" ? (
                            <Server className="w-3 h-3 text-zinc-400" />
                          ) : (
                            <Monitor className="w-3 h-3 text-zinc-400" />
                          )}
                          {env.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 1.5 Dependencies card (mods/plugins/etc. only — not modpacks) */}
              {selected.projectType !== "modpack" &&
                details.projectType !== "modpack" &&
                resolvedDeps.length > 0 && (
                <div className="obsidian-panel rounded-3xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <Boxes
                        className="w-4 h-4"
                        style={{ color: "var(--accent-400)" }}
                      />
                      Зависимости
                    </div>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {resolvedDeps.length}
                    </span>
                  </div>
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                    {resolvedDeps.map((dep) => {
                      const badge =
                        dep.dependencyType === "required"
                          ? {
                              label: "Обязательно",
                              cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
                            }
                          : dep.dependencyType === "incompatible"
                            ? {
                                label: "Несовместимо",
                                cls: "border-red-500/30 bg-red-500/10 text-red-300",
                              }
                            : {
                                label: "Опционально",
                                cls: "border-white/10 bg-white/[0.05] text-zinc-300",
                              };
                      const initials = dep.title
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((w) => w[0]?.toUpperCase() ?? "")
                        .join("");
                      return (
                        <button
                          key={dep.projectId}
                          type="button"
                          onClick={() =>
                            openMarketplaceProject({
                              source: "modrinth",
                              projectId: dep.projectId,
                              projectType: dep.projectType || "mod",
                              returnToInstanceId: selected.returnToInstanceId,
                              returnToTab: selected.returnToTab,
                            })
                          }
                          className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-white/[0.05] transition text-left cursor-pointer group"
                        >
                          {dep.iconUrl ? (
                            <img
                              src={dep.iconUrl}
                              alt={dep.title}
                              className="w-9 h-9 rounded-xl object-cover border border-white/10 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-xl bg-white/[0.07] border border-white/10 flex items-center justify-center text-xs font-bold text-zinc-200 shrink-0">
                              {initials || "?"}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-zinc-100 group-hover:text-white truncate">
                              {dep.title}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <span
                                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                              {dep.isInstalled && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border border-white/10 bg-white/[0.06] text-[10px] text-zinc-300">
                                  <Check className="w-2.5 h-2.5 text-emerald-400" />
                                  Установлено
                                </span>
                              )}
                            </div>
                          </div>
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-zinc-200 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2. Links card */}
              <div className="obsidian-panel rounded-3xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Link2
                    className="w-4 h-4"
                    style={{ color: "var(--accent-400)" }}
                  />
                  Ссылки
                </div>
                <div className="space-y-1.5">
                  {details.issuesUrl && (
                    <button
                      type="button"
                      onClick={() => api.openExternalUrl(details.issuesUrl!)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-200 transition cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Bug className="w-3.5 h-3.5 text-zinc-400" />
                        Сообщить о проблеме
                      </span>
                      <ExternalLink className="w-3 h-3 text-zinc-500" />
                    </button>
                  )}
                  {details.sourceUrl && (
                    <button
                      type="button"
                      onClick={() => api.openExternalUrl(details.sourceUrl!)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-200 transition cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Code2 className="w-3.5 h-3.5 text-zinc-400" />
                        Исходный код
                      </span>
                      <ExternalLink className="w-3 h-3 text-zinc-500" />
                    </button>
                  )}
                  {details.wikiUrl && (
                    <button
                      type="button"
                      onClick={() => api.openExternalUrl(details.wikiUrl!)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-200 transition cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-zinc-400" />
                        Вики / Документация
                      </span>
                      <ExternalLink className="w-3 h-3 text-zinc-500" />
                    </button>
                  )}
                  {details.discordUrl && (
                    <button
                      type="button"
                      onClick={() => api.openExternalUrl(details.discordUrl!)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-200 transition cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <MessageSquare className="w-3.5 h-3.5 text-zinc-400" />
                        Discord
                      </span>
                      <ExternalLink className="w-3 h-3 text-zinc-500" />
                    </button>
                  )}
                  {details.donationUrls.map((d) => (
                    <button
                      key={d.url}
                      type="button"
                      onClick={() => api.openExternalUrl(d.url)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-200 transition cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Heart className="w-3.5 h-3.5 text-rose-400" />
                        Поддержать ({d.platform})
                      </span>
                      <ExternalLink className="w-3 h-3 text-zinc-500" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => api.openExternalUrl(details.websiteUrl)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] text-xs text-zinc-200 transition cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 capitalize">
                      <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                      Открыть на {details.source}
                    </span>
                    <ExternalLink className="w-3 h-3 text-zinc-500" />
                  </button>
                </div>
              </div>

              {/* 3. Authors / Team members card */}
              {details.members.length > 0 && (
                <div className="obsidian-panel rounded-3xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Users
                      className="w-4 h-4"
                      style={{ color: "var(--accent-400)" }}
                    />
                    Авторы
                  </div>
                  <div className="space-y-2.5">
                    {details.members.map((m) => (
                      <div
                        key={m.username}
                        className="flex items-center gap-2.5"
                      >
                        {m.avatarUrl ? (
                          <img
                            src={m.avatarUrl}
                            alt={m.username}
                            className="w-8 h-8 rounded-full object-cover border border-white/10 shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-white/[0.08] border border-white/10 flex items-center justify-center text-xs font-bold text-zinc-200 shrink-0">
                            {m.username.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {m.name || m.username}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate">
                            {m.role}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 4. License & Details card */}
              <div className="obsidian-panel rounded-3xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ShieldCheck
                    className="w-4 h-4"
                    style={{ color: "var(--accent-400)" }}
                  />
                  Сведения
                </div>

                <div className="space-y-2.5 text-xs">
                  {details.license && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-zinc-400">
                        <Scale className="w-3.5 h-3.5" />
                        Лицензия
                      </span>
                      {details.licenseUrl ? (
                        <button
                          type="button"
                          onClick={() => api.openExternalUrl(details.licenseUrl!)}
                          className="font-medium hover:underline truncate max-w-[160px] cursor-pointer"
                          style={{ color: "var(--accent-400)" }}
                        >
                          {details.license}
                        </button>
                      ) : (
                        <span className="font-medium text-zinc-200 truncate max-w-[160px]">
                          {details.license}
                        </span>
                      )}
                    </div>
                  )}

                  {details.published && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-zinc-400">
                        <Calendar className="w-3.5 h-3.5" />
                        Опубликовано
                      </span>
                      <span className="text-zinc-200">
                        {formatDateRu(details.published)}
                      </span>
                    </div>
                  )}

                  {details.updated && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-zinc-400">
                        <Calendar className="w-3.5 h-3.5" />
                        Обновлено
                      </span>
                      <span className="text-zinc-200">
                        {formatDateRu(details.updated)}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                    <span className="text-zinc-400">ID проекта</span>
                    <button
                      type="button"
                      onClick={() => {
                        api.copyTextToClipboard(details.id).catch(() => {});
                        pushToast({
                          type: "success",
                          title: `ID скопирован: ${details.id}`,
                        });
                      }}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-300 hover:text-white cursor-pointer"
                    >
                      {details.id}
                      <Copy className="w-3 h-3 text-zinc-500" />
                    </button>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </>
      )}

      {/* Gallery Lightbox (portaled above all UI with Zoom + Prev/Next) */}
      {details && lightboxIdx !== null && details.gallery.length > 0 && (
        <ScreenshotLightbox
          images={details.gallery.map((g) => ({ url: g.url, title: g.title }))}
          index={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
}
