import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Share2,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore, type DetailTabId } from "../stores/appStore";
import { getDict } from "../i18n";
import { LogConsole } from "../components/LogConsole";
import type { CrashAnalysis, ResourceKind } from "../lib/types";

export function InstanceDetailPage() {
  const selectedId = useAppStore((s) => s.selectedInstanceId);
  const detailTab = useAppStore((s) => s.detailTab);
  const setDetailTab = useAppStore((s) => s.setDetailTab);
  const setPage = useAppStore((s) => s.setPage);
  const statuses = useAppStore((s) => s.statuses);
  const logs = useAppStore((s) => (selectedId ? s.logs[selectedId] ?? [] : []));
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

  const inst = instanceQuery.data;

  // Settings state
  const [name, setName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [javaPath, setJavaPath] = useState("");
  const [minMem, setMinMem] = useState(512);
  const [maxMem, setMaxMem] = useState(4096);
  const [jvmArgsText, setJvmArgsText] = useState("");
  const [winWidth, setWinWidth] = useState("");
  const [winHeight, setWinHeight] = useState("");
  const [fullscreen, setFullscreen] = useState(false);

  // Diagnostics state
  const [crashAnalysis, setCrashAnalysis] = useState<CrashAnalysis | null>(null);
  const [uploadingLogs, setUploadingLogs] = useState(false);
  const [updatingMods, setUpdatingMods] = useState(false);

  // Config editor state
  const [selectedConfig, setSelectedConfig] = useState<string>("");
  const [configContent, setConfigContent] = useState<string>("");

  useEffect(() => {
    if (inst) {
      setName(inst.name);
      setGroupName(inst.groupName ?? "");
      setJavaPath(inst.javaPath ?? "");
      setMinMem(inst.minMemoryMb ?? 512);
      setMaxMem(inst.maxMemoryMb ?? 4096);
      setJvmArgsText(inst.jvmArgs.join(" "));
      setWinWidth(inst.windowWidth ? String(inst.windowWidth) : "");
      setWinHeight(inst.windowHeight ? String(inst.windowHeight) : "");
      setFullscreen(inst.fullscreen);
    }
  }, [inst]);

  const activeResourceKind: ResourceKind | null =
    detailTab === "mods"
      ? "mod"
      : detailTab === "resourcepacks"
        ? "resourcepack"
        : detailTab === "shaderpacks"
          ? "shaderpack"
          : null;

  const resourcesQuery = useQuery({
    queryKey: ["instance-resources", selectedId, activeResourceKind],
    queryFn: () =>
      selectedId && activeResourceKind
        ? api.listInstanceResources(selectedId, activeResourceKind)
        : [],
    enabled: Boolean(selectedId && activeResourceKind),
  });

  const worldsQuery = useQuery({
    queryKey: ["instance-worlds", selectedId],
    queryFn: () => (selectedId ? api.listInstanceWorlds(selectedId) : []),
    enabled: Boolean(selectedId && detailTab === "worlds"),
  });

  const screenshotsQuery = useQuery({
    queryKey: ["instance-screenshots", selectedId],
    queryFn: () => (selectedId ? api.listInstanceScreenshots(selectedId) : []),
    enabled: Boolean(selectedId && detailTab === "screenshots"),
  });

  const configsQuery = useQuery({
    queryKey: ["instance-configs", selectedId],
    queryFn: () => (selectedId ? api.listInstanceConfigs(selectedId) : []),
    enabled: Boolean(selectedId && detailTab === "configs"),
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!inst) throw new Error("No instance");
      return api.updateInstance({
        id: inst.id,
        name: name.trim(),
        groupName: groupName.trim(),
        javaPath: javaPath || undefined,
        clearJavaPath: javaPath === "",
        minMemoryMb: minMem,
        maxMemoryMb: maxMem,
        jvmArgs: jvmArgsText
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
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

  const st = statuses[inst.id]?.status;
  const busy =
    st === "preparing" ||
    st === "downloading" ||
    st === "launching" ||
    st === "running";

  const handleLaunch = async () => {
    try {
      setDetailTab("console");
      await api.launchInstance(inst.id);
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const handleKill = async () => {
    try {
      await api.killInstance(inst.id);
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const handleUpdateAllMods = async () => {
    setUpdatingMods(true);
    try {
      const report = await api.updateInstanceMods(inst.id);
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
      await navigator.clipboard.writeText(res.url).catch(() => {});
      showToast("success", `Ссылка скопирована: ${res.url}`);
    } catch (e) {
      showToast("error", formatError(e));
    } finally {
      setUploadingLogs(false);
    }
  };

  const tabs: { id: DetailTabId; label: string }[] = [
    { id: "overview", label: t.detail.overview },
    { id: "mods", label: "Моды" },
    { id: "resourcepacks", label: "Ресурспаки" },
    { id: "shaderpacks", label: "Шейдеры" },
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
            className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-zinc-100">{inst.name}</h1>
            <div className="flex items-center gap-2 text-xs text-zinc-400 mt-0.5">
              <span className="font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-200">
                Minecraft {inst.mcVersion}
              </span>
              <span className="capitalize">
                {inst.loaderType}
                {inst.loaderVersion ? ` ${inst.loaderVersion}` : ""}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => api.openPathInExplorer(inst.dirPath)}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 text-xs font-medium transition cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            {t.instances.openFolder}
          </button>

          {busy ? (
            <button
              onClick={handleKill}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500/15 border border-red-500/40 text-red-300 hover:bg-red-500/25 text-sm font-semibold transition cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              {t.instances.stop}
            </button>
          ) : (
            <button
              onClick={handleLaunch}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-sm font-semibold transition cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {t.instances.play}
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-zinc-800 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setDetailTab(tab.id)}
            className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition cursor-pointer ${
              detailTab === tab.id
                ? "border-emerald-500 text-emerald-300"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Overview */}
      {detailTab === "overview" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
            <div className="text-xs text-zinc-500">Версия и загрузчик</div>
            <div className="text-lg font-mono font-bold text-zinc-100">
              {inst.mcVersion}
            </div>
            <div className="text-xs text-zinc-400 capitalize">
              {inst.loaderType} {inst.loaderVersion ?? ""}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
            <div className="text-xs text-zinc-500">Память JVM</div>
            <div className="text-lg font-mono font-bold text-emerald-300">
              {inst.minMemoryMb ?? 512} – {inst.maxMemoryMb ?? 4096} MB
            </div>
            <div className="text-xs text-zinc-400 truncate">
              Java: {inst.javaPath ?? t.detail.javaAuto}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
            <div className="text-xs text-zinc-500">Директория</div>
            <div className="text-xs font-mono text-zinc-300 break-all">
              {inst.dirPath}
            </div>
            <button
              onClick={() => setDetailTab("console")}
              className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:text-emerald-300 pt-1 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              {t.detail.console}
            </button>
          </div>
        </div>
      )}

      {/* Mods / Resourcepacks / Shaderpacks */}
      {activeResourceKind && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-zinc-400">
              Всего установлено: {resourcesQuery.data?.length ?? 0}
            </span>
            <div className="flex items-center gap-2">
              {detailTab === "mods" && (
                <button
                  disabled={updatingMods}
                  onClick={handleUpdateAllMods}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 text-xs font-semibold cursor-pointer"
                >
                  {updatingMods ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Обновить все моды (Modrinth)
                </button>
              )}
              <button
                onClick={() => setPage("marketplace")}
                className="px-3 py-1.5 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold cursor-pointer"
              >
                + Установить из Маркетплейса
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 divide-y divide-zinc-800/80 overflow-hidden">
            {(resourcesQuery.data ?? []).length === 0 ? (
              <div className="py-12 text-center text-xs text-zinc-500">
                Здесь пока пусто. Установите контент из Маркетплейса или положите файлы в папку инстанса.
              </div>
            ) : (
              (resourcesQuery.data ?? []).map((res) => (
                <div
                  key={res.path}
                  className="flex items-center justify-between gap-4 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-medium truncate ${
                          res.enabled ? "text-zinc-100" : "text-zinc-500 line-through"
                        }`}
                      >
                        {res.name}
                      </span>
                      {res.version && (
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                          {res.version}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      {res.fileName} • {(res.sizeBytes / 1024).toFixed(0)} KB
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        await api.toggleResourceEnabled(res.path);
                        queryClient.invalidateQueries({
                          queryKey: ["instance-resources", selectedId],
                        });
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                        res.enabled
                          ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                          : "border-zinc-700 bg-zinc-900 text-zinc-400"
                      }`}
                    >
                      {res.enabled ? "Вкл" : "Выкл"}
                    </button>
                    <button
                      onClick={async () => {
                        await api.deleteInstanceResource(res.path);
                        queryClient.invalidateQueries({
                          queryKey: ["instance-resources", selectedId],
                        });
                      }}
                      className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Worlds */}
      {detailTab === "worlds" && (
        <div className="space-y-3">
          {(worldsQuery.data ?? []).length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 py-12 text-center text-xs text-zinc-500">
              Сохранённых миров пока нет.
            </div>
          ) : (
            (worldsQuery.data ?? []).map((w) => (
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
                    onClick={async () => {
                      if (window.confirm(`Удалить мир «${w.folderName}»?`)) {
                        await api.deleteInstanceWorld(inst.id, w.folderName);
                        queryClient.invalidateQueries({
                          queryKey: ["instance-worlds", selectedId],
                        });
                      }
                    }}
                    className="p-2 rounded-lg border border-zinc-800 text-zinc-400 hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Screenshots */}
      {detailTab === "screenshots" && (
        <div>
          {(screenshotsQuery.data ?? []).length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 py-12 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
              <ImageIcon className="w-6 h-6 text-zinc-600" />
              Скриншотов пока нет (нажимайте F2 в игре).
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {(screenshotsQuery.data ?? []).map((shot) => (
                <div
                  key={shot.path}
                  className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden"
                >
                  <img
                    src={shot.dataUrl}
                    alt={shot.fileName}
                    className="w-full h-44 object-cover"
                  />
                  <div className="px-3 py-2 flex items-center justify-between text-xs">
                    <span className="font-mono text-zinc-300 truncate">
                      {shot.fileName}
                    </span>
                    <button
                      onClick={() => api.openPathInExplorer(shot.path)}
                      className="text-emerald-400 hover:text-emerald-300 shrink-0 cursor-pointer"
                    >
                      Открыть
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Configs editor */}
      {detailTab === "configs" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-1 max-h-[460px] overflow-y-auto">
            <div className="text-xs font-semibold text-zinc-400 px-2 pb-1">
              Файлы config/
            </div>
            {(configsQuery.data ?? []).length === 0 ? (
              <div className="text-xs text-zinc-500 px-2 py-4">
                Конфиги появятся после первого запуска игры с модами.
              </div>
            ) : (
              (configsQuery.data ?? []).map((rel) => (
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

          <div className="md:col-span-2 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 flex flex-col gap-3">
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
      )}

      {/* Console + Diagnostics */}
      {detailTab === "console" && (
        <div className="space-y-3">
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
        </div>
      )}

      {/* Settings */}
      {detailTab === "settings" && (
        <div className="max-w-2xl space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                {t.createModal.name}
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                {t.createModal.group}
              </label>
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Java Runtime
            </label>
            <select
              value={javaPath}
              onChange={(e) => setJavaPath(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-emerald-500"
            >
              <option value="">{t.detail.javaAuto}</option>
              {(javaQuery.data ?? []).map((rt) => (
                <option key={rt.id} value={rt.path}>
                  Java {rt.majorVersion} ({rt.fullVersion}) — {rt.vendor ?? "JDK"} [{rt.path}]
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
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
                className="w-full accent-emerald-500"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-400">Max RAM (-Xmx)</span>
                <span className="font-mono text-emerald-300">{maxMem} MB</span>
              </div>
              <input
                type="range"
                min={1024}
                max={16384}
                step={512}
                value={maxMem}
                onChange={(e) => setMaxMem(Number(e.target.value))}
                className="w-full accent-emerald-500"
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
              className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Width</label>
              <input
                type="number"
                value={winWidth}
                onChange={(e) => setWinWidth(e.target.value)}
                placeholder="1280"
                className="w-full px-3 py-2 text-sm rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Height</label>
              <input
                type="number"
                value={winHeight}
                onChange={(e) => setWinHeight(e.target.value)}
                placeholder="720"
                className="w-full px-3 py-2 text-sm rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-300 pb-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={fullscreen}
                onChange={(e) => setFullscreen(e.target.checked)}
                className="accent-emerald-500"
              />
              {t.detail.fullscreen}
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-zinc-800">
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (window.confirm(t.instances.deleteConfirm)) {
                    deleteMutation.mutate();
                  }
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20 text-xs font-medium transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t.detail.deleteInstance}
              </button>
              <button
                onClick={async () => {
                  try {
                    const out = await api.exportModpackMrpack(
                      inst.id,
                      `${inst.dirPath}/${inst.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.mrpack`
                    );
                    showToast("success", `Экспортировано: ${out}`);
                  } catch (e) {
                    showToast("error", formatError(e));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 text-xs font-medium cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                Экспорт .mrpack
              </button>
            </div>

            <button
              onClick={() => updateMutation.mutate()}
              disabled={updateMutation.isPending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {t.detail.save}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
