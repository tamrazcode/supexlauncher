import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  ChevronDown,
  Copy,
  Globe,
  Home,
  LogOut,
  Minus,
  Pencil,
  Plus,
  Settings,
  Square,
  Store,
  Trash2,
  UserCog,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/appStore";
import { api, formatError } from "../lib/tauri";
import { TaskDrawer } from "../components/TaskDrawer";
import { UpdateBanner } from "../components/UpdateBanner";
import { CommandPalette } from "../components/CommandPalette";
import { ToastContainer } from "../components/ui/ToastContainer";
import { Tooltip } from "../components/ui/Tooltip";
import { ContextMenu, type ContextMenuItem } from "../components/ui/ContextMenu";
import { PlayerHeadAvatar } from "../components/PlayerHeadAvatar";
import { InstanceAvatar } from "../components/InstanceIconPicker";
import { useInstanceContextMenu } from "../hooks/useInstanceContextMenu";
import {
  getGroupColor,
  loadGroups,
  loadRailOrder,
  saveGroups,
  saveRailOrder,
  type InstanceGroup,
} from "../lib/instanceGroups";
import {
  GroupEditorModal,
  GroupIconAvatar,
} from "../components/GroupEditorModal";

const ACCENT_MAP: Record<string, [string, string, string, string]> = {
  emerald: ["#34d399", "#10b981", "16, 185, 129", "none"],
  blue: ["#60a5fa", "#3b82f6", "59, 130, 246", "hue-rotate(60deg) saturate(1.15)"],
  violet: ["#a78bfa", "#8b5cf6", "139, 92, 246", "hue-rotate(115deg) saturate(1.1)"],
  amber: ["#fbbf24", "#f59e0b", "245, 158, 11", "hue-rotate(-118deg) saturate(1.35) brightness(1.06)"],
  rose: ["#fb7185", "#f43f5e", "244, 63, 94", "hue-rotate(192deg) saturate(1.25)"],
  cyan: ["#22d3ee", "#06b6d4", "6, 182, 212", "hue-rotate(30deg) saturate(1.1)"],
};

export function applyThemeAndAccent(theme: string, accentColor: string) {
  const root = document.documentElement;
  const [c400, c500, rgb, logoFilter] = ACCENT_MAP[accentColor] ?? ACCENT_MAP.emerald;
  root.style.setProperty("--accent-400", c400);
  root.style.setProperty("--accent-500", c500);
  root.style.setProperty("--accent-rgb", rgb);
  root.style.setProperty("--logo-filter", logoFilter);

  const isLight =
    theme === "light" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: light)").matches);
  root.classList.toggle("theme-light", isLight);

  api.setAppAccentIcon(accentColor).catch(() => {});
}

let activeWaveRaf = 0;

/**
 * Single seamless color wave from click origin (x, y):
 * 1) Color fills outward from (x, y) while switching theme underneath;
 * 2) Immediately dissolves outward from the exact same (x, y) with zero flash or second fill.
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

  if (activeWaveRaf) {
    cancelAnimationFrame(activeWaveRaf);
    activeWaveRaf = 0;
  }
  document.getElementById("supex-theme-wash")?.remove();

  if (reduceMotion) {
    applyThemeAndAccent(theme, accentColor);
    return;
  }

  const expandMs = 340;
  const dissolveMs = 420;
  const feather = 140;

  const wash = document.createElement("div");
  wash.id = "supex-theme-wash";
  wash.style.cssText = `
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 99998;
    background: rgba(${rgb}, 0.24);
    will-change: mask-image, -webkit-mask-image;
  `;
  document.body.appendChild(wash);

  let themeApplied = false;
  const start = performance.now();

  const tick = (now: number) => {
    if (!wash.isConnected) return;
    const elapsed = now - start;

    if (elapsed < expandMs) {
      // Phase 1: fill outward from (x, y)
      const t = elapsed / expandMs;
      const eased = 1 - Math.pow(1 - t, 3);
      const outerR = eased * (endRadius + feather);
      const solidEdge = Math.max(0, outerR - feather);
      const mask = `radial-gradient(circle at ${x}px ${y}px, #000 ${solidEdge.toFixed(1)}px, transparent ${outerR.toFixed(1)}px)`;
      wash.style.webkitMaskImage = mask;
      wash.style.maskImage = mask;

      // Switch theme cleanly once the wave covers the viewport center
      if (!themeApplied && t >= 0.65) {
        themeApplied = true;
        applyThemeAndAccent(theme, accentColor);
      }

      activeWaveRaf = requestAnimationFrame(tick);
      return;
    }

    if (!themeApplied) {
      themeApplied = true;
      applyThemeAndAccent(theme, accentColor);
    }

    // Phase 2: dissolve immediately from the exact same (x, y) outward
    const dissolveT = Math.min(1, (elapsed - expandMs) / dissolveMs);
    const eased = 1 - Math.pow(1 - dissolveT, 3);
    // Starts at -feather (so innerR + feather == 0 -> 100% solid, zero seam/flash)
    const innerR = -feather + eased * (endRadius + feather * 2);
    const opaqueEdge = innerR + feather;
    const mask = `radial-gradient(circle at ${x}px ${y}px, transparent ${Math.max(0, innerR).toFixed(1)}px, #000 ${Math.max(0, opaqueEdge).toFixed(1)}px)`;
    wash.style.webkitMaskImage = mask;
    wash.style.maskImage = mask;

    if (dissolveT < 1) {
      activeWaveRaf = requestAnimationFrame(tick);
    } else {
      activeWaveRaf = 0;
      wash.remove();
    }
  };

  activeWaveRaf = requestAnimationFrame(tick);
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
  const [groups, setGroups] = useState<InstanceGroup[]>(() => loadGroups());
  const [railOrder, setRailOrder] = useState<string[]>(() => loadRailOrder());
  const [groupModal, setGroupModal] = useState<{
    open: boolean;
    editing: InstanceGroup | null;
    initialInstanceId?: string | null;
  }>({ open: false, editing: null, initialInstanceId: null });
  const [groupMenu, setGroupMenu] = useState<{
    x: number;
    y: number;
    group: InstanceGroup;
  } | null>(null);
  const [dragState, setDragState] = useState<{
    kind: "inst" | "group";
    id: string;
    fromGroupId: string | null;
    startY: number;
    deltaY: number;
    hoverKey: string | null;
    hoverGroupId: string | null;
    active: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const accountPopoverRef = useRef<HTMLDivElement>(null);
  const accountMenuPortalRef = useRef<HTMLDivElement>(null);
  const railScrollRef = useRef<HTMLDivElement>(null);
  const [railIndicator, setRailIndicator] = useState<{
    y: number;
    visible: boolean;
  }>({ y: 0, visible: false });
  const instanceCtx = useInstanceContextMenu();

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const settingsQuery = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getAppSettings(),
  });

  useEffect(() => {
    const container = railScrollRef.current;
    if (
      !container ||
      page !== "instance-detail" ||
      !selectedInstanceId ||
      dragState?.active
    ) {
      setRailIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const measure = () => {
      const target = container.querySelector(
        `[data-rail-inst-id="${CSS.escape(selectedInstanceId)}"]`
      ) as HTMLElement | null;
      if (!target) {
        setRailIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const cRect = container.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      const y = tRect.top - cRect.top + container.scrollTop + tRect.height / 2 - 14;
      setRailIndicator({ y, visible: true });
    };

    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [page, selectedInstanceId, instancesQuery.data, groups, railOrder, dragState?.active]);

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

  const deleteAccountMutation = useMutation({
    mutationFn: (id: string) => api.deleteAccount(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      pushToast({
        type: "info",
        title: "Вы вышли из профиля",
      });
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка выхода",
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
    const onGroupsUpdated = () => {
      setGroups(loadGroups());
      setRailOrder(loadRailOrder());
    };
    const onCreateGroupForInst = (ev: Event) => {
      const detail = (ev as CustomEvent<{ instanceId?: string }>).detail;
      setGroupModal({
        open: true,
        editing: null,
        initialInstanceId: detail?.instanceId ?? null,
      });
    };
    window.addEventListener("supex:groups-updated", onGroupsUpdated);
    window.addEventListener(
      "supex:create-group-for-instance",
      onCreateGroupForInst
    );
    return () => {
      window.removeEventListener("supex:groups-updated", onGroupsUpdated);
      window.removeEventListener(
        "supex:create-group-for-instance",
        onCreateGroupForInst
      );
    };
  }, []);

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
  const instanceById = useMemo(
    () => new Map(rawInstances.map((i) => [i.id, i])),
    [rawInstances]
  );

  const groupedInstIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of groups) {
      for (const id of g.instanceIds) {
        if (instanceById.has(id)) set.add(id);
      }
    }
    return set;
  }, [groups, instanceById]);

  type RailEntry =
    | { key: string; kind: "group"; group: InstanceGroup }
    | { key: string; kind: "inst"; inst: (typeof rawInstances)[number] };

  const railEntries: RailEntry[] = useMemo(() => {
    const map = new Map<string, RailEntry>();
    for (const g of groups) {
      map.set(`group:${g.id}`, { key: `group:${g.id}`, kind: "group", group: g });
    }
    for (const inst of rawInstances) {
      if (!groupedInstIds.has(inst.id)) {
        map.set(`inst:${inst.id}`, { key: `inst:${inst.id}`, kind: "inst", inst });
      }
    }
    const ordered: RailEntry[] = [];
    for (const key of railOrder) {
      const entry = map.get(key);
      if (entry) {
        ordered.push(entry);
        map.delete(key);
      }
    }
    for (const entry of map.values()) {
      ordered.push(entry);
    }
    return ordered;
  }, [groups, rawInstances, groupedInstIds, railOrder]);

  const persistGroups = (next: InstanceGroup[]) => {
    setGroups(next);
    saveGroups(next);
  };

  const persistRailOrder = (next: string[]) => {
    setRailOrder(next);
    saveRailOrder(next);
  };

  const toggleGroupCollapsed = (groupId: string) => {
    persistGroups(
      groups.map((g) =>
        g.id === groupId ? { ...g, collapsed: !g.collapsed } : g
      )
    );
  };

  const deleteGroup = (groupId: string) => {
    persistGroups(groups.filter((g) => g.id !== groupId));
    persistRailOrder(railOrder.filter((k) => k !== `group:${groupId}`));
  };

  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      const dy = e.clientY - dragState.startY;
      const active = dragState.active || Math.abs(dy) > 6;
      if (!active) return;

      const myKey = `${dragState.kind}:${dragState.id}`;
      let hoverKey: string | null = null;
      let hoverGroupId: string | null = null;

      // Check group drop target via elementsFromPoint (groups don't shift away when dropping into them)
      const els = document.elementsFromPoint(e.clientX, e.clientY);
      for (const el of els) {
        const htmlEl = el as HTMLElement;
        if (!hoverGroupId && htmlEl.dataset?.dropGroupId) {
          if (!(dragState.kind === "group" && htmlEl.dataset.dropGroupId === dragState.id)) {
            hoverGroupId = htmlEl.dataset.dropGroupId;
          }
        }
      }

      // Compute hoverKey using untransformed layout slots (offsetTop) so CSS translateY never causes oscillation/jitter
      const container = railScrollRef.current;
      if (container) {
        const cRect = container.getBoundingClientRect();
        const cursorY = e.clientY - cRect.top + container.scrollTop;
        const slotEls = Array.from(
          container.querySelectorAll<HTMLElement>(":scope > [data-rail-key]")
        );
        for (const slot of slotEls) {
          const key = slot.dataset.railKey;
          if (!key || key === myKey) continue;
          const top = slot.offsetTop;
          const bottom = top + slot.offsetHeight;
          if (cursorY >= top - 5 && cursorY <= bottom + 5) {
            hoverKey = key;
            break;
          }
        }
      }

      setDragState((prev) =>
        prev ? { ...prev, deltaY: dy, hoverKey, hoverGroupId, active: true } : null
      );
    };

    const onUp = () => {
      setDragState((prev) => {
        if (prev?.active) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 80);

          if (prev.kind === "inst") {
            // 1. Dropped onto a group -> move instance into that group
            if (prev.hoverGroupId && prev.hoverGroupId !== prev.fromGroupId) {
              const targetGid = prev.hoverGroupId;
              const nextGroups = groups.map((g) => {
                const cleaned = g.instanceIds.filter((id) => id !== prev.id);
                if (g.id === targetGid) {
                  return { ...g, collapsed: false, instanceIds: [...cleaned, prev.id] };
                }
                return { ...g, instanceIds: cleaned };
              });
              persistGroups(nextGroups);
              return null;
            }

            // 2. Dragged out of a group onto top-level rail
            if (prev.fromGroupId && prev.hoverGroupId !== prev.fromGroupId) {
              const nextGroups = groups.map((g) =>
                g.id === prev.fromGroupId
                  ? { ...g, instanceIds: g.instanceIds.filter((id) => id !== prev.id) }
                  : g
              );
              persistGroups(nextGroups);
              const keys = railEntries.map((r) => r.key).filter((k) => k !== `inst:${prev.id}`);
              const insertAt = prev.hoverKey ? keys.indexOf(prev.hoverKey) : keys.length;
              keys.splice(insertAt >= 0 ? insertAt : keys.length, 0, `inst:${prev.id}`);
              persistRailOrder(keys);
              return null;
            }

            // 3. Reorder standalone top-level instance
            if (!prev.fromGroupId && prev.hoverKey && prev.hoverKey !== `inst:${prev.id}`) {
              const keys = railEntries.map((r) => r.key);
              const fromIdx = keys.indexOf(`inst:${prev.id}`);
              const toIdx = keys.indexOf(prev.hoverKey);
              if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
                const [moved] = keys.splice(fromIdx, 1);
                keys.splice(toIdx, 0, moved);
                persistRailOrder(keys);
              }
            }
          } else if (prev.kind === "group") {
            // Reorder group among top-level rail items
            const myKey = `group:${prev.id}`;
            if (prev.hoverKey && prev.hoverKey !== myKey) {
              const keys = railEntries.map((r) => r.key);
              const fromIdx = keys.indexOf(myKey);
              const toIdx = keys.indexOf(prev.hoverKey);
              if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
                const [moved] = keys.splice(fromIdx, 1);
                keys.splice(toIdx, 0, moved);
                persistRailOrder(keys);
              }
            }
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
  }, [dragState?.id, dragState?.kind, dragState?.fromGroupId, dragState?.startY, dragState?.active, groups, railEntries]);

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

      {/* Seamless transparent Supex titlebar (blends with background, no version badge) */}
      <header
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        className="relative z-20 h-11 shrink-0 flex items-center justify-between px-4 select-none bg-transparent"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2.5 pointer-events-none"
        >
          <img
            src="/supex-logo.png"
            alt="Supex"
            style={{ filter: "var(--logo-filter, none)" }}
            className="w-6 h-6 rounded-md object-contain transition-[filter] duration-300"
          />
          <span className="text-sm font-bold tracking-tight">Supex</span>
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
        {/* Seamless XMCL-style Vertical Icon Rail (no backdrop box, clean breathing room, larger icons) */}
        <aside className="w-[82px] shrink-0 flex flex-col items-center py-2.5 gap-2 select-none bg-transparent">
          {/* 1. Profile Head Avatar + Switcher Popover */}
          <div ref={accountPopoverRef} className="relative flex justify-center">
            <Tooltip
              label={
                accountMenuOpen
                  ? ""
                  : activeAccount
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
                  size={44}
                  className="!rounded-full"
                />
              </button>
            </Tooltip>

            {accountMenuOpen &&
              createPortal(
                <div
                  ref={accountMenuPortalRef}
                  className="fixed z-[110] left-[76px] top-[52px] w-72 rounded-2xl solid-popover p-2.5 shadow-2xl space-y-2"
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Профили Minecraft
                  </div>

                  <div className="max-h-56 overflow-y-auto space-y-1">
                    {accounts.length === 0 ? (
                      <div className="px-2.5 py-3 text-xs text-zinc-500 text-center">
                        Нет профилей
                      </div>
                    ) : (
                      accounts.map((acc) => (
                        <div
                          key={acc.id}
                          className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl transition ${
                            acc.isActive
                              ? "accent-active border"
                              : "hover:bg-white/[0.06] border border-transparent text-zinc-200"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => switchAccountMutation.mutate(acc.id)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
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
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            {acc.isActive && <Check className="w-3.5 h-3.5" />}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteAccountMutation.mutate(acc.id);
                              }}
                              className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/15 hover:text-red-300 transition cursor-pointer"
                              title="Выйти из профиля"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="pt-1.5 border-t border-white/[0.08] space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setPage("accounts");
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" style={{ color: "var(--accent-400)" }} />
                      Добавить профиль
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setPage("accounts");
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:bg-white/[0.06] transition cursor-pointer"
                    >
                      <UserCog className="w-3.5 h-3.5" style={{ color: "var(--accent-400)" }} />
                      Аккаунты и 3D-скины
                    </button>
                  </div>
                </div>,
                document.body
              )}
          </div>

          {/* 2. Home & Modpacks Store */}
          <div className="flex flex-col items-center gap-2 mt-1">
            <Tooltip label="Главная">
              <button
                type="button"
                onClick={() => setPage("home")}
                className={`group w-12 h-12 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "home"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Home className="w-[22px] h-[22px] icon-bounce-hover" />
              </button>
            </Tooltip>

            <Tooltip label="Магазин сборок">
              <button
                type="button"
                onClick={() => setPage("marketplace")}
                className={`group w-12 h-12 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "marketplace" || page === "marketplace-project"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Store className="w-[22px] h-[22px] icon-wiggle-hover" />
              </button>
            </Tooltip>
          </div>

          {/* Subtle divider between navigation and instances/groups list */}
          <div className="w-8 h-[1.5px] rounded-full bg-white/15 shrink-0 my-1" />

          {/* 3. Scrollable & Draggable Instances + Groups (strictly clipped) */}
          <div
            ref={railScrollRef}
            className="relative flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex flex-col items-center gap-2.5 py-1.5"
          >
            <span
              aria-hidden="true"
              style={{
                backgroundColor: "var(--accent-400)",
                transform: `translateY(${railIndicator.y}px) scaleY(${railIndicator.visible ? 1 : 0.4})`,
                opacity: railIndicator.visible ? 1 : 0,
              }}
              className="pointer-events-none absolute left-1 top-0 z-20 w-1 h-7 rounded-full transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
            />
            {(() => {
              const dragKey = dragState?.active
                ? `${dragState.kind}:${dragState.id}`
                : null;
              const dragFromIdx = dragKey
                ? railEntries.findIndex((r) => r.key === dragKey)
                : -1;
              const dragHoverIdx =
                dragState?.active && dragState.hoverKey
                  ? railEntries.findIndex((r) => r.key === dragState.hoverKey)
                  : -1;

              const computeShiftY = (idx: number, isThis?: boolean): number => {
                if (!dragState?.active || isThis || dragFromIdx < 0 || dragHoverIdx < 0) {
                  return 0;
                }
                if (dragFromIdx < dragHoverIdx && idx > dragFromIdx && idx <= dragHoverIdx) {
                  return -58;
                }
                if (dragFromIdx > dragHoverIdx && idx >= dragHoverIdx && idx < dragFromIdx) {
                  return 58;
                }
                return 0;
              };

              return railEntries.map((entry, entryIdx) => {
              if (entry.kind === "group") {
                const g = entry.group;
                const col = getGroupColor(g.color);
                const memberInstances = g.instanceIds
                  .map((id) => instanceById.get(id))
                  .filter((x): x is NonNullable<typeof x> => Boolean(x));
                const isDraggingThis =
                  dragState?.active &&
                  dragState.kind === "group" &&
                  dragState.id === g.id;
                const isDropTarget =
                  dragState?.active &&
                  dragState.kind === "inst" &&
                  dragState.hoverGroupId === g.id;
                const shiftY = computeShiftY(entryIdx, isDraggingThis);

                return (
                  <div
                    key={entry.key}
                    data-rail-key={entry.key}
                    data-drop-group-id={g.id}
                    style={{
                      transform: isDraggingThis
                        ? `translateY(${dragState.deltaY}px) scale(1.06)`
                        : `translateY(${shiftY}px)`,
                      transition: isDraggingThis
                        ? "none"
                        : "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
                      pointerEvents: isDraggingThis ? "none" : undefined,
                      zIndex: isDraggingThis ? 30 : 1,
                      backgroundColor: !g.collapsed
                        ? `rgba(${col.rgb}, 0.08)`
                        : undefined,
                      borderColor: isDropTarget
                        ? col.hex
                        : !g.collapsed
                          ? `rgba(${col.rgb}, 0.3)`
                          : "transparent",
                    }}
                    className={`w-[58px] rounded-2xl border flex flex-col items-center py-1 transition-all duration-300 select-none ${
                      isDropTarget ? "scale-105" : ""
                    }`}
                  >
                    <Tooltip
                      label={
                        isDraggingThis
                          ? ""
                          : `${g.name} (${memberInstances.length}) — ЛКМ раскрыть, ПКМ настроить`
                      }
                    >
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          setDragState({
                            kind: "group",
                            id: g.id,
                            fromGroupId: null,
                            startY: e.clientY,
                            deltaY: 0,
                            hoverKey: null,
                            hoverGroupId: null,
                            active: false,
                          });
                        }}
                        onClick={() => {
                          if (suppressNextClickRef.current) return;
                          toggleGroupCollapsed(g.id);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setGroupMenu({ x: e.clientX, y: e.clientY, group: g });
                        }}
                        className={`relative rounded-2xl transition hover:scale-105 cursor-pointer ${
                          isDraggingThis ? "cursor-grabbing" : ""
                        }`}
                      >
                        <GroupIconAvatar icon={g.icon} color={g.color} size={44} />
                        <span
                          style={{ backgroundColor: col.hex }}
                          className="absolute -bottom-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold text-zinc-950 flex items-center justify-center shadow"
                        >
                          {g.collapsed ? (
                            memberInstances.length
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </span>
                      </button>
                    </Tooltip>

                    {/* Nested instances with smooth collapse/expand animation */}
                    <div
                      className={`grid w-full transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
                        g.collapsed
                          ? "grid-rows-[0fr] opacity-0 pointer-events-none"
                          : "grid-rows-[1fr] opacity-100"
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="flex flex-col items-center gap-2 pt-2 pb-1">
                          {memberInstances.length === 0 ? (
                            <div className="text-[9px] text-zinc-500 text-center px-1 leading-tight">
                              Перетащите сюда
                            </div>
                          ) : (
                            memberInstances.map((inst) => {
                              const active =
                                page === "instance-detail" &&
                                selectedInstanceId === inst.id;
                              const isDragChild =
                                dragState?.active &&
                                dragState.kind === "inst" &&
                                dragState.id === inst.id;
                              return (
                                <Tooltip
                                  key={inst.id}
                                  label={
                                    isDragChild
                                      ? ""
                                      : `${inst.name} (${inst.mcVersion})`
                                  }
                                >
                                  <button
                                    type="button"
                                    data-rail-inst-id={!g.collapsed ? inst.id : undefined}
                                    style={{
                                      transform: isDragChild
                                        ? `translateY(${dragState.deltaY}px) scale(1.1)`
                                        : undefined,
                                      transition: isDragChild ? "none" : undefined,
                                      zIndex: isDragChild ? 35 : 2,
                                    }}
                                    onPointerDown={(e) => {
                                      e.stopPropagation();
                                      if (e.button !== 0) return;
                                      setDragState({
                                        kind: "inst",
                                        id: inst.id,
                                        fromGroupId: g.id,
                                        startY: e.clientY,
                                        deltaY: 0,
                                        hoverKey: null,
                                        hoverGroupId: g.id,
                                        active: false,
                                      });
                                    }}
                                    onClick={() => {
                                      if (suppressNextClickRef.current) return;
                                      openInstance(inst.id);
                                    }}
                                    onContextMenu={(e) =>
                                      instanceCtx.openForInstance(e, inst)
                                    }
                                    className={`p-0.5 rounded-xl border-2 transition cursor-pointer ${
                                      active
                                        ? "border-[var(--accent-400)]"
                                        : "border-transparent opacity-90 hover:opacity-100 hover:scale-105"
                                    }`}
                                  >
                                    <InstanceAvatar
                                      iconPath={inst.iconPath}
                                      iconDataUrl={inst.iconDataUrl}
                                      size={38}
                                    />
                                  </button>
                                </Tooltip>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              }

              // Standalone instance
              const inst = entry.inst;
              const active =
                page === "instance-detail" && selectedInstanceId === inst.id;
              const isDraggingThis =
                dragState?.active &&
                dragState.kind === "inst" &&
                dragState.id === inst.id;
              const isHoveredDrop =
                dragState?.active &&
                dragState.hoverKey === entry.key &&
                !isDraggingThis;
              const shiftY = computeShiftY(entryIdx, isDraggingThis);

              return (
                <div
                  key={entry.key}
                  data-rail-key={entry.key}
                  data-rail-inst-id={inst.id}
                  style={{
                    transform: isDraggingThis
                      ? `translateY(${dragState.deltaY}px) scale(1.12)`
                      : `translateY(${shiftY}px)`,
                    transition: isDraggingThis
                      ? "none"
                      : "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
                    pointerEvents: isDraggingThis ? "none" : undefined,
                    zIndex: isDraggingThis ? 30 : 1,
                  }}
                  className="relative flex items-center justify-center w-full select-none"
                >
                  {isHoveredDrop && (
                    <span
                      style={{ backgroundColor: "var(--accent-400)" }}
                      className="absolute top-0 w-8 h-0.5 rounded-full"
                    />
                  )}
                  <Tooltip
                    label={
                      isDraggingThis
                        ? ""
                        : `${inst.name} (${inst.mcVersion}) — перетащите для сортировки или в группу`
                    }
                  >
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        setDragState({
                          kind: "inst",
                          id: inst.id,
                          fromGroupId: null,
                          startY: e.clientY,
                          deltaY: 0,
                          hoverKey: null,
                          hoverGroupId: null,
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
                        size={44}
                      />
                    </button>
                  </Tooltip>
                </div>
              );
            });
            })()}

            <Tooltip label="Создать инстанс (Ctrl+N)">
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="group w-11 h-11 rounded-2xl border border-dashed border-white/15 flex items-center justify-center text-zinc-400 hover:text-white hover:border-white/35 transition cursor-pointer shrink-0"
              >
                <Plus className="w-5 h-5 icon-plus-hover" />
              </button>
            </Tooltip>
          </div>

          {/* 4. Bottom: Multiplayer/P2P & Global Settings (pinned, larger icons) */}
          <div className="shrink-0 relative z-20 w-full flex flex-col items-center gap-2 pt-2">
            <Tooltip label="Мультиплеер и P2P">
              <button
                type="button"
                onClick={() => setPage("lan")}
                className={`group w-12 h-12 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "lan"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Globe className="w-[22px] h-[22px] icon-pulse-hover" />
              </button>
            </Tooltip>

            <Tooltip label="Глобальные настройки">
              <button
                type="button"
                onClick={() => setPage("settings")}
                className={`group w-12 h-12 rounded-2xl flex items-center justify-center border transition cursor-pointer ${
                  page === "settings"
                    ? "accent-active"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <Settings className="w-[22px] h-[22px] icon-spin-hover" />
              </button>
            </Tooltip>
          </div>
        </aside>

        {/* Main viewport (stable scrollbar gutter prevents layout shift across tabs) */}
        <main
          style={{ scrollbarGutter: "stable" }}
          className="flex-1 overflow-y-auto relative"
        >
          <div className="max-w-6xl mx-auto p-6">
            <UpdateBanner />
            {children}
          </div>
        </main>
      </div>

      <ToastContainer />
      <TaskDrawer />
      <CommandPalette />
      {instanceCtx.modals}

      {groupModal.open && (
        <GroupEditorModal
          initial={groupModal.editing}
          onClose={() =>
            setGroupModal({ open: false, editing: null, initialInstanceId: null })
          }
          onSave={({ name, color, icon }) => {
            if (groupModal.editing) {
              persistGroups(
                groups.map((g) =>
                  g.id === groupModal.editing!.id
                    ? { ...g, name, color, icon }
                    : g
                )
              );
            } else {
              const id = `grp-${Date.now().toString(36)}`;
              const initialInstId = groupModal.initialInstanceId ?? null;
              const cleaned = initialInstId
                ? groups.map((g) => ({
                    ...g,
                    instanceIds: g.instanceIds.filter((x) => x !== initialInstId),
                  }))
                : groups;
              const created: InstanceGroup = {
                id,
                name,
                color,
                icon,
                collapsed: false,
                instanceIds: initialInstId ? [initialInstId] : [],
              };
              persistGroups([...cleaned, created]);
              persistRailOrder([
                ...railEntries
                  .map((r) => r.key)
                  .filter((k) => !initialInstId || k !== `inst:${initialInstId}`),
                `group:${id}`,
              ]);
            }
            setGroupModal({ open: false, editing: null, initialInstanceId: null });
          }}
        />
      )}

      {groupMenu && (
        <ContextMenu
          menu={{
            x: groupMenu.x,
            y: groupMenu.y,
            title: groupMenu.group.name,
            items: [
              {
                label: groupMenu.group.collapsed ? "Развернуть" : "Свернуть",
                icon: <ChevronDown className="w-3.5 h-3.5" />,
                onClick: () => toggleGroupCollapsed(groupMenu.group.id),
              },
              {
                label: "Настроить группу",
                icon: <Pencil className="w-3.5 h-3.5" />,
                onClick: () =>
                  setGroupModal({ open: true, editing: groupMenu.group }),
              },
              {
                label: "Удалить группу",
                icon: <Trash2 className="w-3.5 h-3.5" />,
                danger: true,
                onClick: () => deleteGroup(groupMenu.group.id),
              },
            ] as ContextMenuItem[],
          }}
          onClose={() => setGroupMenu(null)}
        />
      )}
    </div>
  );
}
