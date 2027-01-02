import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Sliders,
  Trash2,
  Upload,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict, LOCALES, normalizeLocale } from "../i18n";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Switch } from "../components/ui/Switch";
import { JavaMemorySelector, type MemoryMode } from "../components/JavaMemorySelector";
import { applyThemeWithWave } from "../layouts/AppShell";
import type { AppSettings } from "../lib/types";

const JAVA_VERSIONS = [8, 17, 21, 25] as const;

const ACCENT_PRESETS = [
  { id: "emerald", label: "Изумруд", swatch: "bg-emerald-400" },
  { id: "blue", label: "Синий", swatch: "bg-blue-400" },
  { id: "violet", label: "Фиолетовый", swatch: "bg-violet-400" },
  { id: "amber", label: "Янтарь", swatch: "bg-amber-400" },
  { id: "rose", label: "Розовый", swatch: "bg-rose-400" },
  { id: "cyan", label: "Бирюзовый", swatch: "bg-cyan-400" },
];

type SettingsSection =
  | "appearance"
  | "general"
  | "java"
  | "network"
  | "storage"
  | "about";

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Order-independent JSON for comparing a draft with the last saved settings. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

export function SettingsPage() {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const pushToast = useAppStore((s) => s.pushToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const [section, setSection] = useState<SettingsSection>("appearance");
  const navBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [navPill, setNavPill] = useState<{ top: number; height: number }>({
    top: 0,
    height: 0,
  });

  useEffect(() => {
    const update = () => {
      const el = navBtnRefs.current[section];
      if (el) {
        setNavPill({ top: el.offsetTop, height: el.offsetHeight });
      }
    };
    const raf = requestAnimationFrame(update);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", update);
    };
  }, [section, locale]);
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<AppSettings | null>(null);
  const [installingMajor, setInstallingMajor] = useState<number | null>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });

  const sysInfoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: () => api.getSystemInfo(),
  });

  const storageQuery = useQuery({
    queryKey: ["storage-breakdown"],
    queryFn: () => api.getStorageBreakdown(),
    enabled: section === "storage",
  });

  const javaQuery = useQuery({
    queryKey: ["java-runtimes"],
    queryFn: () => api.listJavaRuntimes(),
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft(settingsQuery.data);
      // The first load is the baseline; later cache updates can be live previews
      // (background blur/dim) that are not saved yet.
      setSavedSettings((prev) => prev ?? settingsQuery.data);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: (next: AppSettings) => api.updateAppSettings(next),
    onSuccess: (saved) => {
      setSavedSettings(saved);
      queryClient.setQueryData(["app-settings"], saved);
      if (!saved.locale || saved.locale === "auto") {
        api
          .getSystemLocale()
          .then((sys) => setLocale(normalizeLocale(sys)))
          .catch(() => setLocale("en"));
      } else {
        setLocale(normalizeLocale(saved.locale));
      }
      pushToast({ type: "success", title: t.detail.saved });
    },
    onError: (e) =>
      pushToast({ type: "error", title: "Ошибка сохранения", description: formatError(e) }),
  });

  const detectMutation = useMutation({
    mutationFn: () => api.detectJavaRuntimes(),
    onSuccess: (list) => {
      queryClient.setQueryData(["java-runtimes"], list);
      pushToast({
        type: "success",
        title: `Найдено Java-рантаймов: ${list.length}`,
      });
    },
    onError: (e) =>
      pushToast({ type: "error", title: "Ошибка поиска Java", description: formatError(e) }),
  });

  const handleInstallJava = async (major: number) => {
    setInstallingMajor(major);
    pushToast({
      type: "info",
      title: `Начата установка Adoptium Temurin Java ${major}`,
    });
    try {
      await api.installAdoptiumJava(major);
      await queryClient.invalidateQueries({ queryKey: ["java-runtimes"] });
      pushToast({ type: "success", title: `Adoptium Temurin Java ${major} установлена` });
    } catch (e) {
      pushToast({ type: "error", title: "Ошибка установки Java", description: formatError(e) });
    } finally {
      setInstallingMajor(null);
    }
  };

  const handleBackgroundFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !draft) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const savedPath = await api.saveBackgroundImage(String(reader.result));
        const next = {
          ...draft,
          backgroundType: "image",
          backgroundImagePath: savedPath,
        };
        setDraft(next);
        saveMutation.mutate(next);
      } catch (err) {
        pushToast({ type: "error", title: "Ошибка загрузки фона", description: formatError(err) });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  if (!draft) {
    return (
      <div className="py-16 flex justify-center text-zinc-500">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  const maxSystemRam = Math.min(
    32768,
    Math.max(4096, Math.floor((sysInfoQuery.data?.totalMemoryMb ?? 16384) / 512) * 512)
  );

  const hasUnsavedChanges = Boolean(
    savedSettings &&
      stableStringify(draft) !== stableStringify(savedSettings)
  );

  const navTabs: { id: SettingsSection; label: string; icon: typeof Palette }[] = [
    { id: "appearance", label: "Внешний вид", icon: Palette },
    { id: "general", label: "Общие", icon: Sliders },
    { id: "java", label: "Java и JVM", icon: Cpu },
    { id: "network", label: "Сеть и маркетплейс", icon: Globe },
    { id: "storage", label: "Хранилище", icon: HardDrive },
    { id: "about", label: "О программе", icon: Info },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {t.settings.title}
          </h1>
          <p className="text-sm text-zinc-400">
            Персонализация, Java/JVM по умолчанию, сеть, зеркала и хранилище
          </p>
        </div>

        <button
          type="button"
          onClick={() => saveMutation.mutate(draft)}
          disabled={!hasUnsavedChanges || saveMutation.isPending}
          title={
            !hasUnsavedChanges ? "Нет несохранённых изменений" : undefined
          }
          className={
            hasUnsavedChanges
              ? "btn-luminous px-5 py-2.5 text-xs"
              : "inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full border border-white/[0.08] bg-white/[0.03] text-zinc-500 text-xs font-semibold cursor-not-allowed"
          }
        >
          <Save className="w-3.5 h-3.5" />
          {t.settings.saveSettings}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Sub-navigation sidebar (XMCL-style) */}
        <div className="relative space-y-1.5">
          {navPill.height > 0 && (
            <span
              aria-hidden="true"
              style={{
                transform: `translateY(${navPill.top}px)`,
                height: `${navPill.height}px`,
              }}
              className="pointer-events-none absolute left-0 top-0 w-full rounded-2xl border accent-active transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
            />
          )}
          {navTabs.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  navBtnRefs.current[item.id] = el;
                }}
                type="button"
                onClick={() => setSection(item.id)}
                style={active ? { color: "var(--accent-400)" } : undefined}
                className={`relative z-10 w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl text-xs font-semibold border border-transparent transition-colors duration-200 cursor-pointer ${
                  active
                    ? ""
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]"
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Content panel */}
        <div className="lg:col-span-3 min-w-0 space-y-5">
          {section === "appearance" && (
            <section className="obsidian-panel rounded-3xl p-6 space-y-5">
              <h2 className="text-sm font-bold text-white">Тема и акцентный цвет</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">Тема</label>
                  <CustomSelect
                    value={draft.theme}
                    onChange={(theme) => {
                      const next = { ...draft, theme };
                      setDraft(next);
                      applyThemeWithWave(next.theme, next.accentColor);
                      api.updateAppSettings(next).then((saved) => {
                        setSavedSettings(saved);
                        queryClient.setQueryData(["app-settings"], saved);
                      });
                    }}
                    options={[
                      { value: "dark", label: "Тёмная (Obsidian)" },
                      { value: "light", label: "Светлая" },
                      { value: "system", label: "Системная" },
                    ]}
                    className="w-full"
                  />
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Стиль фона
                  </label>
                  <CustomSelect
                    value={draft.backgroundType}
                    onChange={(backgroundType) => {
                      const next = { ...draft, backgroundType };
                      setDraft(next);
                      queryClient.setQueryData(["app-settings"], next);
                    }}
                    options={[
                      { value: "grid", label: "Обсидиановая сетка" },
                      { value: "solid", label: "Глубокий чёрный" },
                      { value: "image", label: "Своё изображение" },
                    ]}
                    className="w-full"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-2">
                  Акцентный цвет
                </label>
                <div className="flex flex-wrap gap-2">
                  {ACCENT_PRESETS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const origin = {
                          x: e.clientX || rect.left + rect.width / 2,
                          y: e.clientY || rect.top + rect.height / 2,
                        };
                        const next = { ...draft, accentColor: a.id };
                        setDraft(next);
                        applyThemeWithWave(next.theme, next.accentColor, origin);
                        api.updateAppSettings(next).then((saved) => {
                          setSavedSettings(saved);
                          queryClient.setQueryData(["app-settings"], saved);
                        });
                      }}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-medium transition cursor-pointer ${
                        draft.accentColor === a.id
                          ? "accent-active"
                          : "border-white/10 bg-black/40 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <span className={`w-3 h-3 rounded-full ${a.swatch}`} />
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Background image upload + blur/dim */}
              <div className="pt-3 border-t border-white/[0.08] space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Фоновое изображение
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {draft.backgroundImagePath ?? "Не выбрано"}
                    </div>
                  </div>
                  <input
                    ref={bgInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleBackgroundFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => bgInputRef.current?.click()}
                    className="btn-luminous px-4 py-1.5 text-xs"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Выбрать картинку
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-400">Размытие фона (Blur)</span>
                      <span className="font-mono" style={{ color: "var(--accent-400)" }}>
                        {draft.backgroundBlur} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={32}
                      value={draft.backgroundBlur}
                      onChange={(e) => {
                        const next = { ...draft, backgroundBlur: Number(e.target.value) };
                        setDraft(next);
                        queryClient.setQueryData(["app-settings"], next);
                      }}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-400">Затемнение (Dim)</span>
                      <span className="font-mono" style={{ color: "var(--accent-400)" }}>
                        {draft.backgroundDim}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={90}
                      value={draft.backgroundDim}
                      onChange={(e) => {
                        const next = { ...draft, backgroundDim: Number(e.target.value) };
                        setDraft(next);
                        queryClient.setQueryData(["app-settings"], next);
                      }}
                      className="w-full"
                    />
                  </div>
                </div>
              </div>
            </section>
          )}

          {section === "general" && (
            <section className="obsidian-panel rounded-3xl p-6 space-y-5">
              <h2 className="text-sm font-bold text-white">Общие настройки</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    {t.settings.language}
                  </label>
                  <CustomSelect
                    value={draft.locale || "auto"}
                    onChange={(loc) => setDraft({ ...draft, locale: loc })}
                    options={[
                      { value: "auto", label: "Авто (язык системы)" },
                      ...LOCALES.map((l) => ({ value: l.id, label: l.label })),
                    ]}
                    className="w-full"
                  />
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Поведение окна при запуске Minecraft
                  </label>
                  <CustomSelect
                    value={draft.onLaunchBehavior}
                    onChange={(onLaunchBehavior) =>
                      setDraft({ ...draft, onLaunchBehavior })
                    }
                    options={[
                      { value: "keep", label: "Оставлять открытым" },
                      { value: "minimize", label: "Сворачивать" },
                      { value: "hide", label: "Скрывать до выхода из игры" },
                    ]}
                    className="w-full"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <Switch
                  checked={draft.autoCheckUpdates}
                  onChange={(autoCheckUpdates) =>
                    setDraft({ ...draft, autoCheckUpdates })
                  }
                  label="Автоматически проверять обновления"
                  description="Проверяет GitHub Releases при запуске и каждые 20 минут"
                />
                <Switch
                  checked={draft.discordRpcEnabled}
                  onChange={(discordRpcEnabled) =>
                    setDraft({ ...draft, discordRpcEnabled })
                  }
                  label="Discord Rich Presence"
                  description="Отображать текущую сборку и время в игре в профиле Discord"
                />
              </div>
            </section>
          )}

          {section === "java" && (
            <section className="obsidian-panel rounded-3xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-white">Java и JVM по умолчанию</h2>
                <button
                  type="button"
                  onClick={() => detectMutation.mutate()}
                  disabled={detectMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${detectMutation.isPending ? "animate-spin" : ""}`}
                  />
                  {t.settings.detectJava}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-zinc-400 mr-1">
                  {t.settings.installJava}:
                </span>
                {JAVA_VERSIONS.map((major) => (
                  <button
                    key={major}
                    type="button"
                    disabled={installingMajor !== null}
                    onClick={() => handleInstallJava(major)}
                    className="glow-pill glow-pill-emerald cursor-pointer hover:brightness-110"
                  >
                    {installingMajor === major ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3" />
                    )}
                    Java {major}
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                {(javaQuery.data ?? []).map((rt) => (
                  <div
                    key={rt.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border border-white/[0.07] bg-black/40"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="text-xs font-bold font-mono"
                          style={{ color: "var(--accent-400)" }}
                        >
                          Java {rt.majorVersion}
                        </span>
                        <span className="text-xs text-zinc-300 font-mono">
                          {rt.fullVersion}
                        </span>
                        {rt.vendor && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                            {rt.vendor}
                          </span>
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-400">
                          {rt.arch}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                        {rt.path}
                      </div>
                    </div>
                    <span className="glow-pill glow-pill-zinc !text-[10px]">
                      {rt.isManaged ? "Supex" : "Система"}
                    </span>
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-white/[0.08] space-y-5">
                <JavaMemorySelector
                  mode={((draft.memoryMode as MemoryMode) || "manual")}
                  minMb={draft.defaultMinMemoryMb}
                  maxMb={draft.defaultMaxMemoryMb}
                  totalSystemMb={sysInfoQuery.data?.totalMemoryMb ?? maxSystemRam}
                  availableSystemMb={
                    sysInfoQuery.data?.availableMemoryMb ??
                    Math.floor((sysInfoQuery.data?.totalMemoryMb ?? maxSystemRam) * 0.5)
                  }
                  onChange={({ mode, minMb, maxMb }) =>
                    setDraft({
                      ...draft,
                      memoryMode: mode,
                      defaultMinMemoryMb: minMb,
                      defaultMaxMemoryMb: maxMb,
                    })
                  }
                />

                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Пресет GC-флагов по умолчанию
                  </label>
                  <CustomSelect
                    value={draft.defaultJvmPreset}
                    onChange={(defaultJvmPreset) =>
                      setDraft({ ...draft, defaultJvmPreset })
                    }
                    options={[
                      { value: "default", label: "По умолчанию" },
                      { value: "aikar", label: "Aikar's Flags (G1GC для модов)" },
                      { value: "zgc", label: "Generational ZGC (Java 21+)" },
                      { value: "shenandoah", label: "Shenandoah GC" },
                      { value: "g1gc", label: "Оптимизированный G1GC" },
                    ]}
                    className="w-full"
                  />
                </div>
              </div>
            </section>
          )}

          {section === "network" && (
            <section className="obsidian-panel rounded-3xl p-6 space-y-5">
              <h2 className="text-sm font-bold text-white">Сеть, зеркала и API</h2>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-zinc-400">{t.settings.maxDownloads}</span>
                  <span className="font-mono" style={{ color: "var(--accent-400)" }}>
                    {draft.maxConcurrentDownloads} потоков
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={24}
                  value={draft.maxConcurrentDownloads}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxConcurrentDownloads: Number(e.target.value),
                    })
                  }
                  className="w-full"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Зеркало загрузок
                  </label>
                  <CustomSelect
                    value={draft.downloadMirror}
                    onChange={(downloadMirror) =>
                      setDraft({ ...draft, downloadMirror })
                    }
                    options={[
                      { value: "official", label: "Официальные серверы Mojang" },
                      { value: "bmclapi", label: "BMCLAPI Mirror" },
                      { value: "custom", label: "Своё зеркало" },
                    ]}
                    className="w-full"
                  />
                  {draft.downloadMirror === "custom" && (
                    <input
                      value={draft.customMirrorUrl ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          customMirrorUrl: e.target.value || null,
                        })
                      }
                      placeholder="https://mirror.example.com"
                      className="mt-2 w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-white"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">
                    Прокси (HTTP / SOCKS5)
                  </label>
                  <input
                    value={draft.proxyUrl ?? ""}
                    onChange={(e) =>
                      setDraft({ ...draft, proxyUrl: e.target.value || null })
                    }
                    placeholder="http://127.0.0.1:7890"
                    className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">
                  CurseForge API Key
                </label>
                <input
                  type="password"
                  value={draft.curseforgeApiKey ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, curseforgeApiKey: e.target.value || null })
                  }
                  placeholder="$2a$10$..."
                  className="w-full px-3.5 py-2 text-xs font-mono rounded-xl bg-black/50 border border-white/10 text-white"
                />
              </div>
            </section>
          )}

          {section === "storage" && (
            <section className="obsidian-panel rounded-3xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-white">Хранилище и CAS</h2>
                {sysInfoQuery.data && (
                  <button
                    type="button"
                    onClick={() => api.openPathInExplorer(sysInfoQuery.data.dataRoot)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Открыть папку данных
                  </button>
                )}
              </div>

              {sysInfoQuery.data && (
                <div className="text-xs font-mono text-zinc-400 break-all bg-black/40 border border-white/[0.07] rounded-xl px-3.5 py-2.5">
                  {sysInfoQuery.data.dataRoot}
                </div>
              )}

              {storageQuery.data && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {[
                    { label: "Инстансы", val: storageQuery.data.instancesBytes },
                    { label: "Ресурсы (CAS)", val: storageQuery.data.resourcesBytes },
                    { label: "Ассеты", val: storageQuery.data.assetsBytes },
                    { label: "Библиотеки", val: storageQuery.data.librariesBytes },
                    { label: "Java", val: storageQuery.data.javaBytes },
                    { label: "Всего", val: storageQuery.data.totalBytes },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-2xl bg-black/40 border border-white/[0.07] p-3"
                    >
                      <div className="text-[11px] text-zinc-500">{item.label}</div>
                      <div className="text-sm font-mono font-bold text-white mt-0.5">
                        {formatSize(item.val)}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
                <CustomSelect
                  value={draft.storageLinkMode}
                  onChange={(storageLinkMode) =>
                    setDraft({ ...draft, storageLinkMode })
                  }
                  options={[
                    { value: "hardlink", label: "Жёсткие ссылки (Hardlink — экономит диск)" },
                    { value: "symlink", label: "Символические ссылки (Symlink)" },
                    { value: "copy", label: "Копирование файлов" },
                  ]}
                  className="min-w-[260px]"
                />

                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const rep = await api.runStorageGc();
                      queryClient.invalidateQueries({ queryKey: ["storage-breakdown"] });
                      pushToast({
                        type: "success",
                        title: `Очищено файлов: ${rep.removedFiles}`,
                        description: `Освобождено ${formatSize(rep.freedBytes)}`,
                      });
                    } catch (e) {
                      pushToast({
                        type: "error",
                        title: "Ошибка GC",
                        description: formatError(e),
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Очистить кэш и неиспользуемые файлы
                </button>
              </div>
            </section>
          )}

          {section === "about" && sysInfoQuery.data && (
            <div className="space-y-4">
              <section className="obsidian-panel rounded-3xl p-6 space-y-5">
                <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <img
                      src="/supex-logo.png"
                      alt="Supex"
                      style={{ filter: "var(--logo-filter, none)" }}
                      className="w-14 h-14 rounded-2xl object-contain shrink-0 shadow-lg transition-[filter] duration-300"
                    />
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h2 className="text-xl font-bold text-white tracking-tight">
                          Supex Launcher
                        </h2>
                        <span className="glow-pill glow-pill-emerald font-mono">
                          v{sysInfoQuery.data.appVersion}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-1">
                        Универсальный лаунчер для Minecraft
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const info = await api.checkForUpdates();
                        queryClient.setQueryData(["app-update"], info);
                        if (info.hasUpdate) {
                          pushToast({
                            type: "info",
                            title: `Доступно обновление Supex v${info.latestVersion}`,
                          });
                        } else {
                          pushToast({
                            type: "success",
                            title: `У вас актуальная версия v${info.currentVersion}`,
                          });
                        }
                      } catch (e) {
                        pushToast({
                          type: "error",
                          title: "Ошибка проверки обновлений",
                          description: formatError(e),
                        });
                      }
                    }}
                    className="btn-luminous px-5 py-2.5 text-xs"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Проверить обновления
                  </button>
                </div>

                {/* Links row */}
                <div className="relative z-10 flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() =>
                      api.openExternalUrl("https://github.com/tamrazcode/supexlauncher")
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    GitHub репозиторий
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      api.openExternalUrl(
                        "https://github.com/tamrazcode/supexlauncher/releases"
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Все релизы
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      api.openExternalUrl(
                        "https://github.com/tamrazcode/supexlauncher/issues"
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5" />
                    Сообщить о проблеме
                  </button>
                </div>
              </section>

              {/* System, License & Disclaimer */}
              <section className="obsidian-panel rounded-3xl p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-2xl border border-white/[0.07] bg-black/35 p-3.5">
                    <div className="text-zinc-400">Система</div>
                    <div className="font-mono font-semibold text-zinc-100 mt-0.5">
                      {sysInfoQuery.data.os} ({sysInfoQuery.data.arch})
                    </div>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-black/35 p-3.5">
                    <div className="text-zinc-400">Оперативная память</div>
                    <div className="font-mono font-semibold text-zinc-100 mt-0.5">
                      {(sysInfoQuery.data.availableMemoryMb / 1024).toFixed(1)} GB свободно /{" "}
                      {(sysInfoQuery.data.totalMemoryMb / 1024).toFixed(1)} GB всего
                    </div>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-black/35 p-3.5">
                    <div className="text-zinc-400">Лицензия</div>
                    <div className="font-semibold text-zinc-100 mt-0.5">
                      MIT License (Open Source)
                    </div>
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-black/35 p-3.5 min-w-0">
                    <div className="text-zinc-400">Каталог данных</div>
                    <div className="font-mono text-zinc-200 truncate mt-0.5">
                      {sysInfoQuery.data.dataRoot}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.07] bg-black/30 px-4 py-3 text-[11px] text-zinc-400 leading-relaxed">
                  Not an official Minecraft product. Not approved by or associated with Mojang AB or Microsoft.
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
