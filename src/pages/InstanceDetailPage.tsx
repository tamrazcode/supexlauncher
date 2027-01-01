import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  Boxes,
  Bug,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  History,
  Image as ImageIcon,
  Loader2,
  Palette,
  Play,
  RefreshCw,
  Save,
  Settings2,
  Share2,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore, type DetailTabId } from "../stores/appStore";
import { getDict } from "../i18n";
import { LogConsole } from "../components/LogConsole";
import { CustomSelect } from "../components/ui/CustomSelect";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import { Switch } from "../components/ui/Switch";
import { Tooltip } from "../components/ui/Tooltip";
import { InstanceIconPicker } from "../components/InstanceIconPicker";
import { RichMarkdown } from "../components/RichMarkdown";
import { ResourceIcon } from "../components/ResourceIcon";
import { ScreenshotLightbox } from "../components/ScreenshotLightbox";
import { InstanceContentStore } from "../components/InstanceContentStore";
import { Pagination, usePagination } from "../components/Pagination";
import { ProcessMonitorBar } from "../components/ProcessMonitorBar";
import { ModSnapshotsModal } from "../components/ModSnapshotsModal";
import { ModBisectModal } from "../components/ModBisectModal";
import type {
  CrashAnalysis,
  InstanceLogEvent,
  ModUpdateItem,
  ResourceKind,
} from "../lib/types";

const EMPTY_LOGS: InstanceLogEvent[] = [];
const INSTANCE_PAGE_SIZE = 24;

function formatPlaytime(seconds: number): string {
  if (!seconds || seconds < 60) {
    return seconds > 0 ? "< 1 мин" : "Не запускался";
  }
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h === 0) return `${m} мин`;
  return `${h} ч ${m} мин`;
}

function formatSizeShort(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function InstanceDetailPage() {
  const selectedId = useAppStore((s) => s.selectedInstanceId);
  const detailTab = useAppStore((s) => s.detailTab);
  const setDetailTab = useAppStore((s) => s.setDetailTab);
  const setPage = useAppStore((s) => s.setPage);
  const openMarketplaceProject = useAppStore((s) => s.openMarketplaceProject);
  const setMarketplaceTargetInstanceId = useAppStore(
    (s) => s.setMarketplaceTargetInstanceId
  );
  const setMarketplaceTargetWorld = useAppStore(
    (s) => s.setMarketplaceTargetWorld
  );
  const statuses = useAppStore((s) => s.statuses);
  const statusesByAccount = useAppStore((s) => s.statusesByAccount);
  const logs = useAppStore((s) =>
    selectedId ? s.logs[selectedId] ?? EMPTY_LOGS : EMPTY_LOGS
  );
  const locale = useAppStore((s) => s.locale);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const instanceQuery = useQuery({
    queryKey: ["instance", selectedId],
    queryFn: () => (selectedId ? api.getInstance(selectedId) : null),
    enabled: Boolean(selectedId),
  });

  const javaQuery = useQuery({
    queryKey: ["java-runtimes"],
    queryFn: () => api.listJavaRuntimes(),
  });

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });
  const activeAccount =
    accountsQuery.data?.find((a) => a.isActive) ?? accountsQuery.data?.[0] ?? null;

  const inst = instanceQuery.data;

  // Settings state
  const [name, setName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [mcVersion, setMcVersion] = useState("");
  const [loaderType, setLoaderType] = useState("vanilla");
  const [loaderVersion, setLoaderVersion] = useState("");
  const [javaPath, setJavaPath] = useState("");
  const [minMem, setMinMem] = useState(512);
  const [maxMem, setMaxMem] = useState(4096);
  const [useGlobalMemory, setUseGlobalMemory] = useState(false);
  const [useGlobalJvmArgs, setUseGlobalJvmArgs] = useState(true);
  const [jvmPreset, setJvmPreset] = useState("inherit");
  const [jvmArgsText, setJvmArgsText] = useState("");
  const [gameArgsText, setGameArgsText] = useState("");
  const [preLaunchCmd, setPreLaunchCmd] = useState("");
  const [postExitCmd, setPostExitCmd] = useState("");
  const [quickPlayType, setQuickPlayType] = useState("");
  const [quickPlayTarget, setQuickPlayTarget] = useState("");
  const [winWidth, setWinWidth] = useState("");
  const [winHeight, setWinHeight] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [worldToDelete, setWorldToDelete] = useState<string | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [storeTabOpen, setStoreTabOpen] = useState<DetailTabId | null>(null);
  const [datapackWorld, setDatapackWorld] = useState("");

  // Diagnostics state
  const [crashAnalysis, setCrashAnalysis] = useState<CrashAnalysis | null>(null);
  const [uploadingLogs, setUploadingLogs] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [bisectOpen, setBisectOpen] = useState(false);
  const [tabIndicator, setTabIndicator] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = tabBtnRefs.current[detailTab];
    if (el) {
      setTabIndicator({ left: el.offsetLeft, width: el.offsetWidth });
    }
  }, [detailTab, inst?.loaderType]);
  const [updatingPack, setUpdatingPack] = useState(false);
  const [serverCmd, setServerCmd] = useState("");
  const [serverProps, setServerProps] = useState<Record<string, string> | null>(
    null
  );

  const isServer = Boolean(
    inst &&
      ["paper", "purpur", "vanilla-server"].includes(
        inst.loaderType.toLowerCase()
      )
  );

  const modpackUpdateQuery = useQuery({
    queryKey: ["modpack-update", selectedId],
    queryFn: () => (selectedId ? api.checkModpackUpdate(selectedId) : null),
    enabled: Boolean(selectedId),
    staleTime: 10 * 60 * 1000,
  });
  const [checkingModUpdates, setCheckingModUpdates] = useState(false);
  const [updatingMods, setUpdatingMods] = useState(false);
  const [updatingSingleModSha, setUpdatingSingleModSha] = useState<string | null>(null);
  const [modUpdatesBySha, setModUpdatesBySha] = useState<Record<string, ModUpdateItem>>({});

  // Config editor state
  const [selectedConfig, setSelectedConfig] = useState<string>("");
  const [configContent, setConfigContent] = useState<string>("");

  useEffect(() => {
    if (inst) {
      setName(inst.name);
      setGroupName(inst.groupName ?? "");
      setMcVersion(inst.mcVersion);
      setLoaderType(inst.loaderType);
      setLoaderVersion(inst.loaderVersion ?? "");
      setJavaPath(inst.javaPath ?? "");
      setMinMem(inst.minMemoryMb ?? 512);
      setMaxMem(inst.maxMemoryMb ?? 4096);
      setUseGlobalMemory(inst.useGlobalMemory);
      setUseGlobalJvmArgs(inst.useGlobalJvmArgs);
      setJvmPreset(inst.jvmPreset ?? "inherit");
      setJvmArgsText(inst.jvmArgs.join(" "));
      setGameArgsText((inst.gameArgs ?? []).join(" "));
      setPreLaunchCmd(inst.preLaunchCommand ?? "");
      setPostExitCmd(inst.postExitCommand ?? "");
      setQuickPlayType(inst.quickPlayType ?? "");
      setQuickPlayTarget(inst.quickPlayTarget ?? "");
      setWinWidth(inst.windowWidth ? String(inst.windowWidth) : "");
      setWinHeight(inst.windowHeight ? String(inst.windowHeight) : "");
      setFullscreen(inst.fullscreen);
    }
  }, [inst]);

  const activeResourceKind: ResourceKind | null =
    detailTab === "mods"
      ? isServer
        ? "plugin"
        : "mod"
      : detailTab === "resourcepacks"
        ? "resourcepack"
        : detailTab === "shaderpacks"
          ? "shaderpack"
          : detailTab === "datapacks"
            ? "datapack"
            : null;

  useEffect(() => {
    if (isServer && selectedId && detailTab === "configs") {
      api
        .readServerProperties(selectedId)
        .then(setServerProps)
        .catch(() => {});
    }
  }, [isServer, selectedId, detailTab]);

  const resourcesQuery = useQuery({
    queryKey: [
      "instance-resources",
      selectedId,
      activeResourceKind,
      activeResourceKind === "datapack" ? datapackWorld : "",
    ],
    queryFn: () => {
      if (!selectedId || !activeResourceKind) return [];
      if (activeResourceKind === "datapack") {
        return datapackWorld
          ? api.listWorldResources(selectedId, datapackWorld, "datapack")
          : [];
      }
      return api.listInstanceResources(selectedId, activeResourceKind);
    },
    enabled: Boolean(
      selectedId &&
        activeResourceKind &&
        (activeResourceKind !== "datapack" || datapackWorld)
    ),
  });

  // Overview / Bisect mods (or plugins for servers) query
  const primaryResourceKind: ResourceKind = isServer ? "plugin" : "mod";
  const overviewModsQuery = useQuery({
    queryKey: ["instance-resources", selectedId, primaryResourceKind],
    queryFn: () =>
      selectedId
        ? api.listInstanceResources(selectedId, primaryResourceKind)
        : [],
    enabled: Boolean(
      selectedId &&
        (detailTab === "overview" ||
          detailTab === "mods" ||
          detailTab === "console" ||
          bisectOpen)
    ),
  });

  const overviewPacksQuery = useQuery({
    queryKey: ["instance-resources", selectedId, "resourcepack"],
    queryFn: () =>
      selectedId ? api.listInstanceResources(selectedId, "resourcepack") : [],
    enabled: Boolean(selectedId && detailTab === "overview"),
  });

  const overviewShadersQuery = useQuery({
    queryKey: ["instance-resources", selectedId, "shaderpack"],
    queryFn: () =>
      selectedId ? api.listInstanceResources(selectedId, "shaderpack") : [],
    enabled: Boolean(selectedId && detailTab === "overview"),
  });

  const worldsQuery = useQuery({
    queryKey: ["instance-worlds", selectedId],
    queryFn: () => (selectedId ? api.listInstanceWorlds(selectedId) : []),
    enabled: Boolean(
      selectedId &&
        (detailTab === "worlds" ||
          detailTab === "overview" ||
          detailTab === "datapacks")
    ),
  });

  // Datapacks target a concrete world; keep a valid world selected.
  useEffect(() => {
    if (detailTab !== "datapacks") return;
    const worlds = worldsQuery.data ?? [];
    if (worlds.length === 0) {
      if (datapackWorld) setDatapackWorld("");
      return;
    }
    if (!worlds.some((w) => w.folderName === datapackWorld)) {
      setDatapackWorld(worlds[0].folderName);
    }
  }, [detailTab, worldsQuery.data, datapackWorld]);

  const screenshotsQuery = useQuery({
    queryKey: ["instance-screenshots", selectedId],
    queryFn: () => (selectedId ? api.listInstanceScreenshots(selectedId) : []),
    enabled: Boolean(selectedId && (detailTab === "screenshots" || detailTab === "overview")),
  });

  // Batch-resolve Modrinth icons + project links for all installed resources
  const allHashes = useMemo(() => {
    const list = [
      ...(resourcesQuery.data ?? []),
      ...(overviewModsQuery.data ?? []),
      ...(overviewPacksQuery.data ?? []),
      ...(overviewShadersQuery.data ?? []),
    ];
    return Array.from(
      new Set(
        list
          .map((r) => r.sha1?.toLowerCase())
          .filter((h): h is string => Boolean(h && h.length === 40))
      )
    ).sort();
  }, [
    resourcesQuery.data,
    overviewModsQuery.data,
    overviewPacksQuery.data,
    overviewShadersQuery.data,
  ]);

  const modrinthMapQuery = useQuery({
    queryKey: ["modrinth-hash-map", allHashes.join(",")],
    queryFn: () => api.lookupModrinthByHashes(allHashes),
    enabled: allHashes.length > 0,
    staleTime: 1000 * 60 * 15,
  });

  const modrinthBySha = modrinthMapQuery.data ?? {};

  const openEmbeddedStore = (tab: DetailTabId) => {
    setDetailTab(tab);
    setStoreTabOpen(tab);
  };

  const openResourceProject = (
    res: { sha1: string; name: string },
    returnTab: DetailTabId
  ) => {
    if (!inst) return;
    const hit = modrinthBySha[res.sha1?.toLowerCase() ?? ""];
    if (hit) {
      setMarketplaceTargetInstanceId(inst.id);
      if (returnTab === "datapacks") {
        setMarketplaceTargetWorld(datapackWorld);
      }
      openMarketplaceProject({
        source: "modrinth",
        projectId: hit.projectId,
        projectType: hit.projectType,
        returnToInstanceId: inst.id,
        returnToTab: returnTab,
      });
    } else {
      showToast("info", `Страница проекта «${res.name}» не найдена на Modrinth`);
    }
  };

  const configsQuery = useQuery({
    queryKey: ["instance-configs", selectedId],
    queryFn: () => (selectedId ? api.listInstanceConfigs(selectedId) : []),
    enabled: Boolean(selectedId && detailTab === "configs"),
  });

  const resourcePager = usePagination(
    resourcesQuery.data ?? [],
    INSTANCE_PAGE_SIZE,
    `${selectedId ?? ""}:${activeResourceKind ?? ""}:${datapackWorld}`
  );
  const worldsPager = usePagination(
    worldsQuery.data ?? [],
    INSTANCE_PAGE_SIZE,
    `${selectedId ?? ""}:worlds`
  );
  const screenshotsPager = usePagination(
    screenshotsQuery.data ?? [],
    INSTANCE_PAGE_SIZE,
    `${selectedId ?? ""}:screenshots`
  );
  const configsPager = usePagination(
    configsQuery.data ?? [],
    INSTANCE_PAGE_SIZE,
    `${selectedId ?? ""}:configs`
  );

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!inst) throw new Error("No instance");
      return api.updateInstance({
        id: inst.id,
        name: name.trim(),
        groupName: groupName.trim(),
        mcVersion: mcVersion.trim() || undefined,
        loaderType,
        loaderVersion: loaderVersion.trim(),
        javaPath: javaPath || undefined,
        clearJavaPath: javaPath === "",
        minMemoryMb: minMem,
        maxMemoryMb: maxMem,
        useGlobalMemory,
        useGlobalJvmArgs,
        jvmPreset,
        jvmArgs: jvmArgsText
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
        gameArgs: gameArgsText
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
        preLaunchCommand: preLaunchCmd.trim(),
        postExitCommand: postExitCmd.trim(),
        quickPlayType,
        quickPlayTarget: quickPlayTarget.trim(),
        windowWidth: winWidth ? Number(winWidth) : undefined,
        windowHeight: winHeight ? Number(winHeight) : undefined,
        fullscreen,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      queryClient.invalidateQueries({ queryKey: ["instance", selectedId] });
      showToast("success", t.detail.saved);
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: () => {
      if (!inst) throw new Error("No instance");
      return api.deleteInstance(inst.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      setPage("instances");
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  if (!selectedId || !inst) {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setPage("instances")}
          className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-zinc-100 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {t.detail.back}
        </button>
      </div>
    );
  }

  const activeAccKey = activeAccount?.id || "__global__";
  const st = isServer
    ? statuses[inst.id]?.status
    : statusesByAccount[inst.id]?.[activeAccKey]?.status;
  const busy =
    st === "preparing" ||
    st === "downloading" ||
    st === "launching" ||
    st === "running";

  const handleLaunch = async () => {
    try {
      setDetailTab("console");
      await api.launchInstance(inst.id, activeAccount?.id ?? null);
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const handleKill = async () => {
    try {
      await api.killInstance(inst.id, isServer ? null : activeAccount?.id ?? null);
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const handleCheckModUpdates = async () => {
    setCheckingModUpdates(true);
    try {
      const updates = await api.checkInstanceModUpdates(inst.id);
      const map: Record<string, ModUpdateItem> = {};
      for (const u of updates) {
        map[u.sha1.toLowerCase()] = u;
      }
      setModUpdatesBySha(map);
      if (updates.length === 0) {
        showToast("success", "Все моды актуальны");
      } else {
        showToast("info", `Найдено обновлений модов: ${updates.length}`);
      }
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setCheckingModUpdates(false);
    }
  };

  const handleUpdateAllMods = async () => {
    setUpdatingMods(true);
    try {
      const report = await api.updateInstanceMods(inst.id);
      setModUpdatesBySha({});
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", inst.id],
      });
      showToast(
        "success",
        `Проверено ${report.checked} модов • Обновлено: ${report.updated}`
      );
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setUpdatingMods(false);
    }
  };

  const handleUpdateSingleMod = async (upd: ModUpdateItem) => {
    setUpdatingSingleModSha(upd.sha1.toLowerCase());
    try {
      await api.marketplaceInstallProject(
        inst.id,
        upd.projectId,
        upd.latestVersionId,
        "mod"
      );
      if (upd.latestFileName !== upd.fileName) {
        await api.deleteInstanceResource(upd.path).catch(() => {});
      }
      setModUpdatesBySha((prev) => {
        const next = { ...prev };
        delete next[upd.sha1.toLowerCase()];
        return next;
      });
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", inst.id],
      });
      showToast(
        "success",
        `Обновлён: ${upd.name} (${upd.latestVersionNumber})`
      );
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setUpdatingSingleModSha(null);
    }
  };

  const handleAnalyzeCrash = async () => {
    const text = logs.map((l) => l.line).join("\n");
    if (!text.trim()) {
      showToast("info", "Логи пусты — нечего анализировать");
      return;
    }
    const analysis = await api.analyzeCrashLog(text);
    setCrashAnalysis(analysis);
  };

  const handleUploadMcLogs = async () => {
    const text = logs.map((l) => l.line).join("\n");
    if (!text.trim()) {
      showToast("info", "Логи пусты");
      return;
    }
    setUploadingLogs(true);
    try {
      const res = await api.uploadLogToMclogs(text);
      await api.copyTextToClipboard(res.url).catch(() => {});
      showToast("success", `Ссылка скопирована: ${res.url}`);
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setUploadingLogs(false);
    }
  };

  const tabs: { id: DetailTabId; label: string }[] = [
    { id: "overview", label: t.detail.overview },
    { id: "mods", label: isServer ? "Плагины" : "Моды" },
    { id: "resourcepacks", label: "Ресурспаки" },
    { id: "shaderpacks", label: "Шейдеры" },
    { id: "datapacks", label: "Датапаки" },
    { id: "worlds", label: "Миры" },
    { id: "screenshots", label: "Скриншоты" },
    { id: "configs", label: "Конфиги" },
    { id: "console", label: t.detail.console },
    { id: "settings", label: t.detail.settings },
  ];

  return (
    <div className="space-y-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setPage("instances")}
            className="p-2 rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <InstanceIconPicker
            iconPath={inst.iconPath}
            iconDataUrl={inst.iconDataUrl}
            onChange={async (v) => {
              try {
                await api.setInstanceIcon(inst.id, v.iconDataUrl ?? v.iconPath);
                queryClient.invalidateQueries({ queryKey: ["instances"] });
                queryClient.invalidateQueries({ queryKey: ["instance", inst.id] });
                showToast("success", "Иконка инстанса обновлена");
              } catch (e) {
                showToast("error", formatError(e));
              }
            }}
          />
          <div>
            <h1 className="text-xl font-bold text-zinc-100">{inst.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 mt-0.5">
              <span className="font-mono px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-zinc-200">
                Minecraft {inst.mcVersion}
              </span>
              <span className="capitalize px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-300">
                {inst.loaderType}
                {inst.loaderVersion ? ` ${inst.loaderVersion}` : ""}
              </span>
              <span className="inline-flex items-center gap-1 text-zinc-400">
                <Clock className="w-3.5 h-3.5" style={{ color: "var(--accent-400)" }} />
                <span>Время игры:</span>
                <span className="font-medium text-zinc-200">
                  {formatPlaytime(inst.playtimeSeconds)}
                </span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => api.openPathInExplorer(inst.dirPath)}
            className="group inline-flex items-center gap-2 px-3.5 py-2 rounded-full border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white text-xs font-medium transition cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 icon-bounce-hover" />
            {t.instances.openFolder}
          </button>

          {busy ? (
            <button
              onClick={handleKill}
              className="group inline-flex items-center gap-2 px-5 py-2 rounded-full bg-red-500/15 border border-red-500/40 text-red-300 hover:bg-red-500/25 text-sm font-semibold transition cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current icon-pulse-hover" />
              {t.instances.stop}
            </button>
          ) : (
            <div className="flex flex-col items-end">
              <button
                onClick={handleLaunch}
                className="group btn-luminous px-6 py-2 text-sm"
              >
                <Play className="w-3.5 h-3.5 fill-current icon-play-hover" />
                {t.instances.play}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modpack in-place update banner (1.5) */}
      {modpackUpdateQuery.data && (
        <div className="obsidian-panel rounded-2xl px-4 py-3 border border-emerald-500/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <span className="font-bold text-emerald-300">
              Доступна новая версия сборки: {modpackUpdateQuery.data.latestVersionNumber}
            </span>
            <span className="text-zinc-300 ml-2">
              (текущая: {modpackUpdateQuery.data.currentVersionNumber}) — миры, скриншоты и настройки сохранятся
            </span>
          </div>
          <button
            type="button"
            disabled={updatingPack}
            onClick={async () => {
              if (!modpackUpdateQuery.data) return;
              setUpdatingPack(true);
              try {
                await api.applyModpackUpdate(
                  inst.id,
                  modpackUpdateQuery.data.latestVersionId
                );
                await queryClient.invalidateQueries({ queryKey: ["instances"] });
                await queryClient.invalidateQueries({
                  queryKey: ["instance", inst.id],
                });
                await queryClient.invalidateQueries({
                  queryKey: ["instance-resources", inst.id],
                });
                await queryClient.invalidateQueries({
                  queryKey: ["modpack-update", inst.id],
                });
                showToast(
                  "success",
                  `Сборка обновлена до ${modpackUpdateQuery.data.latestVersionNumber}`
                );
              } catch (err) {
                showToast("error", formatError(err));
              } finally {
                setUpdatingPack(false);
              }
            }}
            className="btn-luminous px-4 py-1.5 text-xs shrink-0"
          >
            {updatingPack ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            Обновить сборку
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="relative flex items-center gap-1 border-b border-white/[0.08] overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            ref={(el) => {
              tabBtnRefs.current[tab.id] = el;
            }}
            onClick={() => {
              setDetailTab(tab.id);
              setStoreTabOpen(null);
            }}
            style={
              detailTab === tab.id ? { color: "var(--accent-400)" } : undefined
            }
            className={`px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors duration-200 cursor-pointer ${
              detailTab === tab.id
                ? ""
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
        {tabIndicator.width > 0 && (
          <span
            aria-hidden="true"
            style={{
              transform: `translateX(${tabIndicator.left}px)`,
              width: `${tabIndicator.width}px`,
              backgroundColor: "var(--accent-400)",
            }}
            className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
          />
        )}
      </div>

      {/* Overview (XMCL-style Bento Dashboard) */}
      {detailTab === "overview" && (
        <div className="space-y-4">
          {/* Modpack / Instance description card */}
          {inst.description && inst.description.trim().length > 0 && (
            <div className="obsidian-panel rounded-3xl p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <FileText
                    className="w-4 h-4"
                    style={{ color: "var(--accent-400)" }}
                  />
                  Описание сборки
                </div>
              </div>
              <RichMarkdown content={inst.description} className="text-xs" />
            </div>
          )}

          {/* Main 2-column XMCL content cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Mods card */}
            <div className="obsidian-panel rounded-3xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="glow-icon-tile !w-9 !h-9"
                      style={{ color: "var(--accent-400)" }}
                    >
                      <Boxes className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-bold text-white">Моды</div>
                      <div className="text-[11px] text-zinc-400">
                        {overviewModsQuery.isLoading
                          ? "Загрузка..."
                          : `${(overviewModsQuery.data ?? []).filter((m) => m.enabled).length} активных • ${(overviewModsQuery.data ?? []).length} всего`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEmbeddedStore("mods")}
                      className="btn-luminous px-3 py-1.5 text-[11px]"
                    >
                      <Download className="w-3 h-3" />
                      Установить
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStoreTabOpen(null);
                        setDetailTab("mods");
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
                    >
                      <Settings2 className="w-3 h-3" />
                      Управление
                    </button>
                  </div>
                </div>

                {(overviewModsQuery.data ?? []).length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/[0.08] bg-black/25 py-6 text-center text-xs text-zinc-500">
                    Моды ещё не установлены
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(overviewModsQuery.data ?? []).slice(0, 18).map((mod) => {
                      const mr = modrinthBySha[mod.sha1?.toLowerCase() ?? ""];
                      return (
                        <Tooltip key={mod.path} label={mr?.title || mod.name}>
                          <button
                            type="button"
                            onClick={() =>
                              mr
                                ? openResourceProject(mod, "overview")
                                : setDetailTab("mods")
                            }
                            className={`rounded-xl transition hover:scale-105 cursor-pointer ${
                              mod.enabled ? "" : "opacity-45 grayscale"
                            }`}
                          >
                            <ResourceIcon
                              name={mr?.title || mod.name}
                              iconUrl={mr?.iconUrl}
                              iconDataUrl={mod.iconDataUrl}
                              size={44}
                            />
                          </button>
                        </Tooltip>
                      );
                    })}
                    {(overviewModsQuery.data?.length ?? 0) > 18 && (
                      <button
                        type="button"
                        onClick={() => setDetailTab("mods")}
                        className="w-11 h-11 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] flex items-center justify-center text-xs font-bold transition cursor-pointer"
                        style={{ color: "var(--accent-400)" }}
                        title="Показать все моды"
                      >
                        +{(overviewModsQuery.data?.length ?? 0) - 18}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Worlds card */}
            <div className="obsidian-panel rounded-3xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="glow-icon-tile !w-9 !h-9"
                      style={{ color: "var(--accent-400)" }}
                    >
                      <Globe className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-bold text-white">Миры</div>
                      <div className="text-[11px] text-zinc-400">
                        {worldsQuery.isLoading
                          ? "Загрузка..."
                          : `Сохранений: ${worldsQuery.data?.length ?? 0}`}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailTab("worlds")}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
                  >
                    <Settings2 className="w-3 h-3" />
                    Управление
                  </button>
                </div>

                {(worldsQuery.data ?? []).length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/[0.08] bg-black/25 py-6 text-center text-xs text-zinc-500">
                    Сохранённых миров пока нет
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(worldsQuery.data ?? []).slice(0, 3).map((w) => (
                      <button
                        key={w.folderName}
                        type="button"
                        onClick={() => setDetailTab("worlds")}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-2xl border border-white/[0.07] bg-black/35 hover:bg-white/[0.05] text-left transition cursor-pointer"
                      >
                        {w.iconDataUrl ? (
                          <img
                            src={w.iconDataUrl}
                            alt={w.folderName}
                            className="w-10 h-10 rounded-xl object-cover border border-white/10 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-500 shrink-0">
                            <Globe className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-zinc-100 truncate">
                            {w.folderName}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {formatSizeShort(w.sizeBytes)} • Датапаков: {w.datapacks.length}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Resourcepacks card */}
            <div className="obsidian-panel rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="glow-icon-tile !w-9 !h-9"
                    style={{ color: "var(--accent-400)" }}
                  >
                    <Palette className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-white">
                      Наборы ресурсов
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Установлено: {overviewPacksQuery.data?.length ?? 0}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEmbeddedStore("resourcepacks")}
                    className="btn-luminous px-3 py-1.5 text-[11px]"
                  >
                    <Download className="w-3 h-3" />
                    Установить
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStoreTabOpen(null);
                      setDetailTab("resourcepacks");
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
                  >
                    <Settings2 className="w-3 h-3" />
                    Управление
                  </button>
                </div>
              </div>

              {(overviewPacksQuery.data ?? []).length === 0 ? (
                <div className="py-5 text-center text-xs text-zinc-500">
                  Наборы ресурсов не установлены
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {(overviewPacksQuery.data ?? []).slice(0, 8).map((rp) => {
                    const mr = modrinthBySha[rp.sha1?.toLowerCase() ?? ""];
                    return (
                      <Tooltip key={rp.path} label={mr?.title || rp.name}>
                        <button
                          type="button"
                          onClick={() =>
                            mr
                              ? openResourceProject(rp, "overview")
                              : setDetailTab("resourcepacks")
                          }
                          className="rounded-xl transition hover:scale-105 cursor-pointer"
                        >
                          <ResourceIcon
                            name={mr?.title || rp.name}
                            iconUrl={mr?.iconUrl}
                            iconDataUrl={rp.iconDataUrl}
                            size={44}
                          />
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Shaderpacks card */}
            <div className="obsidian-panel rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="glow-icon-tile !w-9 !h-9"
                    style={{ color: "var(--accent-400)" }}
                  >
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-white">
                      Наборы шейдеров
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Установлено: {overviewShadersQuery.data?.length ?? 0}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEmbeddedStore("shaderpacks")}
                    className="btn-luminous px-3 py-1.5 text-[11px]"
                  >
                    <Download className="w-3 h-3" />
                    Установить
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStoreTabOpen(null);
                      setDetailTab("shaderpacks");
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
                  >
                    <Settings2 className="w-3 h-3" />
                    Управление
                  </button>
                </div>
              </div>

              {(overviewShadersQuery.data ?? []).length === 0 ? (
                <div className="py-5 text-center text-xs text-zinc-500">
                  Шейдеры не установлены
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {(overviewShadersQuery.data ?? []).slice(0, 8).map((sh) => {
                    const mr = modrinthBySha[sh.sha1?.toLowerCase() ?? ""];
                    return (
                      <Tooltip key={sh.path} label={mr?.title || sh.name}>
                        <button
                          type="button"
                          onClick={() =>
                            mr
                              ? openResourceProject(sh, "overview")
                              : setDetailTab("shaderpacks")
                          }
                          className="rounded-xl transition hover:scale-105 cursor-pointer"
                        >
                          <ResourceIcon
                            name={mr?.title || sh.name}
                            iconUrl={mr?.iconUrl}
                            iconDataUrl={sh.iconDataUrl}
                            size={44}
                          />
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Screenshots gallery card (full width) */}
          <div className="obsidian-panel rounded-3xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className="glow-icon-tile !w-9 !h-9"
                  style={{ color: "var(--accent-400)" }}
                >
                  <ImageIcon className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white">
                    Галерея скриншотов
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Всего скриншотов: {screenshotsQuery.data?.length ?? 0}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailTab("screenshots")}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-zinc-200 transition cursor-pointer"
              >
                <Settings2 className="w-3 h-3" />
                Все скриншоты
              </button>
            </div>

            {(screenshotsQuery.data ?? []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.08] bg-black/25 py-7 text-center text-xs text-zinc-500">
                Скриншотов пока нет — сделайте снимок в игре клавишей F2, и они появятся здесь.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {(screenshotsQuery.data ?? []).slice(0, 6).map((sc, idx) => (
                  <button
                    key={sc.path}
                    type="button"
                    onClick={() => setLightboxIdx(idx)}
                    className="group aspect-video rounded-xl overflow-hidden border border-white/10 bg-black/50 cursor-pointer"
                  >
                    <img
                      src={sc.dataUrl}
                      alt={sc.fileName}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Compact technical info strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="obsidian-panel rounded-2xl px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">Память JVM</span>
              <span
                className="text-xs font-mono font-bold"
                style={{ color: "var(--accent-400)" }}
              >
                {inst.minMemoryMb ?? 512} – {inst.maxMemoryMb ?? 4096} MB
              </span>
            </div>
            <div className="obsidian-panel rounded-2xl px-4 py-3 flex items-center justify-between gap-2 min-w-0">
              <span className="text-xs text-zinc-400 shrink-0">Java</span>
              <span className="text-xs font-mono text-zinc-300 truncate">
                {inst.javaPath ?? t.detail.javaAuto}
              </span>
            </div>
            <div className="obsidian-panel rounded-2xl px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">Консоль и логи</span>
              <button
                type="button"
                onClick={() => setDetailTab("console")}
                className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline cursor-pointer"
                style={{ color: "var(--accent-400)" }}
              >
                <Terminal className="w-3.5 h-3.5" />
                Открыть консоль
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Datapacks live inside a world */}
      {detailTab === "datapacks" && (
        <div className="obsidian-panel rounded-2xl px-4 py-3.5">
          {worldsQuery.isLoading ? (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Загрузка миров…
            </div>
          ) : (worldsQuery.data ?? []).length === 0 ? (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-zinc-200">
                Датапаки пока некуда ставить
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Сначала создайте или скопируйте мир: датапаки кладутся в{" "}
                <code className="font-mono">saves/&lt;мир&gt;/datapacks</code>.
                Запустите игру один раз, чтобы мир появился в списке.
              </p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-zinc-200">
                Мир:
              </span>
              <CustomSelect
                value={datapackWorld}
                onChange={setDatapackWorld}
                options={(worldsQuery.data ?? []).map((w) => ({
                  value: w.folderName,
                  label: w.folderName,
                  sublabel: `${w.datapacks.length} датапаков`,
                }))}
                className="w-64"
              />
              <span className="text-[11px] text-zinc-500">
                Файлы попадут в{" "}
                <code className="font-mono">
                  saves/{datapackWorld}/datapacks
                </code>
              </span>
            </div>
          )}
        </div>
      )}

      {/* Mods / Resourcepacks / Shaderpacks / Datapacks (installed list OR embedded store) */}
      {activeResourceKind &&
        (detailTab !== "datapacks" || Boolean(datapackWorld)) &&
        (storeTabOpen === detailTab ? (
          <InstanceContentStore
            instance={inst}
            kind={activeResourceKind}
            installed={resourcesQuery.data ?? []}
            onBackToInstalled={() => setStoreTabOpen(null)}
            worldFolder={
              activeResourceKind === "datapack" ? datapackWorld : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">
                Всего установлено: {resourcesQuery.data?.length ?? 0}
              </span>
              <div className="flex items-center gap-2">
                {detailTab === "mods" &&
                  (() => {
                    const pendingCount = Object.keys(modUpdatesBySha).length;
                    if (pendingCount > 0) {
                      return (
                        <button
                          disabled={updatingMods}
                          onClick={handleUpdateAllMods}
                          className="btn-luminous px-4 py-1.5 text-xs"
                        >
                          {updatingMods ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          Обновить ({pendingCount})
                        </button>
                      );
                    }
                    return (
                      <button
                        disabled={checkingModUpdates}
                        onClick={handleCheckModUpdates}
                        className="group inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200 text-xs font-semibold cursor-pointer"
                      >
                        {checkingModUpdates ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5 icon-refresh-hover" />
                        )}
                        Проверить обновления
                      </button>
                    );
                  })()}
                {detailTab === "mods" && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const code = await api.exportInstanceShareCode(inst.id);
                          await api.copyTextToClipboard(code).catch(() => {});
                          showToast(
                            "success",
                            "Код сборки SUPEX скопирован в буфер обмена"
                          );
                        } catch (err) {
                          showToast("error", formatError(err));
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200 text-xs font-semibold cursor-pointer"
                      title="Скопировать код сборки для друга"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Код сборки
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapshotsOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200 text-xs font-semibold cursor-pointer"
                      title="Снапшоты и откат модов"
                    >
                      <History className="w-3.5 h-3.5" />
                      Снапшоты
                    </button>
                    {(resourcesQuery.data ?? []).filter((m) => m.enabled).length >= 2 && (
                      <button
                        type="button"
                        onClick={() => setBisectOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs font-semibold cursor-pointer"
                        title="Пошаговый поиск сломанного мода (Mod Bisect)"
                      >
                        <Bug className="w-3.5 h-3.5" />
                        Mod Bisect
                      </button>
                    )}
                  </>
                )}
                <button
                  onClick={() => setStoreTabOpen(detailTab)}
                  className="btn-luminous px-4 py-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  {detailTab === "resourcepacks"
                    ? "Установить ресурспаки"
                    : detailTab === "shaderpacks"
                      ? "Установить шейдеры"
                      : detailTab === "datapacks"
                        ? "Установить датапаки"
                        : isServer
                          ? "Установить плагины"
                          : "Установить моды"}
                </button>
              </div>
            </div>

            <div className="obsidian-panel rounded-2xl divide-y divide-white/[0.06] overflow-hidden">
              {(resourcesQuery.data ?? []).length === 0 ? (
                <div className="py-14 text-center space-y-3">
                  <div className="text-xs text-zinc-400">
                    Здесь пока ничего не установлено.
                  </div>
                  <button
                    type="button"
                    onClick={() => setStoreTabOpen(detailTab)}
                    className="btn-luminous px-5 py-2 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {detailTab === "resourcepacks"
                      ? "Установить ресурспаки"
                      : detailTab === "shaderpacks"
                        ? "Установить шейдеры"
                        : detailTab === "datapacks"
                          ? "Установить датапаки"
                          : "Установить моды"}
                  </button>
                </div>
              ) : (
                resourcePager.items.map((res) => {
                  const shaLower = res.sha1?.toLowerCase() ?? "";
                  const mr = modrinthBySha[shaLower];
                  const upd = modUpdatesBySha[shaLower];
                  const displayName = mr?.title || res.name;
                  const shortDesc =
                    mr?.description?.trim() || res.description?.trim() || "";
                  return (
                    <div
                      key={res.path.replace(/\.disabled$/i, "")}
                      onClick={() => {
                        if (mr) openResourceProject(res, detailTab);
                      }}
                      style={
                        upd
                          ? {
                              backgroundColor: "rgba(var(--accent-rgb), 0.08)",
                              boxShadow:
                                "inset 3px 0 0 var(--accent-400)",
                            }
                          : undefined
                      }
                      className={`flex items-center justify-between gap-4 px-4 py-3 transition ${
                        mr ? "hover:bg-white/[0.03] cursor-pointer" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ResourceIcon
                          name={displayName}
                          iconUrl={mr?.iconUrl}
                          iconDataUrl={res.iconDataUrl}
                          size={42}
                          className={res.enabled ? "" : "opacity-45 grayscale"}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-semibold truncate ${
                                res.enabled
                                  ? "text-zinc-100"
                                  : "text-zinc-500 line-through"
                              }`}
                            >
                              {displayName}
                            </span>
                            {res.version && (
                              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-400">
                                {res.version}
                              </span>
                            )}
                            {upd && (
                              <span className="glow-pill glow-pill-accent !py-0 !px-2 !text-[10px] font-mono">
                                → {upd.latestVersionNumber}
                              </span>
                            )}
                            {mr && (
                              <ExternalLink className="w-3 h-3 text-zinc-500 shrink-0" />
                            )}
                          </div>
                          {shortDesc ? (
                            <p className="text-xs text-zinc-400 truncate max-w-2xl">
                              {shortDesc}
                            </p>
                          ) : (
                            <div className="text-[11px] font-mono text-zinc-500 truncate">
                              {res.fileName} • {(res.sizeBytes / 1024).toFixed(0)} KB
                            </div>
                          )}
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-3 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {upd && (
                          <button
                            type="button"
                            disabled={updatingSingleModSha === shaLower}
                            onClick={() => handleUpdateSingleMod(upd)}
                            className="btn-luminous px-3 py-1 text-[11px]"
                          >
                            {updatingSingleModSha === shaLower ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            Обновить
                          </button>
                        )}
                        <Switch
                          checked={res.enabled}
                          onChange={async (nextEnabled) => {
                            const prevPath = res.path;
                            const nextPath = nextEnabled
                              ? prevPath.replace(/\.disabled$/i, "")
                              : prevPath.endsWith(".disabled")
                                ? prevPath
                                : `${prevPath}.disabled`;
                            queryClient.setQueriesData<(typeof res)[]>(
                              { queryKey: ["instance-resources", selectedId] },
                              (old) =>
                                old?.map((item) =>
                                  item.path === prevPath
                                    ? { ...item, enabled: nextEnabled, path: nextPath }
                                    : item
                                )
                            );
                            try {
                              await api.toggleResourceEnabled(prevPath);
                            } catch (e) {
                              showToast("error", formatError(e));
                            } finally {
                              queryClient.invalidateQueries({
                                queryKey: ["instance-resources", selectedId],
                              });
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteInstanceResource(res.path);
                            queryClient.invalidateQueries({
                              queryKey: ["instance-resources", selectedId],
                            });
                          }}
                          className="p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-red-400 cursor-pointer"
                          title="Удалить"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <Pagination
              page={resourcePager.page}
              totalPages={resourcePager.totalPages}
              onChange={resourcePager.setPage}
            />
          </div>
        ))}

      {/* Worlds */}
      {detailTab === "worlds" && (
        <div className="space-y-3">
          {(worldsQuery.data ?? []).length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 py-12 text-center text-xs text-zinc-500">
              Сохранённых миров пока нет.
            </div>
          ) : (
            worldsPager.items.map((w) => (
              <div
                key={w.folderName}
                className="flex items-center justify-between gap-4 p-4 rounded-2xl border border-zinc-800 bg-zinc-900/50"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  {w.iconDataUrl ? (
                    <img
                      src={w.iconDataUrl}
                      alt={w.folderName}
                      className="w-12 h-12 rounded-xl object-cover bg-zinc-800"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-zinc-800 flex items-center justify-center text-zinc-500 text-xs font-mono">
                      MC
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-zinc-100 truncate">
                      {w.folderName}
                    </div>
                    <div className="text-xs text-zinc-500">
                      {(w.sizeBytes / (1024 * 1024)).toFixed(1)} MB • Датапаков: {w.datapacks.length}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      try {
                        const zip = await api.backupInstanceWorld(inst.id, w.folderName);
                        showToast("success", `Бэкап создан: ${zip}`);
                      } catch (e) {
                        showToast("error", formatError(e));
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 text-xs font-medium cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Бэкап ZIP
                  </button>
                  <button
                    onClick={() => setWorldToDelete(w.folderName)}
                    className="p-2 rounded-lg border border-zinc-800 text-zinc-400 hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
          <Pagination
            page={worldsPager.page}
            totalPages={worldsPager.totalPages}
            onChange={worldsPager.setPage}
          />
        </div>
      )}

      {/* Screenshots */}
      {detailTab === "screenshots" && (
        <div className="space-y-2">
          {(screenshotsQuery.data ?? []).length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 py-12 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
              <ImageIcon className="w-6 h-6 text-zinc-600" />
              Скриншотов пока нет (нажимайте F2 в игре).
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {screenshotsPager.items.map((shot, idx) => (
                <div
                  key={shot.path}
                  className="group obsidian-panel rounded-2xl overflow-hidden hover:border-white/20 transition"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIdx(
                        (screenshotsPager.page - 1) * INSTANCE_PAGE_SIZE + idx
                      )
                    }
                    className="w-full block overflow-hidden cursor-pointer"
                  >
                    <img
                      src={shot.dataUrl}
                      alt={shot.fileName}
                      className="w-full h-44 object-cover group-hover:scale-105 transition duration-300"
                    />
                  </button>
                  <div className="px-3 py-2 flex items-center justify-between text-xs">
                    <span className="font-mono text-zinc-300 truncate">
                      {shot.fileName}
                    </span>
                    <button
                      onClick={() => api.openPathInExplorer(shot.path)}
                      className="hover:underline shrink-0 cursor-pointer"
                      style={{ color: "var(--accent-400)" }}
                    >
                      Открыть
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Pagination
            page={screenshotsPager.page}
            totalPages={screenshotsPager.totalPages}
            onChange={screenshotsPager.setPage}
          />
        </div>
      )}

      {/* Portaled Screenshot Lightbox (above all UI, Prev/Next + Zoom) */}
      {lightboxIdx !== null && (screenshotsQuery.data?.length ?? 0) > 0 && (
        <ScreenshotLightbox
          images={(screenshotsQuery.data ?? []).map((s) => ({
            url: s.dataUrl,
            title: s.fileName,
          }))}
          index={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      {/* Configs editor */}
      {detailTab === "configs" && (
        <div className="space-y-4">
          {isServer && serverProps && (
            <div className="obsidian-panel rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-white">
                    Настройки сервера (server.properties)
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Основные параметры Minecraft-сервера
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await api.writeServerProperties(inst.id, serverProps);
                      showToast("success", "server.properties сохранён");
                    } catch (err) {
                      showToast("error", formatError(err));
                    }
                  }}
                  className="btn-luminous px-4 py-2 text-xs"
                >
                  <Save className="w-3.5 h-3.5" />
                  Сохранить server.properties
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {[
                  { key: "server-port", label: "Порт (server-port)" },
                  { key: "max-players", label: "Макс. игроков" },
                  { key: "motd", label: "Описание (MOTD)" },
                  { key: "difficulty", label: "Сложность (easy/normal/hard)" },
                  { key: "online-mode", label: "Лицензия (true/false)" },
                  { key: "pvp", label: "PvP (true/false)" },
                ].map((field) => (
                  <div key={field.key}>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      {field.label}
                    </label>
                    <input
                      value={serverProps[field.key] ?? ""}
                      onChange={(e) =>
                        setServerProps({
                          ...serverProps,
                          [field.key]: e.target.value,
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-white/10 bg-black/50 text-xs font-mono text-white outline-none focus:border-white/25"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-1 max-h-[460px] overflow-y-auto">
              <div className="text-xs font-semibold text-zinc-400 px-2 pb-1">
                Файлы config/
              </div>
              {(configsQuery.data ?? []).length === 0 ? (
                <div className="text-xs text-zinc-500 px-2 py-4">
                  Конфиги появятся после первого запуска игры с модами.
                </div>
              ) : (
                configsPager.items.map((rel) => (
                  <button
                    key={rel}
                    onClick={async () => {
                      setSelectedConfig(rel);
                      const content = await api.readInstanceConfig(inst.id, rel);
                      setConfigContent(content);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-mono truncate cursor-pointer ${
                      selectedConfig === rel
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "text-zinc-400 hover:bg-zinc-800"
                    }`}
                  >
                    {rel}
                  </button>
                ))
              )}
            </div>
            <Pagination
              page={configsPager.page}
              totalPages={configsPager.totalPages}
              onChange={configsPager.setPage}
            />
          </div>

          <div className="md:col-span-2 obsidian-panel rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono text-zinc-300">
                {selectedConfig || "Выберите файл слева"}
              </span>
              {selectedConfig && (
                <button
                  onClick={async () => {
                    await api.writeInstanceConfig(
                      inst.id,
                      selectedConfig,
                      configContent
                    );
                    showToast("success", "Конфиг сохранён");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Сохранить
                </button>
              )}
            </div>
            <textarea
              value={configContent}
              onChange={(e) => setConfigContent(e.target.value)}
              disabled={!selectedConfig}
              rows={18}
              className="w-full flex-1 rounded-xl bg-zinc-950 border border-zinc-800 p-3 font-mono text-xs text-zinc-200 focus:outline-none focus:border-emerald-500"
            />
          </div>
          </div>
        </div>
      )}

      {/* Console + Diagnostics + Live Resource Monitor */}
      {detailTab === "console" && (
        <div className="space-y-3">
          <ProcessMonitorBar
            instanceId={inst.id}
            running={busy}
            maxMemoryMb={inst.maxMemoryMb}
          />

          {/* Smart opt-in suggestion for Mod Bisect after crash (never runs automatically) */}
          {!isServer &&
            st === "crashed" &&
            (overviewModsQuery.data ?? []).filter((m) => m.enabled).length >= 2 && (
              <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-amber-100">
                  <strong className="text-amber-300">Сборка крашнулась.</strong>{" "}
                  Хотите запустить пошаговый поиск сломанного мода (Mod Bisect)? Лаунчер ничего не отключит без вашего подтверждения.
                </div>
                <button
                  type="button"
                  onClick={() => setBisectOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400 text-zinc-950 hover:bg-amber-300 text-xs font-bold transition cursor-pointer shrink-0"
                >
                  <Bug className="w-3.5 h-3.5" />
                  Найти виновный мод
                </button>
              </div>
            )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleAnalyzeCrash}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 text-xs font-semibold cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Анализировать краш
            </button>
            <button
              disabled={uploadingLogs}
              onClick={handleUploadMcLogs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 text-xs font-semibold cursor-pointer"
            >
              {uploadingLogs ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Share2 className="w-3.5 h-3.5" />
              )}
              Загрузить на mclo.gs
            </button>
          </div>

          {crashAnalysis && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs space-y-1">
              <div className="font-bold text-amber-200">{crashAnalysis.title}</div>
              <div className="text-zinc-300">{crashAnalysis.cause}</div>
              <div className="text-emerald-300 font-medium">
                Решение: {crashAnalysis.suggestion}
              </div>
            </div>
          )}

          <LogConsole instanceId={inst.id} />

          {/* Interactive server console command input (4.5) */}
          {isServer && (
            <div className="space-y-3">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const cmd = serverCmd.trim();
                  if (!cmd) return;
                  try {
                    await api.sendServerCommand(inst.id, cmd);
                    setServerCmd("");
                  } catch (err) {
                    showToast("error", formatError(err));
                  }
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={serverCmd}
                  onChange={(e) => setServerCmd(e.target.value)}
                  disabled={!busy}
                  placeholder={
                    busy
                      ? "Введите команду сервера (например: op Nick, say Привет, stop)..."
                      : "Запустите сервер, чтобы отправлять команды"
                  }
                  className="flex-1 px-4 py-2.5 rounded-2xl border border-white/10 bg-black/60 text-xs font-mono text-white placeholder:text-zinc-500 outline-none focus:border-white/25 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!busy || !serverCmd.trim()}
                  className="btn-luminous px-4 py-2.5 text-xs disabled:opacity-40"
                >
                  Отправить
                </button>
                <button
                  type="button"
                  disabled={!busy}
                  onClick={() =>
                    api
                      .sendServerCommand(inst.id, "stop")
                      .catch((err) => showToast("error", formatError(err)))
                  }
                  className="px-3.5 py-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-semibold text-amber-200 cursor-pointer disabled:opacity-40"
                >
                  stop
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* Settings */}
      {detailTab === "settings" && (
        <div className="w-full space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {/* Left column: General + Window & Quick Play */}
            <div className="space-y-4">
              <section className="obsidian-panel rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Основные
                  </h3>
                  <span className="text-[11px] font-mono text-zinc-500">
                    {inst.id}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      {t.createModal.name}
                    </label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      {t.createModal.group}
                    </label>
                    <input
                      value={groupName}
                      onChange={(e) => setGroupName(e.target.value)}
                      placeholder="Например: Modpacks"
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Версия Minecraft
                    </label>
                    <input
                      value={mcVersion}
                      onChange={(e) => setMcVersion(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Модлоадер
                    </label>
                    <CustomSelect
                      value={loaderType}
                      onChange={setLoaderType}
                      options={[
                        { value: "vanilla", label: "Vanilla" },
                        { value: "fabric", label: "Fabric" },
                        { value: "quilt", label: "Quilt" },
                        { value: "forge", label: "Forge" },
                        { value: "neoforge", label: "NeoForge" },
                        { value: "liteloader", label: "LiteLoader" },
                        { value: "paper", label: "Paper (Server)" },
                        { value: "purpur", label: "Purpur (Server)" },
                        { value: "vanilla-server", label: "Vanilla Server" },
                      ]}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Версия лоадера
                    </label>
                    <input
                      value={loaderVersion}
                      onChange={(e) => setLoaderVersion(e.target.value)}
                      placeholder="Авто (последняя)"
                      className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                </div>
              </section>

              <section className="obsidian-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Окно и Quick Play
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {[
                      { w: "1280", h: "720", label: "HD" },
                      { w: "1920", h: "1080", label: "FHD" },
                      { w: "2560", h: "1440", label: "2K" },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setWinWidth(preset.w);
                          setWinHeight(preset.h);
                        }}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-mono border transition cursor-pointer ${
                          winWidth === preset.w && winHeight === preset.h
                            ? "border-[var(--accent-500)] text-[var(--accent-400)] bg-white/[0.06]"
                            : "border-white/10 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">Width</label>
                    <input
                      type="number"
                      value={winWidth}
                      onChange={(e) => setWinWidth(e.target.value)}
                      placeholder="1280"
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">Height</label>
                    <input
                      type="number"
                      value={winHeight}
                      onChange={(e) => setWinHeight(e.target.value)}
                      placeholder="720"
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                </div>

                <div className="rounded-xl bg-black/30 border border-white/[0.06] px-3.5 py-2.5">
                  <Switch
                    checked={fullscreen}
                    onChange={setFullscreen}
                    label={t.detail.fullscreen}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/[0.06]">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">
                      Quick Play (автозаход)
                    </label>
                    <CustomSelect
                      value={quickPlayType}
                      onChange={setQuickPlayType}
                      options={[
                        { value: "", label: "Выключено" },
                        { value: "singleplayer", label: "Одиночный мир" },
                        { value: "multiplayer", label: "Сервер (IP:порт)" },
                      ]}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">
                      Цель Quick Play
                    </label>
                    <input
                      value={quickPlayTarget}
                      onChange={(e) => setQuickPlayTarget(e.target.value)}
                      disabled={!quickPlayType}
                      placeholder="Папка мира или mc.server.net"
                      className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] disabled:opacity-45 transition"
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* Right column: Java & RAM + Launch Hooks */}
            <div className="space-y-4">
              <section className="obsidian-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Java и память (RAM)
                  </h3>
                  {!useGlobalMemory && (
                    <div className="flex items-center gap-1.5">
                      {[2048, 4096, 6144, 8192, 12288].map((mb) => (
                        <button
                          key={mb}
                          type="button"
                          onClick={() => setMaxMem(mb)}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-mono border transition cursor-pointer ${
                            maxMem === mb
                              ? "border-[var(--accent-500)] text-[var(--accent-400)] bg-white/[0.06]"
                              : "border-white/10 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                          }`}
                        >
                          {mb / 1024}G
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Java Runtime
                    </label>
                    <CustomSelect
                      value={javaPath}
                      onChange={setJavaPath}
                      options={[
                        { value: "", label: t.detail.javaAuto },
                        ...(javaQuery.data ?? []).map((rt) => ({
                          value: rt.path,
                          label: `Java ${rt.majorVersion} (${rt.fullVersion})`,
                          sublabel: rt.path,
                        })),
                      ]}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Пресет GC-флагов
                    </label>
                    <CustomSelect
                      value={jvmPreset}
                      onChange={setJvmPreset}
                      options={[
                        { value: "inherit", label: "Как в глобальных настройках" },
                        { value: "default", label: "По умолчанию" },
                        { value: "aikar", label: "Aikar's Flags" },
                        { value: "zgc", label: "Generational ZGC (Java 21+)" },
                        { value: "shenandoah", label: "Shenandoah GC" },
                        { value: "g1gc", label: "Оптимизированный G1GC" },
                      ]}
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-black/30 border border-white/[0.06] px-3.5 py-2.5">
                    <Switch
                      checked={useGlobalMemory}
                      onChange={setUseGlobalMemory}
                      label="Использовать глобальную RAM"
                    />
                  </div>
                  <div className="rounded-xl bg-black/30 border border-white/[0.06] px-3.5 py-2.5">
                    <Switch
                      checked={useGlobalJvmArgs}
                      onChange={setUseGlobalJvmArgs}
                      label="Добавлять глобальные JVM-флаги"
                    />
                  </div>
                </div>

                <div
                  className={`grid grid-cols-1 sm:grid-cols-2 gap-4 transition-opacity ${
                    useGlobalMemory ? "opacity-40 pointer-events-none" : ""
                  }`}
                >
                  <div>
                    <div className="flex justify-between text-xs mb-1.5">
                      <span className="text-zinc-400">Min RAM (-Xms)</span>
                      <span className="font-mono text-zinc-200">{minMem} MB</span>
                    </div>
                    <input
                      type="range"
                      min={256}
                      max={4096}
                      step={256}
                      value={minMem}
                      onChange={(e) => setMinMem(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs mb-1.5">
                      <span className="text-zinc-400">Max RAM (-Xmx)</span>
                      <span className="font-mono" style={{ color: "var(--accent-400)" }}>
                        {maxMem} MB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1024}
                      max={16384}
                      step={512}
                      value={maxMem}
                      onChange={(e) => setMaxMem(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    {t.detail.jvmArgs}
                  </label>
                  <input
                    value={jvmArgsText}
                    onChange={(e) => setJvmArgsText(e.target.value)}
                    placeholder="-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions"
                    className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                  />
                </div>
              </section>

              <section className="obsidian-panel rounded-2xl p-5 space-y-4">
                <div className="border-b border-white/[0.06] pb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Команды запуска
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">
                      Pre-launch команда
                    </label>
                    <input
                      value={preLaunchCmd}
                      onChange={(e) => setPreLaunchCmd(e.target.value)}
                      placeholder="Команда перед запуском"
                      className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1.5">
                      Post-exit команда
                    </label>
                    <input
                      value={postExitCmd}
                      onChange={(e) => setPostExitCmd(e.target.value)}
                      placeholder="Команда после выхода"
                      className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-zinc-100 focus:outline-none focus:border-[var(--accent-500)] transition"
                    />
                  </div>
                </div>
              </section>
            </div>
          </div>

          {/* Bottom Action Bar */}
          <div className="obsidian-panel rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const cloned = await api.cloneInstance(
                      inst.id,
                      `${inst.name} (Копия)`,
                      false,
                      true
                    );
                    await queryClient.invalidateQueries({ queryKey: ["instances"] });
                    showToast("success", `Клон создан: ${cloned.name}`);
                  } catch (e) {
                    showToast("error", formatError(e));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10 text-xs font-medium transition cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Клонировать
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const safeExportName =
                      inst.name
                        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
                        .trim() || inst.id;
                    const out = await api.exportModpackMrpack(
                      inst.id,
                      `${inst.dirPath}/${safeExportName}.mrpack`
                    );
                    showToast("success", `Экспортировано: ${out}`);
                  } catch (e) {
                    showToast("error", formatError(e));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10 text-xs font-medium transition cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                Экспорт .mrpack
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="glow-pill glow-pill-red !py-2 !px-3.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t.detail.deleteInstance}
              </button>
            </div>

            <button
              type="button"
              onClick={() => updateMutation.mutate()}
              disabled={updateMutation.isPending}
              className="btn-luminous px-6 py-2.5 text-xs"
            >
              <Save className="w-3.5 h-3.5" />
              {t.detail.save}
            </button>
          </div>
        </div>
      )}

      <ModSnapshotsModal
        open={snapshotsOpen}
        instanceId={inst.id}
        onClose={() => setSnapshotsOpen(false)}
      />

      <ModBisectModal
        open={bisectOpen}
        instanceId={inst.id}
        mods={overviewModsQuery.data ?? []}
        onClose={() => setBisectOpen(false)}
      />

      <ConfirmModal
        open={confirmDeleteOpen}
        title="Удалить инстанс?"
        description={t.instances.deleteConfirm}
        confirmLabel="Удалить"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          deleteMutation.mutate();
        }}
      />

      <ConfirmModal
        open={Boolean(worldToDelete)}
        title={`Удалить мир «${worldToDelete ?? ""}»?`}
        description="Папка мира будет удалена безвозвратно. Рекомендуется сначала создать ZIP-бэкап."
        confirmLabel="Удалить мир"
        onCancel={() => setWorldToDelete(null)}
        onConfirm={async () => {
          if (!worldToDelete) return;
          const folder = worldToDelete;
          setWorldToDelete(null);
          await api.deleteInstanceWorld(inst.id, folder);
          queryClient.invalidateQueries({
            queryKey: ["instance-worlds", selectedId],
          });
          showToast("success", `Мир «${folder}» удалён`);
        }}
      />
    </div>
  );
}
