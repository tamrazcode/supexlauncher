import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  FolderOpen,
  Play,
  Save,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";
import { LogConsole } from "../components/LogConsole";

export function InstanceDetailPage() {
  const selectedId = useAppStore((s) => s.selectedInstanceId);
  const detailTab = useAppStore((s) => s.detailTab);
  const setDetailTab = useAppStore((s) => s.setDetailTab);
  const setPage = useAppStore((s) => s.setPage);
  const statuses = useAppStore((s) => s.statuses);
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

  const [name, setName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [javaPath, setJavaPath] = useState("");
  const [minMem, setMinMem] = useState(512);
  const [maxMem, setMaxMem] = useState(4096);
  const [jvmArgsText, setJvmArgsText] = useState("");
  const [winWidth, setWinWidth] = useState("");
  const [winHeight, setWinHeight] = useState("");
  const [fullscreen, setFullscreen] = useState(false);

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
              <span className="capitalize">{inst.loaderType}</span>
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
      <div className="flex items-center gap-1 border-b border-zinc-800">
        {(
          [
            { id: "overview", label: t.detail.overview },
            { id: "console", label: t.detail.console },
            { id: "settings", label: t.detail.settings },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setDetailTab(tab.id)}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
              detailTab === tab.id
                ? "border-emerald-500 text-emerald-300"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      {detailTab === "overview" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
            <div className="text-xs text-zinc-500">Версия</div>
            <div className="text-lg font-mono font-bold text-zinc-100">
              {inst.mcVersion}
            </div>
            <div className="text-xs text-zinc-400 capitalize">
              Loader: {inst.loaderType}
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

      {detailTab === "console" && <LogConsole instanceId={inst.id} />}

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

          <div className="flex items-center justify-between pt-4 border-t border-zinc-800">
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
