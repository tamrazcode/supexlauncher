import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  Camera,
  Compass,
  Globe,
  Home,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  User,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { InstanceAvatar } from "./InstanceIconPicker";
import { PlayerHeadAvatar } from "./PlayerHeadAvatar";

interface PaletteItem {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  keywords?: string;
  icon: React.ReactNode;
  actionLabel?: string;
  onSelect: () => void;
  onSecondary?: () => void;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const openInstance = useAppStore((s) => s.openInstance);
  const setPage = useAppStore((s) => s.setPage);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const pushToast = useAppStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
    enabled: open,
  });

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
    enabled: open,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    const onCustomOpen = () => setOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("supex:open-command-palette", onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("supex:open-command-palette", onCustomOpen);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];

    for (const inst of instancesQuery.data ?? []) {
      list.push({
        id: `inst:${inst.id}`,
        section: "Инстансы",
        title: inst.name,
        subtitle: `Minecraft ${inst.mcVersion} • ${inst.loaderType}`,
        keywords: `${inst.name} ${inst.mcVersion} ${inst.loaderType}`,
        icon: (
          <InstanceAvatar
            iconPath={inst.iconPath}
            iconDataUrl={inst.iconDataUrl}
            size={28}
          />
        ),
        actionLabel: "Играть",
        onSelect: () => {
          setOpen(false);
          openInstance(inst.id);
        },
        onSecondary: async () => {
          setOpen(false);
          try {
            await api.launchInstance(inst.id);
          } catch (err) {
            pushToast({
              type: "error",
              title: "Ошибка запуска",
              description: formatError(err),
            });
          }
        },
      });
    }

    for (const acc of accountsQuery.data ?? []) {
      list.push({
        id: `acc:${acc.id}`,
        section: "Аккаунты",
        title: acc.username,
        subtitle: acc.isActive ? "Активный профиль" : acc.accountType,
        keywords: `${acc.username} ${acc.accountType} account profile`,
        icon: (
          <PlayerHeadAvatar
            skinUrl={acc.skinUrl}
            username={acc.username}
            size={26}
            className="!rounded-lg"
          />
        ),
        onSelect: async () => {
          setOpen(false);
          try {
            await api.setActiveAccount(acc.id);
            await queryClient.invalidateQueries({ queryKey: ["accounts"] });
            pushToast({
              type: "success",
              title: `Активный профиль: ${acc.username}`,
            });
          } catch (err) {
            pushToast({
              type: "error",
              title: "Ошибка смены аккаунта",
              description: formatError(err),
            });
          }
        },
      });
    }

    list.push(
      {
        id: "nav:home",
        section: "Навигация",
        title: "Главная",
        keywords: "home главная",
        icon: <Home className="w-4 h-4 text-zinc-300" />,
        onSelect: () => {
          setOpen(false);
          setPage("home");
        },
      },
      {
        id: "nav:instances",
        section: "Навигация",
        title: "Все инстансы",
        keywords: "instances сборки инстансы",
        icon: <Boxes className="w-4 h-4 text-emerald-400" />,
        onSelect: () => {
          setOpen(false);
          setPage("instances");
        },
      },
      {
        id: "nav:marketplace",
        section: "Навигация",
        title: "Магазин сборок",
        keywords: "marketplace modrinth curseforge модпаки магазин",
        icon: <Compass className="w-4 h-4 text-sky-400" />,
        onSelect: () => {
          setOpen(false);
          setPage("marketplace");
        },
      },
      {
        id: "nav:lan",
        section: "Навигация",
        title: "Мультиплеер и P2P",
        keywords: "multiplayer p2p lan servers серверы",
        icon: <Globe className="w-4 h-4 text-amber-400" />,
        onSelect: () => {
          setOpen(false);
          setPage("lan");
        },
      },
      {
        id: "nav:screenshots",
        section: "Навигация",
        title: "Скриншот-хаб",
        keywords: "screenshots gallery скриншоты галерея",
        icon: <Camera className="w-4 h-4 text-cyan-400" />,
        onSelect: () => {
          setOpen(false);
          setPage("screenshots");
        },
      },
      {
        id: "nav:accounts",
        section: "Навигация",
        title: "Аккаунты и 3D-скины",
        keywords: "accounts profiles skins скины профили",
        icon: <User className="w-4 h-4 text-violet-400" />,
        onSelect: () => {
          setOpen(false);
          setPage("accounts");
        },
      },
      {
        id: "nav:settings",
        section: "Навигация",
        title: "Настройки",
        keywords: "settings настройки java theme",
        icon: <Settings className="w-4 h-4 text-zinc-300" />,
        onSelect: () => {
          setOpen(false);
          setPage("settings");
        },
      },
      {
        id: "act:create-instance",
        section: "Действия",
        title: "Создать новый инстанс",
        subtitle: "Ctrl+N",
        keywords: "create new instance создать сборку",
        icon: <Plus className="w-4 h-4 text-emerald-400" />,
        onSelect: () => {
          setOpen(false);
          setCreateModalOpen(true);
        },
      },
      {
        id: "act:check-updates",
        section: "Действия",
        title: "Проверить обновления Supex",
        keywords: "update check обновления",
        icon: <RefreshCw className="w-4 h-4 text-sky-400" />,
        onSelect: async () => {
          setOpen(false);
          try {
            const info = await api.checkForUpdates();
            queryClient.setQueryData(["app-update"], info);
            pushToast({
              type: info.hasUpdate ? "info" : "success",
              title: info.hasUpdate
                ? `Доступно обновление Supex v${info.latestVersion}`
                : `У вас последняя версия (v${info.currentVersion})`,
            });
          } catch (err) {
            pushToast({
              type: "error",
              title: "Не удалось проверить обновления",
              description: formatError(err),
            });
          }
        },
      },
      {
        id: "act:gc",
        section: "Действия",
        title: "Очистить неиспользуемый кэш (GC)",
        keywords: "gc cache clean очистить кэш",
        icon: <Trash2 className="w-4 h-4 text-amber-400" />,
        onSelect: async () => {
          setOpen(false);
          try {
            const rep = await api.runStorageGc();
            pushToast({
              type: "success",
              title: `Удалено файлов: ${rep.removedFiles}`,
              description: `Освобождено ${(rep.freedBytes / 1024 / 1024).toFixed(1)} МБ`,
            });
          } catch (err) {
            pushToast({
              type: "error",
              title: "Ошибка очистки кэша",
              description: formatError(err),
            });
          }
        },
      }
    );

    return list;
  }, [
    instancesQuery.data,
    accountsQuery.data,
    openInstance,
    pushToast,
    queryClient,
    setCreateModalOpen,
    setPage,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.subtitle ?? "").toLowerCase().includes(q) ||
        (i.keywords ?? "").toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] bg-black/65 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
      onClick={() => setOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-3xl border border-white/15 bg-[#101218] shadow-[0_32px_90px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) =>
                  filtered.length ? (i + 1) % filtered.length : 0
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) =>
                  filtered.length
                    ? (i - 1 + filtered.length) % filtered.length
                    : 0
                );
              } else if (e.key === "Enter" && filtered[activeIdx]) {
                e.preventDefault();
                filtered[activeIdx].onSelect();
              }
            }}
            placeholder="Поиск инстансов, аккаунтов, страниц и команд..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 outline-none"
          />
          <kbd className="px-2 py-0.5 rounded-lg border border-white/10 bg-white/[0.05] text-[10px] font-mono text-zinc-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              Ничего не найдено
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevSection = idx > 0 ? filtered[idx - 1].section : null;
              const showSection = item.section !== prevSection;
              const active = idx === activeIdx;
              return (
                <div key={item.id}>
                  {showSection && (
                    <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      {item.section}
                    </div>
                  )}
                  <div
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => item.onSelect()}
                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-2xl cursor-pointer transition ${
                      active
                        ? "bg-white/[0.09] text-white"
                        : "text-zinc-300 hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-7 h-7 rounded-xl bg-white/[0.05] flex items-center justify-center shrink-0">
                        {item.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">
                          {item.title}
                        </div>
                        {item.subtitle && (
                          <div className="text-[11px] text-zinc-400 truncate">
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                    </div>
                    {item.onSecondary && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          item.onSecondary?.();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-zinc-950 text-[11px] font-bold hover:bg-zinc-200 transition cursor-pointer shrink-0"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        {item.actionLabel ?? "Запуск"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
