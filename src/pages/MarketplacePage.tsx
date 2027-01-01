import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  Download,
  Feather,
  Flame,
  Layers,
  Loader2,
  Package,
  RotateCcw,
  ScrollText,
  Search,
  Sparkles,
  Swords,
  TrendingUp,
  Users,
  Wand2,
  Zap,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Pagination } from "../components/Pagination";
import { GameVersionPicker } from "../components/GameVersionPicker";
import { SORT_OPTIONS } from "../lib/modrinthCategories";

const PAGE_SIZE = 24;

const MODPACK_LOADERS = [
  { id: "fabric", label: "Fabric" },
  { id: "forge", label: "Forge" },
  { id: "neoforge", label: "NeoForge" },
  { id: "quilt", label: "Quilt" },
];

const MODRINTH_CATEGORIES = [
  { id: "adventure", label: "Приключение", icon: Compass },
  { id: "challenging", label: "Высокая сложность", icon: TrendingUp },
  { id: "combat", label: "Бой", icon: Swords },
  { id: "kitchen-sink", label: "Всё сразу", icon: Layers },
  { id: "lightweight", label: "Малый размер", icon: Feather },
  { id: "magic", label: "Магия", icon: Wand2 },
  { id: "multiplayer", label: "Сетевая игра", icon: Users },
  { id: "optimization", label: "Оптимизация", icon: Zap },
  { id: "quests", label: "Квесты", icon: ScrollText },
  { id: "technology", label: "Технологии", icon: Cpu },
];

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatRelativeDate(iso: string | null, locale?: string): string {
  if (!iso) return "";
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return "";
  const days = Math.floor(diffMs / 86400000);
  if (days === 0) return "сегодня";
  if (days === 1) return "1 день назад";
  if (days < 30) return `${days} дн. назад`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} мес. назад`;
  return new Date(iso).toLocaleDateString(locale || undefined);
}

export function MarketplacePage() {
  const pushToast = useAppStore((s) => s.pushToast);
  const removeToast = useAppStore((s) => s.removeToast);
  const locale = useAppStore((s) => s.locale);
  const openInstance = useAppStore((s) => s.openInstance);
  const openMarketplaceProject = useAppStore((s) => s.openMarketplaceProject);
  const queryClient = useQueryClient();

  const [source, setSource] = useState<"modrinth" | "curseforge">(() => {
    const saved = localStorage.getItem("supex_mp_source");
    return saved === "curseforge" ? "curseforge" : "modrinth";
  });
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [sort, setSort] = useState(() => {
    return localStorage.getItem("supex_mp_sort") || "downloads";
  });

  useEffect(() => {
    localStorage.setItem("supex_mp_source", source);
  }, [source]);

  useEffect(() => {
    localStorage.setItem("supex_mp_sort", sort);
  }, [sort]);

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
  const [selectedLoader, setSelectedLoader] = useState<string>("");
  const [selectedMcVersion, setSelectedMcVersion] = useState<string>("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const topRef = useRef<HTMLDivElement>(null);

  const goToPage = (p: number) => {
    setPage(p);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const [slideIdx, setSlideIdx] = useState(0);
  const [sliderPaused, setSliderPaused] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });
  const cfApiKey = settingsQuery.data?.curseforgeApiKey ?? "";

  // Top 10 hottest/most popular modpacks for the auto-playing hero slider
  const featuredQuery = useQuery({
    queryKey: ["mp-modpacks-featured"],
    queryFn: () =>
      api.marketplaceSearch({
        source: "modrinth",
        query: "",
        projectType: "modpack",
        sort: "downloads",
        limit: 10,
      }),
    staleTime: 1000 * 60 * 10,
  });

  const featuredSlides = featuredQuery.data?.hits ?? [];

  useEffect(() => {
    if (featuredSlides.length <= 1 || sliderPaused) return;
    const timer = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % featuredSlides.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [featuredSlides.length, sliderPaused]);

  const searchQuery = useQuery({
    queryKey: [
      "mp-modpacks-list",
      source,
      submittedQuery,
      sort,
      selectedLoader,
      selectedMcVersion,
      selectedCategories.join(","),
      page,
    ],
    queryFn: () =>
      api.marketplaceSearch({
        source,
        query: submittedQuery,
        projectType: "modpack",
        mcVersion: selectedMcVersion || null,
        loader: selectedLoader || null,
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

  const toggleCategory = (catId: string) => {
    setSelectedCategories((prev) =>
      prev.includes(catId) ? prev.filter((c) => c !== catId) : [...prev, catId]
    );
    setPage(1);
  };

  const resetFilters = () => {
    setSelectedLoader("");
    setSelectedMcVersion("");
    setSelectedCategories([]);
    setQuery("");
    setSubmittedQuery("");
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    selectedLoader || selectedMcVersion || selectedCategories.length > 0 || submittedQuery
  );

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
      title: `Установка сборки «${title}»...`,
      description: "Создание инстанса и скачивание файлов модпака",
    });
    try {
      const created = await api.marketplaceInstallModpack({
        source,
        projectId,
        versionId: null,
        nameOverride: null,
        iconUrl,
      });
      removeToast(toastId);
      await queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast({
        type: "success",
        title: `Сборка «${created.name}» установлена`,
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

  const activeSlide = featuredSlides[slideIdx % Math.max(1, featuredSlides.length)];

  return (
    <div ref={topRef} className="space-y-6 scroll-mt-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <Compass className="w-6 h-6" style={{ color: "var(--accent-400)" }} />
            Магазин сборок
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Готовые модпаки в 1 клик • Моды, ресурспаки и шейдеры устанавливаются внутри каждого инстанса
          </p>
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
              className={`px-3.5 py-1 rounded-full text-xs font-semibold capitalize transition cursor-pointer ${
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

      {/* Auto-playing Featured Modpacks Slider (Top 10 Hottest) */}
      {activeSlide && (
        <section
          onMouseEnter={() => setSliderPaused(true)}
          onMouseLeave={() => setSliderPaused(false)}
          onClick={() =>
            openMarketplaceProject({
              source: "modrinth",
              projectId: activeSlide.id,
              projectType: "modpack",
            })
          }
          className="relative obsidian-panel rounded-3xl overflow-hidden min-h-[240px] flex flex-col justify-between p-6 cursor-pointer group"
        >
          {/* Background cover image with smooth dark vignette */}
          {(activeSlide.featuredGallery || activeSlide.iconUrl) && (
            <div className="pointer-events-none absolute inset-0 z-0">
              <img
                src={activeSlide.featuredGallery || activeSlide.iconUrl!}
                alt=""
                className={`w-full h-full object-cover transition-transform duration-700 group-hover:scale-105 ${
                  activeSlide.featuredGallery
                    ? "opacity-40"
                    : "opacity-25 blur-xl scale-110"
                }`}
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#090b10]/95 via-[#090b10]/80 to-[#090b10]/45" />
            </div>
          )}

          {/* Top badge row + arrows */}
          <div className="relative z-10 flex items-center justify-between gap-3">
            <span className="glow-pill glow-pill-accent">
              <Flame className="w-3.5 h-3.5" />
              Горячие сборки #{(slideIdx % featuredSlides.length) + 1}
            </span>

            <div
              className="flex items-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() =>
                  setSlideIdx(
                    (prev) =>
                      (prev - 1 + featuredSlides.length) % featuredSlides.length
                  )
                }
                className="p-1.5 rounded-full bg-black/55 border border-white/15 text-zinc-200 hover:text-white hover:bg-black/80 transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setSlideIdx((prev) => (prev + 1) % featuredSlides.length)
                }
                className="p-1.5 rounded-full bg-black/55 border border-white/15 text-zinc-200 hover:text-white hover:bg-black/80 transition cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Center info + CTA */}
          <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-5 pt-6">
            <div className="flex items-start gap-4 min-w-0 max-w-2xl">
              {activeSlide.iconUrl ? (
                <img
                  src={activeSlide.iconUrl}
                  alt={activeSlide.title}
                  className="w-16 h-16 rounded-2xl object-cover border border-white/15 bg-black/50 shrink-0 shadow-lg"
                />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-white/[0.06] border border-white/15 flex items-center justify-center shrink-0">
                  <Package className="w-7 h-7 text-zinc-400" />
                </div>
              )}

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight truncate">
                    {activeSlide.title}
                  </h2>
                  {activeSlide.versions.length > 0 && (
                    <span className="glow-pill glow-pill-zinc font-mono">
                      {activeSlide.versions[activeSlide.versions.length - 1]}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-zinc-300 line-clamp-2 leading-relaxed">
                  {activeSlide.description}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400 pt-0.5">
                  <span>by {activeSlide.author}</span>
                  <span>•</span>
                  <span className="font-mono text-zinc-200">
                    {formatDownloads(activeSlide.downloads)} загрузок
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={installingId === activeSlide.id}
                onClick={(e) =>
                  handleInstallModpack(
                    e,
                    activeSlide.id,
                    activeSlide.title,
                    activeSlide.iconUrl
                  )
                }
                className="btn-luminous px-5 py-2.5 text-xs"
              >
                {installingId === activeSlide.id ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                Установить сборку
              </button>
            </div>
          </div>

          {/* Slide indicator dots */}
          <div
            className="relative z-10 flex items-center justify-center gap-1.5 pt-4"
            onClick={(e) => e.stopPropagation()}
          >
            {featuredSlides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSlideIdx(idx)}
                className="h-1.5 rounded-full transition-all cursor-pointer"
                style={{
                  width: idx === slideIdx % featuredSlides.length ? 22 : 6,
                  backgroundColor:
                    idx === slideIdx % featuredSlides.length
                      ? "var(--accent-400)"
                      : "rgba(255,255,255,0.22)",
                }}
              />
            ))}
          </div>
        </section>
      )}

      {/* Main 2-column XMCL layout: Cards Grid (left) + Filters Sidebar (right) */}
      <div className="flex flex-col lg:flex-row items-start gap-5">
        {/* Left column: Search + Modpack Cards Grid */}
        <div className="flex-1 min-w-0 w-full space-y-4">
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
                placeholder="Поиск сборок (Fabulously Optimized, RLCraft, Create...)"
                className="w-full pl-10 pr-4 py-2.5 text-sm rounded-full bg-black/40 border border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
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

            <button type="submit" className="btn-luminous px-5 py-2.5 text-xs">
              Найти
            </button>
          </form>

          {source === "curseforge" && !cfApiKey.trim() ? (
            <div className="obsidian-panel rounded-2xl p-6 text-xs text-amber-300">
              Для поиска сборок на CurseForge укажите API-ключ в Настройках → Сеть и маркетплейс.
            </div>
          ) : searchQuery.isLoading ? (
            <div className="py-20 flex justify-center text-zinc-500">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : searchQuery.isError ? (
            <div className="obsidian-panel rounded-2xl border-red-500/30 p-5 text-xs text-red-300">
              {formatError(searchQuery.error)}
            </div>
          ) : (searchQuery.data?.hits.length ?? 0) === 0 ? (
            <div className="obsidian-panel rounded-3xl py-16 text-center space-y-3">
              <div className="text-sm text-zinc-400">
                По выбранным фильтрам сборки не найдены.
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Сбросить фильтры
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
                <span>
                  Найдено сборок:{" "}
                  <strong className="font-mono text-zinc-200">
                    {totalHits.toLocaleString(locale || undefined)}
                  </strong>
                </span>
                <span className="font-mono">
                  Страница {page} / {totalPages.toLocaleString(locale || undefined)}
                </span>
              </div>
            <div
              className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 transition-opacity ${
                searchQuery.isPlaceholderData ? "opacity-50" : ""
              }`}
            >
              {(searchQuery.data?.hits ?? []).map((proj) => {
                const latestVer =
                  proj.versions.length > 0
                    ? proj.versions[proj.versions.length - 1]
                    : null;
                return (
                  <div
                    key={`${proj.source}-${proj.id}`}
                    onClick={() =>
                      openMarketplaceProject({
                        source:
                          proj.source === "curseforge"
                            ? "curseforge"
                            : "modrinth",
                        projectId: proj.id,
                        projectType: "modpack",
                      })
                    }
                    className="group obsidian-panel rounded-2xl overflow-hidden hover:border-white/20 transition flex flex-col cursor-pointer"
                  >
                    {/* XMCL-style top cover banner */}
                    <div className="relative h-32 bg-black/50 overflow-hidden shrink-0">
                      {proj.featuredGallery ? (
                        <img
                          src={proj.featuredGallery}
                          alt={proj.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                        />
                      ) : proj.iconUrl ? (
                        <div className="w-full h-full flex items-center justify-center bg-[radial-gradient(circle_at_30%_20%,rgba(var(--accent-rgb),0.22),transparent_65%)]">
                          <img
                            src={proj.iconUrl}
                            alt=""
                            className="w-16 h-16 rounded-2xl object-cover border border-white/10 shadow-xl"
                          />
                        </div>
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-700">
                          <Sparkles className="w-8 h-8" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />

                      {/* Top pills: source + latest MC version */}
                      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-black/70 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-zinc-200 backdrop-blur-sm">
                          {proj.source}
                        </span>
                        {latestVer && (
                          <span className="px-2 py-0.5 rounded-full bg-black/70 border border-white/15 font-mono text-[10px] font-semibold text-zinc-200 backdrop-blur-sm">
                            {latestVer}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Card body */}
                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-3 min-w-0">
                          {proj.iconUrl ? (
                            <img
                              src={proj.iconUrl}
                              alt={proj.title}
                              className="w-11 h-11 rounded-xl object-cover border border-white/10 bg-zinc-900 shrink-0"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center text-zinc-400 shrink-0">
                              <Package className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <h3 className="text-sm font-bold text-white truncate">
                              {proj.title}
                            </h3>
                            <div className="text-[11px] text-zinc-400 truncate">
                              by {proj.author}
                            </div>
                          </div>
                        </div>

                        <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                          {proj.description}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-zinc-400">
                        <div
                          className="flex items-center gap-2.5 font-mono flex-1 min-w-0 overflow-hidden pr-2"
                          style={{
                            WebkitMaskImage:
                              "linear-gradient(to right, #000 78%, transparent 100%)",
                            maskImage:
                              "linear-gradient(to right, #000 78%, transparent 100%)",
                          }}
                        >
                          <span className="inline-flex items-center gap-1 text-zinc-200 whitespace-nowrap shrink-0">
                            <Download className="w-3 h-3 text-zinc-400 shrink-0" />
                            {formatDownloads(proj.downloads)}
                          </span>
                          {proj.dateModified && (
                            <span className="inline-flex items-center gap-1 text-zinc-500 whitespace-nowrap shrink-0">
                              <Clock className="w-3 h-3 shrink-0" />
                              {formatRelativeDate(proj.dateModified)}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={installingId === proj.id}
                          onClick={(e) =>
                            handleInstallModpack(
                              e,
                              proj.id,
                              proj.title,
                              proj.iconUrl
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[11px] font-bold transition cursor-pointer shrink-0"
                        >
                          {installingId === proj.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Download className="w-3 h-3" />
                          )}
                          Скачать
                        </button>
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

        {/* Right Filter Sidebar (XMCL-style: Loaders, MC Version, Modrinth Categories) */}
        <aside className="w-full lg:w-[255px] shrink-0 space-y-4">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-2xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-zinc-200 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Сбросить фильтры
            </button>
          )}

          {/* Modloaders */}
          <div className="obsidian-panel rounded-3xl p-4 space-y-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Загрузчики модов
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {MODPACK_LOADERS.map((loader) => {
                const active = selectedLoader === loader.id;
                return (
                  <button
                    key={loader.id}
                    type="button"
                    onClick={() => {
                      setSelectedLoader(active ? "" : loader.id);
                      setPage(1);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer text-left ${
                      active
                        ? "accent-active"
                        : "border-white/[0.07] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]"
                    }`}
                  >
                    {loader.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Minecraft Version (Modrinth-style chips) */}
          <div className="obsidian-panel rounded-3xl p-4 space-y-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Версия игры
            </div>
            <GameVersionPicker
              value={selectedMcVersion}
              onChange={(version) => {
                setSelectedMcVersion(version);
                setPage(1);
              }}
            />
          </div>

          {/* Categories (Modrinth only) */}
          {source === "modrinth" && (
            <div className="obsidian-panel rounded-3xl p-4 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Категории
              </div>
            <div className="grid grid-cols-2 gap-1.5">
              {MODRINTH_CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const active = selectedCategories.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => toggleCategory(cat.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-[11px] font-medium border transition cursor-pointer text-left min-w-0 ${
                      active
                        ? "accent-active"
                        : "border-white/[0.07] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{cat.label}</span>
                  </button>
                );
              })}
            </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
