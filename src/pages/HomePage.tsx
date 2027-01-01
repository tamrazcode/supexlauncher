import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Clock,
  Compass,
  FolderOpen,
  Globe,
  Image,
  Loader2,
  Package,
  Play,
  Plus,
  Search,
  Settings,
  Square,
  Terminal,
  User,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { InstanceAvatar } from "../components/InstanceIconPicker";
import { PlayerHeadAvatar } from "../components/PlayerHeadAvatar";
import { useInstanceContextMenu } from "../hooks/useInstanceContextMenu";

function formatPlaytime(seconds: number): string {
  if (seconds < 60) return "< 1 мин";
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} мин`;
  return `${(mins / 60).toFixed(1)} ч`;
}

export function HomePage() {
  const selectedId = useAppStore((s) => s.selectedInstanceId);
  const openInstance = useAppStore((s) => s.openInstance);
  const setPage = useAppStore((s) => s.setPage);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const statuses = useAppStore((s) => s.statuses);
  const statusesByAccount = useAppStore((s) => s.statusesByAccount);
  const pushToast = useAppStore((s) => s.pushToast);
  const instanceCtx = useInstanceContextMenu();

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const instances = instancesQuery.data ?? [];
  const activeAccount =
    accountsQuery.data?.find((a) => a.isActive) ?? accountsQuery.data?.[0] ?? null;

  const featured =
    instances.find((i) => i.id === selectedId) ?? instances[0] ?? null;

  const featuredModsQuery = useQuery({
    queryKey: ["instance-resources", featured?.id, "mod"],
    queryFn: () =>
      featured ? api.listInstanceResources(featured.id, "mod") : [],
    enabled: Boolean(featured),
  });

  const featuredWorldsQuery = useQuery({
    queryKey: ["instance-worlds", featured?.id],
    queryFn: () => (featured ? api.listInstanceWorlds(featured.id) : []),
    enabled: Boolean(featured),
  });

  const featuredIsServer = Boolean(
    featured &&
      ["paper", "purpur", "vanilla-server"].includes(
        featured.loaderType.toLowerCase()
      )
  );
  const featuredStatus = featured
    ? featuredIsServer
      ? statuses[featured.id]?.status
      : statusesByAccount[featured.id]?.[activeAccount?.id || "__global__"]?.status
    : undefined;
  const featuredBusy =
    featuredStatus === "preparing" ||
    featuredStatus === "downloading" ||
    featuredStatus === "launching" ||
    featuredStatus === "running";

  const handleLaunch = async (id: string) => {
    try {
      await api.launchInstance(id);
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось запустить инстанс",
        description: formatError(err),
      });
    }
  };

  const handleKill = async (id: string) => {
    try {
      await api.killInstance(id, featuredIsServer ? null : activeAccount?.id ?? null);
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка остановки",
        description: formatError(err),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Main Hero: Active Instance (XMCL-style Home) */}
      {instancesQuery.isLoading ? (
        <div className="py-20 flex justify-center text-zinc-500">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : featured ? (
        <section className="obsidian-panel rounded-3xl p-7 flex flex-col justify-between min-h-[240px] gap-6">
          <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <InstanceAvatar
                iconPath={featured.iconPath}
                iconDataUrl={featured.iconDataUrl}
                size={68}
              />
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="glow-pill glow-pill-accent font-mono">
                    Minecraft {featured.mcVersion}
                  </span>
                  <span className="glow-pill glow-pill-zinc capitalize">
                    {featured.loaderType}
                    {featured.loaderVersion ? ` ${featured.loaderVersion}` : ""}
                  </span>
                  {featuredStatus === "running" && (
                    <span className="glow-pill glow-pill-emerald">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                      Запущено
                    </span>
                  )}
                </div>
                <h1 className="text-3xl font-extrabold tracking-tight text-white truncate">
                  {featured.name}
                </h1>
                <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300/80">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    {featured.playtimeSeconds > 0
                      ? `В игре: ${formatPlaytime(featured.playtimeSeconds)}`
                      : "Ещё не запускалась"}
                  </span>
                  {featuredModsQuery.data && (
                    <span className="inline-flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5" />
                      Модов: {featuredModsQuery.data.length}
                    </span>
                  )}
                  {featuredWorldsQuery.data && featuredWorldsQuery.data.length > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" />
                      Миров: {featuredWorldsQuery.data.length}
                    </span>
                  )}
                  {activeAccount && (
                    <span className="inline-flex items-center gap-1.5">
                      <PlayerHeadAvatar
                        skinUrl={activeAccount.skinUrl}
                        username={activeAccount.username}
                        size={18}
                        className="!rounded-md"
                      />
                      {activeAccount.username}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Quick instance action buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openInstance(featured.id, "mods")}
                className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
              >
                <Package className="w-3.5 h-3.5 icon-wiggle-hover" />
                Моды
              </button>
              <button
                type="button"
                onClick={() => openInstance(featured.id, "worlds")}
                className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 icon-bounce-hover" />
                Миры
              </button>
              <button
                type="button"
                onClick={() => openInstance(featured.id, "screenshots")}
                className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
              >
                <Image className="w-3.5 h-3.5 icon-bounce-hover" />
                Скриншоты
              </button>
              <button
                type="button"
                onClick={() => openInstance(featured.id, "console")}
                className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5 icon-nudge-hover" />
                Консоль
              </button>
              <button
                type="button"
                onClick={() => api.openPathInExplorer(featured.dirPath)}
                className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 icon-bounce-hover" />
                Папка
              </button>
              <button
                type="button"
                onClick={() => openInstance(featured.id, "settings")}
                className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-black/45 border border-white/15 text-xs font-medium text-zinc-200 hover:text-white transition cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 icon-spin-hover" />
                Настройки
              </button>
            </div>
          </div>

          {/* Primary Launch Bar */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="text-xs text-zinc-300/80 max-w-md">
                {featured.description ||
                  "Нажмите «Играть», чтобы проверить файлы, Java и запустить сборку."}
              </div>
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("supex:open-command-palette"))
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
              >
                <Search className="w-3 h-3" />
                Быстрый поиск
                <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[10px]">
                  Ctrl+K
                </kbd>
              </button>
            </div>

            {featuredBusy ? (
              <button
                type="button"
                onClick={() => handleKill(featured.id)}
                className="group glow-pill glow-pill-red !px-7 !py-3 !text-sm cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current icon-pulse-hover" />
                Остановить
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleLaunch(featured.id)}
                className="group inline-flex items-center gap-2.5 px-8 py-3 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-sm font-extrabold shadow-2xl transition cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current icon-play-hover" />
                Играть
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="obsidian-panel rounded-3xl p-8 text-center space-y-4">
          <div className="relative z-10 space-y-3">
            <h1 className="text-2xl font-extrabold text-white">
              Добро пожаловать в Supex
            </h1>
            <p className="text-sm text-zinc-300 max-w-md mx-auto">
              Создайте свою первую сборку Minecraft или установите готовый модпак из Маркетплейса в 1 клик.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="btn-luminous px-6 py-2.5 text-sm"
              >
                <Plus className="w-4 h-4" />
                Создать инстанс
              </button>
              <button
                type="button"
                onClick={() => setPage("marketplace")}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-black/45 border border-white/15 text-sm font-semibold text-white hover:bg-black/65 cursor-pointer"
              >
                <Compass className="w-4 h-4" />
                Открыть маркетплейс
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Quick Navigation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {[
          {
            title: "Все инстансы",
            desc: `Сборок: ${instances.length}`,
            icon: Boxes,
            iconAnim: "icon-wiggle-hover",
            tone: "glow-card-green",
            onClick: () => setPage("instances"),
          },
          {
            title: "Магазин сборок",
            desc: "Готовые модпаки в 1 клик",
            icon: Compass,
            iconAnim: "icon-compass-hover",
            tone: "glow-card-blue",
            onClick: () => setPage("marketplace"),
          },
          {
            title: "Мультиплеер и P2P",
            desc: "Игра с друзьями, серверы и LAN",
            icon: Globe,
            iconAnim: "icon-pulse-hover",
            tone: "glow-card-amber",
            onClick: () => setPage("lan"),
          },
          {
            title: "Скриншот-хаб",
            desc: "Все скриншоты и быстрые ссылки",
            icon: Image,
            iconAnim: "icon-bounce-hover",
            tone: "glow-card-rose",
            onClick: () => setPage("screenshots"),
          },
          {
            title: "Аккаунты и 3D-скин",
            desc: activeAccount ? activeAccount.username : "Добавить профиль",
            icon: User,
            iconAnim: "icon-bounce-hover",
            tone: "glow-card-violet",
            onClick: () => setPage("accounts"),
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.title}
              type="button"
              onClick={card.onClick}
              className={`group glow-card ${card.tone} p-5 text-left flex flex-col items-start gap-3 cursor-pointer`}
            >
              <div className="relative z-10 glow-icon-tile text-white">
                <Icon className={`w-4 h-4 ${card.iconAnim}`} />
              </div>
              <div className="relative z-10">
                <div className="text-sm font-bold text-white">{card.title}</div>
                <div className="text-xs text-zinc-300/80 mt-0.5">{card.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Recent instances strip */}
      {instances.length > 1 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-zinc-200">Недавние сборки</h2>
            <button
              type="button"
              onClick={() => setPage("instances")}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Все сборки →
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {instances.slice(0, 6).map((inst) => (
              <div
                key={inst.id}
                onClick={() => openInstance(inst.id)}
                onContextMenu={(e) => instanceCtx.openForInstance(e, inst)}
                className="obsidian-panel rounded-2xl p-3.5 flex items-center justify-between gap-3 hover:border-white/20 transition cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <InstanceAvatar
                    iconPath={inst.iconPath}
                    iconDataUrl={inst.iconDataUrl}
                    size={40}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {inst.name}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-400">
                      {inst.mcVersion} • {inst.loaderType}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLaunch(inst.id);
                  }}
                  className="group p-2 rounded-full bg-white/10 hover:bg-white text-white hover:text-zinc-950 transition cursor-pointer shrink-0"
                  title="Играть"
                >
                  <Play className="w-3.5 h-3.5 fill-current icon-play-hover" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {instanceCtx.modals}
    </div>
  );
}
