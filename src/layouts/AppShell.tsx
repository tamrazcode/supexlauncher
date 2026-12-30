import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Boxes,
  Compass,
  Copy,
  Minus,
  Settings,
  Square,
  User,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { useAppStore, type PageId } from "../stores/appStore";
import { api } from "../lib/tauri";
import { getDict } from "../i18n";
import { TaskDrawer } from "../components/TaskDrawer";
import { UpdateBanner } from "../components/UpdateBanner";

export function AppShell({ children }: { children: ReactNode }) {
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);
  const locale = useAppStore((s) => s.locale);
  const toast = useAppStore((s) => s.toast);
  const clearToast = useAppStore((s) => s.clearToast);
  const t = getDict(locale);
  const [isMaximized, setIsMaximized] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const sysInfoQuery = useQuery({
    queryKey: ["system-info"],
    queryFn: () => api.getSystemInfo(),
  });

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

  const handleMinimize = () => {
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    getCurrentWindow().close().catch(() => {});
  };

  const activeAccount = accountsQuery.data?.find((a) => a.isActive) ?? null;

  const navItems: { id: PageId; label: string; icon: typeof Boxes }[] = [
    { id: "instances", label: t.nav.instances, icon: Boxes },
    { id: "marketplace", label: locale === "ru" ? "Маркетплейс" : "Marketplace", icon: Compass },
    { id: "lan", label: locale === "ru" ? "Серверы / LAN" : "Servers & LAN", icon: Wifi },
    { id: "accounts", label: t.nav.accounts, icon: Users },
    { id: "settings", label: t.nav.settings, icon: Settings },
  ];

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden obsidian-grid text-zinc-100 border border-white/[0.08]">
      {/* Custom frameless luminous Supex titlebar */}
      <header
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        className="h-11 shrink-0 flex items-center justify-between px-4 border-b border-white/[0.07] bg-[#07080b]/90 backdrop-blur-md select-none"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2.5 pointer-events-none"
        >
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-[0_0_16px_rgba(16,185,129,0.55)]">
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
            {isMaximized ? (
              <Copy className="w-3 h-3" />
            ) : (
              <Square className="w-3 h-3" />
            )}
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
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Obsidian Glass Sidebar */}
        <aside className="w-60 shrink-0 border-r border-white/[0.07] bg-[#07080c]/75 backdrop-blur-xl flex flex-col">
          <nav className="flex-1 p-3.5 space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                page === item.id ||
                (item.id === "instances" && page === "instance-detail");
              return (
                <button
                  key={item.id}
                  onClick={() => setPage(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-sm font-medium transition cursor-pointer ${
                    active
                      ? "text-emerald-200 bg-emerald-500/10 border border-emerald-400/35 shadow-[inset_0_0_18px_rgba(16,185,129,0.28),0_0_18px_-6px_rgba(16,185,129,0.4)]"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Active account pill card */}
          <div className="p-3.5 border-t border-white/[0.06]">
            <button
              onClick={() => setPage("accounts")}
              className="w-full flex items-center gap-3 p-3 rounded-2xl obsidian-panel hover:border-emerald-500/35 transition text-left cursor-pointer"
            >
              <div className="glow-icon-tile !w-9 !h-9 text-emerald-400 shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-zinc-100 truncate">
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
                      ? "Добавить профиль"
                      : "Add profile"}
                </div>
              </div>
            </button>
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

      {/* Global Toast */}
      {toast && (
        <div className="fixed top-14 right-4 z-50 max-w-md">
          <div
            className={`glow-pill !rounded-2xl !px-4 !py-3 text-xs shadow-2xl ${
              toast.type === "error"
                ? "glow-pill-red"
                : toast.type === "success"
                  ? "glow-pill-emerald"
                  : "glow-pill-blue"
            }`}
          >
            <span className="flex-1">{toast.text}</span>
            <button
              onClick={clearToast}
              className="opacity-70 hover:opacity-100 cursor-pointer ml-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <TaskDrawer />
    </div>
  );
}
