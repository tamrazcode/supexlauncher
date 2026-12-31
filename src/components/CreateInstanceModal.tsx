import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, Search, X } from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";
import { CustomSelect } from "./ui/CustomSelect";
import { InstanceIconPicker } from "./InstanceIconPicker";

export function CreateInstanceModal() {
  const open = useAppStore((s) => s.createModalOpen);
  const setOpen = useAppStore((s) => s.setCreateModalOpen);
  const locale = useAppStore((s) => s.locale);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const [name, setName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [iconPath, setIconPath] = useState<string | null>("preset:emerald");
  const [iconDataUrl, setIconDataUrl] = useState<string | null>(null);
  const [versionFilter, setVersionFilter] = useState<string>("release");
  const [versionSearch, setVersionSearch] = useState("");
  const [selectedVersion, setSelectedVersion] = useState<string>("");
  const [loaderType, setLoaderType] = useState<string>("vanilla");
  const [loaderVersion, setLoaderVersion] = useState<string>("");
  const [maxMemoryMb, setMaxMemoryMb] = useState<number>(4096);

  const manifestQuery = useQuery({
    queryKey: ["mc-versions"],
    queryFn: () => api.fetchMcVersions(false),
    enabled: open,
    staleTime: 10 * 60 * 1000,
  });

  const versions = useMemo(() => {
    const all = manifestQuery.data?.versions ?? [];
    const q = versionSearch.trim().toLowerCase();
    return all.filter((v) => {
      if (versionFilter !== "all" && v.type !== versionFilter) return false;
      if (q && !v.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [manifestQuery.data, versionFilter, versionSearch]);

  const effectiveVersion =
    selectedVersion || manifestQuery.data?.latest.release || "";

  const recommendedJavaQuery = useQuery({
    queryKey: ["rec-java", effectiveVersion],
    queryFn: () => api.getRecommendedJava(effectiveVersion),
    enabled: open && Boolean(effectiveVersion),
  });

  const loaderVersionsQuery = useQuery({
    queryKey: ["loader-versions", loaderType, effectiveVersion],
    queryFn: () => api.fetchLoaderVersions(loaderType, effectiveVersion),
    enabled: open && Boolean(effectiveVersion) && loaderType !== "vanilla",
  });

  const effectiveLoaderVersion =
    loaderType === "vanilla"
      ? null
      : loaderVersion || loaderVersionsQuery.data?.[0]?.version || null;

  const createMutation = useMutation({
    mutationFn: () =>
      api.createInstance({
        name:
          name.trim() ||
          `Minecraft ${effectiveVersion}${loaderType !== "vanilla" ? ` (${loaderType})` : ""}`,
        mcVersion: effectiveVersion,
        loaderType,
        loaderVersion: effectiveLoaderVersion,
        groupName: groupName.trim() || null,
        iconPath: iconDataUrl ? null : iconPath,
        iconDataUrl,
        minMemoryMb: 512,
        maxMemoryMb,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      showToast(
        "success",
        locale === "ru" ? "Инстанс создан" : "Instance created"
      );
      setName("");
      setGroupName("");
      setSelectedVersion("");
      setOpen(false);
    },
    onError: (err) => {
      showToast("error", formatError(err));
    },
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-xl rounded-3xl obsidian-modal shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
          <h2 className="text-base font-bold text-white">
            {t.createModal.title}
          </h2>
          <button
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="flex items-center gap-4">
            <InstanceIconPicker
              iconPath={iconPath}
              iconDataUrl={iconDataUrl}
              onChange={(v) => {
                setIconPath(v.iconPath);
                setIconDataUrl(v.iconDataUrl);
              }}
            />
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  {t.createModal.name}
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    effectiveVersion
                      ? `Minecraft ${effectiveVersion}`
                      : t.createModal.namePlaceholder
                  }
                  className="w-full px-3 py-2 text-sm rounded-xl bg-black/50 border border-white/10 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  {t.createModal.group}
                </label>
                <input
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder={t.createModal.groupPlaceholder}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-black/50 border border-white/10 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Version selector */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-zinc-400">
                {t.createModal.version}
              </label>
              <div className="flex items-center gap-2">
                {recommendedJavaQuery.data && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {t.createModal.recommendedJava} {recommendedJavaQuery.data}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    api
                      .fetchMcVersions(true)
                      .then((data) =>
                        queryClient.setQueryData(["mc-versions"], data)
                      )
                  }
                  className="p-1 text-zinc-400 hover:text-zinc-100 rounded cursor-pointer"
                  title="Refresh versions"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              {[
                { id: "release", label: t.createModal.releases },
                { id: "snapshot", label: t.createModal.snapshots },
                { id: "old_beta", label: t.createModal.oldBeta },
                { id: "old_alpha", label: t.createModal.oldAlpha },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setVersionFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs rounded-lg border transition cursor-pointer ${
                    versionFilter === tab.id
                      ? "accent-active"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={versionSearch}
                  onChange={(e) => setVersionSearch(e.target.value)}
                  placeholder={t.createModal.searchVersion}
                  className="w-full pl-8 pr-2.5 py-1 text-xs rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="h-44 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 divide-y divide-zinc-800/60">
              {manifestQuery.isLoading ? (
                <div className="h-full flex items-center justify-center text-zinc-400 text-xs gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Загрузка списка версий Mojang...
                </div>
              ) : manifestQuery.isError ? (
                <div className="h-full flex items-center justify-center text-red-400 text-xs px-4 text-center">
                  {formatError(manifestQuery.error)}
                </div>
              ) : (
                versions.slice(0, 120).map((v) => {
                  const selected = effectiveVersion === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedVersion(v.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 text-left text-xs transition cursor-pointer ${
                        selected
                          ? "accent-active"
                          : "hover:bg-zinc-900 text-zinc-300"
                      }`}
                    >
                      <span className="font-mono font-medium">{v.id}</span>
                      <span className="text-[11px] text-zinc-500">
                        {v.releaseTime.slice(0, 10)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Modloader / Server Core selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-400">
              Модлоадер (клиент) или ядро (сервер)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: "vanilla", label: "Vanilla" },
                { id: "fabric", label: "Fabric" },
                { id: "quilt", label: "Quilt" },
                { id: "forge", label: "Forge" },
                { id: "neoforge", label: "NeoForge" },
                { id: "liteloader", label: "LiteLoader" },
                { id: "paper", label: "Paper (Сервер)" },
                { id: "purpur", label: "Purpur (Сервер)" },
                { id: "vanilla-server", label: "Vanilla (Сервер)" },
              ].map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    setLoaderType(l.id);
                    setLoaderVersion("");
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition cursor-pointer ${
                    loaderType === l.id
                      ? "accent-active"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>

            {loaderType !== "vanilla" &&
              loaderType !== "paper" &&
              loaderType !== "purpur" &&
              loaderType !== "vanilla-server" && (
              <div>
                {loaderVersionsQuery.isLoading ? (
                  <div className="text-xs text-zinc-500 flex items-center gap-1.5 py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Загрузка версий {loaderType}...
                  </div>
                ) : (loaderVersionsQuery.data?.length ?? 0) === 0 ? (
                  <div className="text-xs text-amber-400 py-1">
                    Нет сборок {loaderType} для Minecraft {effectiveVersion}
                  </div>
                ) : (
                  <CustomSelect
                    value={effectiveLoaderVersion ?? ""}
                    onChange={setLoaderVersion}
                    options={(loaderVersionsQuery.data ?? []).slice(0, 40).map((lv) => ({
                      value: lv.version,
                      label: lv.version,
                      sublabel: lv.stable ? "stable" : undefined,
                    }))}
                    searchable
                    className="w-full"
                  />
                )}
              </div>
            )}
          </div>

          {/* Memory slider */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-zinc-400 font-medium">
                {t.createModal.memory}
              </span>
              <span className="font-mono" style={{ color: "var(--accent-400)" }}>
                {maxMemoryMb} MB
              </span>
            </div>
            <input
              type="range"
              min={1024}
              max={16384}
              step={512}
              value={maxMemoryMb}
              onChange={(e) => setMaxMemoryMb(Number(e.target.value))}
              className="w-full"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-white/[0.08] bg-black/30">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-4 py-2 text-xs font-medium rounded-full border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] transition cursor-pointer"
          >
            {t.createModal.cancel}
          </button>
          <button
            type="button"
            disabled={!effectiveVersion || createMutation.isPending}
            onClick={() => createMutation.mutate()}
            className="btn-luminous px-5 py-2 text-xs"
          >
            {createMutation.isPending && (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            )}
            {t.createModal.create}
          </button>
        </div>
      </div>
    </div>
  );
}
