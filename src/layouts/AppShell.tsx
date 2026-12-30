import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Boxes,
  Check,
  ChevronDown,
  Compass,
  Copy,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Square,
  UserCog,
  Wifi,
  X,
} from "lucide-react";
import { useAppStore, type PageId } from "../stores/appStore";
import { api, formatError } from "../lib/tauri";
import { getDict } from "../i18n";
import { TaskDrawer } from "../components/TaskDrawer";
import { UpdateBanner } from "../components/UpdateBanner";
import { ToastContainer } from "../components/ui/ToastContainer";
import { Tooltip } from "../components/ui/Tooltip";
import { PlayerHeadAvatar } from "../components/PlayerHeadAvatar";

export function AppShell({ children }: { children: ReactNode }) {
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);
  const locale = useAppStore((s) => s.locale);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const pushToast = useAppStore((s) => s.pushToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const [isMaximized, setIsMaximized] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [bgImageUrl, setBgImageUrl] = useState<string | null>(null);
  const accountPopoverRef = useRef<HTMLDivElement>(null);

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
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
      pushToast({ type: "error", title: "Ошибка смены аккаунта", description: formatError(e) }),
  });

  // Load custom background image if configured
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

  // Apply live theme & accent CSS variables
  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    const root = document.documentElement;
    const accentMap: Record<string, [string, string, string]> = {
      emerald: ["#34d399", "#10b981", "16, 185, 129"],
      blue: ["#60a5fa", "#3b82f6", "59, 130, 246"],
      violet: ["#a78bfa", "#8b5cf6", "139, 92, 246"],
      amber: ["#fbbf24", "#f59e0b", "245, 158, 11"],
      rose: ["#fb7185", "#f43f5e", "244, 63, 94"],
      cyan: ["#22d3ee", "#06b6d4", "6, 182, 212"],
    };
    const [c400, c500, rgb] = accentMap[s.accentColor] ?? accentMap.emerald;
    root.style.setProperty("--accent-400", c400);
    root.style.setProperty("--accent-500", c500);
    root.style.setProperty("--accent-rgb", rgb);

    const isLight =
      s.theme === "light" ||
      (s.theme === "system" &&
        window.matchMedia("(prefers-color-scheme: light)").matches);
    root.classList.toggle("theme-light", isLight);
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
    if (!accountMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!accountPopoverRef.current?.contains(e.target as Node)) {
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

  // Note: "Accounts" removed from main nav list — managed from top Account Switcher!
  const navItems: { id: PageId; label: string; icon: typeof Boxes }[] = [
    { id: "instances", label: t.nav.instances, icon: Boxes },
    {
      id: "marketplace",
      label: locale === "ru" ? "Маркетплейс" : "Marketplace",
      icon: Compass,
    },
    {
      id: "lan",
      label: locale === "ru" ? "Серверы / LAN" : "Servers & LAN",
      icon: Wifi,
    },
    { id: "settings", label: t.nav.settings, icon: Settings },
  ];

  const bgBlur = settingsQuery.data?.backgroundBlur ?? 8;
  const bgDim = settingsQuery.data?.backgroundDim ?? 60;

  return (
    <div className="relative flex flex-col h-screen w-screen overflow-hidden obsidian-grid text-zinc-100 border border-white/[0.08]">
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

      {/* Custom frameless Supex titlebar */}
      <header
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        className="relative z-20 h-11 shrink-0 flex items-center justify-between px-4 border-b border-white/[0.07] bg-[#07080b]/85 backdrop-blur-md select-none"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2.5 pointer-events-none"
        >
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-[0_0_16px_rgba(var(--accent-rgb,16,185,129),0.55)]">
            <span className="text-zinc-950 font-black text-xs leading-none">S</span>
          </div>
          <span className="text-xs font-bold tracking-tight text-zinc-100">
            Supex
          </span>
          {sysInfoQuery.data?.appVersion && (
            <span className="glow-pill glow-pill-emerald !py-0.5 !px-2 !text-[10px] font-mono">
              v{sysInfoQuery.data.appVersion}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleMinimize}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition cursor-pointer"
            title="Свернуть"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition cursor-pointer"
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
        {/* Collapsible Obsidian Glass Sidebar */}
        <aside
          className={`${
            sidebarCollapsed ? "w-[74px]" : "w-60"
          } shrink-0 border-r border-white/[0.07] bg-[#07080c]/75 backdrop-blur-xl flex flex-col transition-all duration-200`}
        >
          {/* Top Account Switcher Card + Popover */}
          <div ref={accountPopoverRef} className="relative p-3 border-b border-white/[0.06]">
            <Tooltip
              label={activeAccount ? activeAccount.username : t.accounts.noAccount}
              enabled={sidebarCollapsed}
            >
              <button
                type="button"
                onClick={() => setAccountMenuOpen((v) => !v)}
                className={`w-full flex items-center ${
                  sidebarCollapsed ? "justify-center p-1.5" : "gap-3 p-2.5"
                } rounded-2xl obsidian-panel hover:border-emerald-500/40 transition text-left cursor-pointer`}
              >
                <PlayerHeadAvatar
                  skinUrl={activeAccount?.skinUrl}
                  username={activeAccount?.username ?? "Steve"}
                  size={sidebarCollapsed ? 38 : 36}
                />
                {!sidebarCollapsed && (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-white truncate">
                        {activeAccount ? activeAccount.username : t.accounts.noAccount}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                        {activeAccount
                          ? activeAccount.accountType === "microsoft"
                            ? "Microsoft"
                            : activeAccount.accountType === "yggdrasil"
                              ? "Yggdrasil"
                              : t.accounts.offlineBadge
                          : locale === "ru"
                            ? "Войти / добавить"
                            : "Sign in / add"}
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${
                        accountMenuOpen ? "rotate-180" : ""
                      }`}
                    />
                  </>
                )}
              </button>
            </Tooltip>

            {/* Account Switcher Popover */}
            {accountMenuOpen && (
              <div
                className={`absolute z-50 ${
                  sidebarCollapsed ? "left-[70px] top-3" : "left-3 right-3 top-full mt-2"
                } w-64 rounded-2xl obsidian-modal p-2 shadow-2xl space-y-1.5`}
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Профили Minecraft
                </div>

                <div className="max-h-52 overflow-y-auto space-y-1">
                  {accounts.length === 0 ? (
                    <div className="px-2.5 py-3 text-xs text-zinc-500 text-center">
                      Нет добавленных профилей
                    </div>
                  ) : (
                    accounts.map((acc) => (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => switchAccountMutation.mutate(acc.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                          acc.isActive
                            ? "bg-emerald-500/15 border border-emerald-500/35 text-emerald-200"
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
                        {acc.isActive && (
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                      </button>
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
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition cursor-pointer"
                  >
                    <UserCog className="w-3.5 h-3.5 text-emerald-400" />
                    Управление аккаунтами и скинами
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setPage("accounts");
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-emerald-300 hover:bg-emerald-500/10 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Добавить аккаунт
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Navigation */}
          <nav className="flex-1 p-3 space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                page === item.id ||
                (item.id === "instances" && page === "instance-detail") ||
                (item.id === "marketplace" && page === "marketplace-project");
              return (
                <Tooltip
                  key={item.id}
                  label={item.label}
                  enabled={sidebarCollapsed}
                >
                  <button
                    type="button"
                    onClick={() => setPage(item.id)}
                    className={`w-full flex items-center ${
                      sidebarCollapsed ? "justify-center px-0 py-3" : "gap-3 px-3.5 py-2.5"
                    } rounded-2xl text-sm font-medium transition cursor-pointer ${
                      active
                        ? "text-emerald-200 bg-emerald-500/12 border border-emerald-400/35 shadow-[inset_0_0_18px_rgba(var(--accent-rgb,16,185,129),0.28),0_0_18px_-6px_rgba(var(--accent-rgb,16,185,129),0.4)]"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                </Tooltip>
              );
            })}
          </nav>

          {/* Collapse sidebar button at bottom */}
          <div className="p-3 border-t border-white/[0.06]">
            <Tooltip
              label={sidebarCollapsed ? "Развернуть меню" : "Свернуть меню"}
              enabled={sidebarCollapsed}
            >
              <button
                type="button"
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                className={`w-full flex items-center ${
                  sidebarCollapsed ? "justify-center" : "gap-2.5 px-3"
                } py-2 rounded-xl text-xs text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] transition cursor-pointer`}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <>
                    <PanelLeftClose className="w-4 h-4" />
                    <span>Свернуть панель</span>
                  </>
                )}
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
    </div>
  );
}
