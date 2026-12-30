import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Copy,
  Home,
  Minus,
  Plus,
  Settings,
  Square,
  Store,
  UserCog,
  Wifi,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/appStore";
import { api, formatError } from "../lib/tauri";
import { TaskDrawer } from "../components/TaskDrawer";
import { UpdateBanner } from "../components/UpdateBanner";
import { ToastContainer } from "../components/ui/ToastContainer";
import { Tooltip } from "../components/ui/Tooltip";
import { PlayerHeadAvatar } from "../components/PlayerHeadAvatar";
import { InstanceAvatar } from "../components/InstanceIconPicker";
import { useInstanceContextMenu } from "../hooks/useInstanceContextMenu";

const ACCENT_MAP: Record<string, [string, string, string]> = {
  emerald: ["#34d399", "#10b981", "16, 185, 129"],
  blue: ["#60a5fa", "#3b82f6", "59, 130, 246"],
  violet: ["#a78bfa", "#8b5cf6", "139, 92, 246"],
  amber: ["#fbbf24", "#f59e0b", "245, 158, 11"],
  rose: ["#fb7185", "#f43f5e", "244, 63, 94"],
  cyan: ["#22d3ee", "#06b6d4", "6, 182, 212"],
};

export function applyThemeAndAccent(theme: string, accentColor: string) {
  const root = document.documentElement;
  const [c400, c500, rgb] = ACCENT_MAP[accentColor] ?? ACCENT_MAP.emerald;
  root.style.setProperty("--accent-400", c400);
  root.style.setProperty("--accent-500", c500);
  root.style.setProperty("--accent-rgb", rgb);

  const isLight =
    theme === "light" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: light)").matches);
  root.classList.toggle("theme-light", isLight);
}

/**
 * Smooth circular View Transition wave radiating from the clicked button,
 * recoloring every UI element at the exact moment the luminous wave passes over it.
 */
export function applyThemeWithWave(
  theme: string,
  accentColor: string,
  origin?: { x: number; y: number }
) {
  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 2;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );
  const [, , rgb] = ACCENT_MAP[accentColor] ?? ACCENT_MAP.emerald;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void> };
  };

  if (reduceMotion || typeof doc.startViewTransition !== "function") {
    applyThemeAndAccent(theme, accentColor);
    return;
  }

  const transition = doc.startViewTransition(() => {
    applyThemeAndAccent(theme, accentColor);
  });

  transition.ready.then(() => {
    const duration = 640;
    const easing = "cubic-bezier(0.22, 1, 0.36, 1)";

    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${endRadius}px at ${x}px ${y}px)`,
        ],
      },
      {
        duration,
        easing,
        pseudoElement: "::view-transition-new(root)",
      }
    );

    // Luminous colored wave crest ring traveling along the exact clip-path edge
    const ring = document.createElement("div");
    ring.style.cssText = `
      position: fixed;
      left: ${x}px;
      top: ${y}px;
      width: 0px;
      height: 0px;
      transform: translate(-50%, -50%);
      border-radius: 9999px;
      pointer-events: none;
      z-index: 99999;
      border: 2.5px solid rgba(${rgb}, 0.95);
      box-shadow: 0 0 38px 8px rgba(${rgb}, 0.55), inset 0 0 26px 4px rgba(${rgb}, 0.35);
    `;
    document.body.appendChild(ring);
    const ringAnim = ring.animate(
      [
        { width: "0px", height: "0px", opacity: 0.95 },
        { width: `${endRadius * 2}px`, height: `${endRadius * 2}px`, opacity: 0 },
      ],
      { duration, easing }
    );
    ringAnim.onfinish = () => ring.remove();
    ringAnim.oncancel = () => ring.remove();
  });
}

export function AppShell({ children }: { children: ReactNode }) {
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);
  const selectedInstanceId = useAppStore((s) => s.selectedInstanceId);
  const openInstance = useAppStore((s) => s.openInstance);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const pushToast = useAppStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [isMaximized, setIsMaximized] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [bgImageUrl, setBgImageUrl] = useState<string | null>(null);
  const [instanceOrder, setInstanceOrder] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("supex_instance_order");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [dragState, setDragState] = useState<{
    id: string;
    startIndex: number;
    targetIndex: number;
    startY: number;
    deltaY: number;
    active: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const accountPopoverRef = useRef<HTMLDivElement>(null);
  const accountMenuPortalRef = useRef<HTMLDivElement>(null);
  const instanceCtx = useInstanceContextMenu();

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const sysInfoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: () => api.getSystemInfo(),
  });

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });

  const switchAccountMutation = useMutation({
    mutationFn: (id: string) => api.setActiveAccount(id),
    onSuccess: (acc) => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      setAccountMenuOpen(false);
      pushToast({
        type: "success",
        title: `Активный профиль: ${acc.username}`,
      });
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка смены аккаунта",
        description: formatError(e),
      }),
  });

  useEffect(() => {
    const s = settingsQuery.data;
    if (s?.backgroundType === "image" && s.backgroundImagePath) {
      api
        .loadLocalImageDataUrl(s.backgroundImagePath)
        .then((url) => setBgImageUrl(url))
        .catch(() => setBgImageUrl(null));
    } else {
      setBgImageUrl(null);
    }
  }, [settingsQuery.data?.backgroundType, settingsQuery.data?.backgroundImagePath]);

  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    applyThemeAndAccent(s.theme, s.accentColor);
  }, [settingsQuery.data]);

  useEffect(() => {
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized).catch(() => {});
    const unlistenPromise = win.onResized(() => {
      win.isMaximized().then(setIsMaximized).catch(() => {});
    });
    return () => {
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    const u1 = listen<{ page?: string; instanceId?: string }>(
      "tray://navigate",
      (ev) => {
        const { page: targetPage, instanceId } = ev.payload ?? {};
        if (targetPage === "instance-detail" && instanceId) {
          openInstance(instanceId);
        } else if (
          targetPage === "home" ||
          targetPage === "instances" ||
          targetPage === "marketplace" ||
          targetPage === "lan" ||
          targetPage === "accounts" ||
          targetPage === "settings"
        ) {
          setPage(targetPage);
        }
      }
    );

    const u2 = listen("tray://check-updates", async () => {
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
    });

    return () => {
      u1.then((fn) => fn()).catch(() => {});
      u2.then((fn) => fn()).catch(() => {});
    };
  }, [openInstance, setPage, queryClient, pushToast]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !accountPopoverRef.current?.contains(target) &&
        !accountMenuPortalRef.current?.contains(target)
      ) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [accountMenuOpen]);

  const handleMinimize = () => getCurrentWindow().minimize().catch(() => {});
  const handleToggleMaximize = () =>
    getCurrentWindow().toggleMaximize().catch(() => {});
  const handleClose = () => getCurrentWindow().close().catch(() => {});

  const accounts = accountsQuery.data ?? [];
  const activeAccount = accounts.find((a) => a.isActive) ?? accounts[0] ?? null;
  const rawInstances = instancesQuery.data ?? [];

  const instances = useMemo(() => {
    if (instanceOrder.length === 0) return rawInstances;
    const rank = new Map(instanceOrder.map((id, idx) => [id, idx]));
    return [...rawInstances].sort((a, b) => {
      const ra = rank.get(a.id) ?? 9999;
      const rb = rank.get(b.id) ?? 9999;
      return ra - rb;
    });
  }, [rawInstances, instanceOrder]);

  useEffect(() => {
    if (!dragState) return;
    const ITEM_STEP = 50;
    const total = instances.length;

    const onMove = (e: PointerEvent) => {
      const dy = e.clientY - dragState.startY;
      const active = dragState.active || Math.abs(dy) > 6;
      if (!active) return;
      const targetIndex = Math.max(
        0,
        Math.min(total - 1, dragState.startIndex + Math.round(dy / ITEM_STEP))
      );
      setDragState((prev) =>
        prev ? { ...prev, deltaY: dy, targetIndex, active: true } : null
      );
    };

    const onUp = () => {
      setDragState((prev) => {
        if (prev?.active) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 80);
          if (prev.targetIndex !== prev.startIndex) {
            const ids = instances.map((i) => i.id);
            const [moved] = ids.splice(prev.startIndex, 1);
            ids.splice(prev.targetIndex, 0, moved);
            setInstanceOrder(ids);
            localStorage.setItem("supex_instance_order", JSON.stringify(ids));
          }
        }
        return null;
      });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragState?.id, dragState?.startIndex, dragState?.startY, dragState?.active, instances]);

  const bgBlur = settingsQuery.data?.backgroundBlur ?? 8;
  const bgDim = settingsQuery.data?.backgroundDim ?? 60;
  const bgClass =
    settingsQuery.data?.backgroundType === "solid"
      ? "obsidian-solid"
      : "obsidian-grid";

  return (
    <div
      className={`relative flex flex-col h-screen w-screen overflow-hidden ${bgClass} border border-white/[0.08]`}
    >
      {/* Optional custom background image layer */}
      {bgImageUrl && (
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <img
            src={bgImageUrl}
            alt=""
            style={{ filter: `blur(${bgBlur}px)`, transform: "scale(1.06)" }}
            className="w-full h-full object-cover"
          />
          <div
            style={{ backgroundColor: `rgba(5, 6, 8, ${bgDim / 100})` }}
            className="absolute inset-0"
          />
        </div>
      )}

      {/* Custom frameless Supex titlebar (no harsh divider borders) */}
      <header
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        style={{ backgroundColor: "var(--bg-titlebar)" }}
        className="relative z-20 h-10 shrink-0 flex items-center justify-between px-3.5 backdrop-blur-md select-none"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2.5 pointer-events-none"
        >
          <img
            src="/supex-logo.png"
            alt="Supex"
            className="w-6 h-6 rounded-md object-contain"
          />
          <span className="text-xs font-bold tracking-tight">Supex</span>
          {sysInfoQuery.data?.appVersion && (
            <span className="glow-pill glow-pill-accent !py-0.5 !px-2 !text-[10px] font-mono">
              v{sysInfoQuery.data.appVersion}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleMinimize}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
            title="Свернуть"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
            title={isMaximized ? "Восстановить" : "Развернуть"}
          >
            {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-red-500/80 transition cursor-pointer"
            title="Закрыть"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Workspace body */}
      <div className="relative z-10 flex flex-1 min-h-0 overflow-hidden">
        {/* XMCL-style Compact Vertical Icon Rail (Always compact, zero divider lines) */}
        <aside
          style={{ backgroundColor: "var(--bg-rail)" }}
          className="w-[68px] shrink-0 backdrop-blur-xl flex flex-col items-center py-3 gap-2 select-none"
        >
          {/* 1. Profile Head Avatar + Switcher Popover */}
          <div ref={accountPopoverRef} className="relative flex justify-center">
            <Tooltip
              label={
                activeAccount
                  ? `${activeAccount.username} (${activeAccount.accountType})`
                  : "Войти / добавить аккаунт"
              }
            >
              <button
                type="button"
                onClick={() => setAccountMenuOpen((v) => !v)}
                className="p-0.5 rounded-2xl transition hover:scale-105 cursor-pointer"
              >
                <PlayerHeadAvatar
                  skinUrl={activeAccount?.skinUrl}
                  username={activeAccount?.username ?? "Steve"}
                  size={40}
                  className="!rounded-full"
                />
              </button>
            </Tooltip>

            {accountMenuOpen &&
              createPortal(
                <div
                  ref={accountMenuPortalRef}
                  className="fixed z-[110] left-[76px] top-[52px] w-64 rounded-2xl obsidian-modal p-2 shadow-2xl space-y-1.5"
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Профили Minecraft
                  </div>

                  <div className="max-h-52 overflow-y-auto space-y-1">
                    {accounts.length === 0 ? (
                      <div className="px-2.5 py-3 text-xs text-zinc-500 text-center">
                        Нет профилей
                      </div>
                    ) : (
                      accounts.map((acc) => (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => switchAccountMutation.mutate(acc.id)}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                            acc.isActive
                              ? "accent-active border"
                              : "hover:bg-white/[0.06] border border-transparent text-zinc-200"
                          }`}
                        >
                          <PlayerHeadAvatar
                            skinUrl={acc.skinUrl}
                            username={acc.username}
                            size={28}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">
                              {acc.username}
                            </div>
                            <div className="text-[10px] text-zinc-400 capitalize">
                              {acc.accountType}
                            </div>
                          </div>
                          {acc.isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      ))
                    )}
                  </div>

                  <div className="pt-1.5 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setPage("accounts");
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer"
                    >
                      <UserCog className="w-3.5 h-3.5" style={{ color: "var(--accent-400)" }} />
                      Аккаунты и 3D-скины
                    </button>
                  </div>
                </div>,
                document.body
              )}
          </div>

          {/* 2. Home & Marketplace */}
          <div className="flex flex-col items-center gap-1.5 mt-1">
            <Tooltip label="Главная">
              <button
                type="button"
                onClick={() => setPage("home")}
                className={`group w-11 h-11 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "home"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Home className="w-5 h-5 icon-bounce-hover" />
              </button>
            </Tooltip>

            <Tooltip label="Маркетплейс (Моды и сборки)">
              <button
                type="button"
                onClick={() => setPage("marketplace")}
                className={`group w-11 h-11 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "marketplace" || page === "marketplace-project"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Store className="w-5 h-5 icon-wiggle-hover" />
              </button>
            </Tooltip>
          </div>

          {/* Subtle divider between navigation and instances list */}
          <div className="w-7 h-[1.5px] rounded-full bg-white/15 shrink-0 my-0.5" />

          {/* 3. Scrollable & Draggable Instance Avatars (XMCL-style, strictly clipped so they never overlap bottom nav) */}
          <div className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex flex-col items-center gap-2 py-2">
            {instances.map((inst, idx) => {
              const active =
                page === "instance-detail" && selectedInstanceId === inst.id;
              const isDraggingThis = dragState?.active && dragState.id === inst.id;

              let shiftY = 0;
              if (dragState?.active && !isDraggingThis) {
                if (
                  dragState.startIndex < dragState.targetIndex &&
                  idx > dragState.startIndex &&
                  idx <= dragState.targetIndex
                ) {
                  shiftY = -50;
                } else if (
                  dragState.startIndex > dragState.targetIndex &&
                  idx >= dragState.targetIndex &&
                  idx < dragState.startIndex
                ) {
                  shiftY = 50;
                }
              }

              return (
                <div
                  key={inst.id}
                  style={{
                    transform: isDraggingThis
                      ? `translateY(${dragState.deltaY}px) scale(1.12)`
                      : `translateY(${shiftY}px)`,
                    transition: isDraggingThis
                      ? "none"
                      : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
                    zIndex: isDraggingThis ? 30 : 1,
                  }}
                  className="relative flex items-center justify-center w-full select-none"
                >
                  {active && !isDraggingThis && (
                    <span
                      style={{ backgroundColor: "var(--accent-400)" }}
                      className="absolute left-0.5 w-1 h-6 rounded-full"
                    />
                  )}
                  <Tooltip
                    label={
                      isDraggingThis
                        ? ""
                        : `${inst.name} (${inst.mcVersion}) — перетащите для сортировки`
                    }
                  >
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        setDragState({
                          id: inst.id,
                          startIndex: idx,
                          targetIndex: idx,
                          startY: e.clientY,
                          deltaY: 0,
                          active: false,
                        });
                      }}
                      onClick={() => {
                        if (suppressNextClickRef.current) return;
                        openInstance(inst.id);
                      }}
                      onContextMenu={(e) => instanceCtx.openForInstance(e, inst)}
                      className={`p-0.5 rounded-2xl border-2 transition cursor-pointer ${
                        isDraggingThis
                          ? "border-[var(--accent-400)] cursor-grabbing"
                          : active
                            ? "border-[var(--accent-400)] hover:scale-105"
                            : "border-transparent opacity-85 hover:opacity-100 hover:scale-105"
                      }`}
                    >
                      <InstanceAvatar
                        iconPath={inst.iconPath}
                        iconDataUrl={inst.iconDataUrl}
                        size={38}
                      />
                    </button>
                  </Tooltip>
                </div>
              );
            })}

            <Tooltip label="Создать инстанс (Ctrl+N)">
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="group w-10 h-10 rounded-2xl border border-dashed border-white/15 flex items-center justify-center text-zinc-400 hover:text-white hover:border-white/35 transition cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4 icon-plus-hover" />
              </button>
            </Tooltip>
          </div>

          {/* 4. Bottom: Servers/LAN & Global Settings (pinned, never overlapped by scrolled instances) */}
          <div className="shrink-0 relative z-20 w-full flex flex-col items-center gap-1.5 pt-2">
            <Tooltip label="Серверы и LAN">
              <button
                type="button"
                onClick={() => setPage("lan")}
                className={`group w-11 h-11 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "lan"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Wifi className="w-5 h-5 icon-pulse-hover" />
              </button>
            </Tooltip>

            <Tooltip label="Глобальные настройки">
              <button
                type="button"
                onClick={() => setPage("settings")}
                className={`group w-11 h-11 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "settings"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Settings className="w-5 h-5 icon-spin-hover" />
              </button>
            </Tooltip>
          </div>
        </aside>

        {/* Main viewport */}
        <main className="flex-1 overflow-y-auto relative">
          <div className="max-w-6xl mx-auto p-6">
            <UpdateBanner />
            {children}
          </div>
        </main>
      </div>

      <ToastContainer />
      <TaskDrawer />
      {instanceCtx.modals}
    </div>
  );
}
