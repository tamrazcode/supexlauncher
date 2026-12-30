import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Compass,
  Settings,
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

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const activeAccount = accountsQuery.data?.find((a) => a.isActive) ?? null;

  const navItems: { id: PageId; label: string; icon: typeof Boxes }[] = [
    { id: "instances", label: t.nav.instances, icon: Boxes },
    { id: "marketplace", label: locale === "ru" ? "Маркетплейс" : "Marketplace", icon: Compass },
    { id: "lan", label: locale === "ru" ? "Серверы / LAN" : "Servers & LAN", icon: Wifi },
    { id: "accounts", label: t.nav.accounts, icon: Users },
    { id: "settings", label: t.nav.settings, icon: Settings },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Sidebar */}
      <aside className="w-60 shrink-0 border-r border-zinc-800/80 bg-zinc-900/50 flex flex-col">
        {/* Brand */}
        <div className="px-5 py-5 flex items-center gap-3 border-b border-zinc-800/70">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <span className="text-zinc-950 font-black text-lg tracking-tight">S</span>
          </div>
          <div>
            <div className="font-bold text-sm tracking-tight text-zinc-100">
              Supex
            </div>
            <div className="text-[11px] text-zinc-500">Minecraft Launcher</div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              page === item.id ||
              (item.id === "instances" && page === "instance-detail");
            return (
              <button
                key={item.id}
                onClick={() => setPage(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                  active
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25"
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60 border border-transparent"
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Active account footer */}
        <div className="p-3 border-t border-zinc-800/70">
          <button
            onClick={() => setPage("accounts")}
            className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 transition text-left cursor-pointer"
          >
            <div className="w-8 h-8 rounded-lg bg-zinc-800 flex items-center justify-center text-emerald-400 shrink-0">
              <User className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-zinc-100 truncate">
                {activeAccount ? activeAccount.username : t.accounts.noAccount}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                {activeAccount
                  ? activeAccount.accountType === "microsoft"
                    ? "Microsoft"
                    : activeAccount.accountType === "yggdrasil"
                      ? "Yggdrasil"
                      : t.accounts.offlineBadge
                  : locale === "ru"
                    ? "Нажмите, чтобы добавить"
                    : "Click to add"}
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

      {/* Global Toast */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-md">
          <div
            className={`flex items-center gap-3 px-4 py-3 rounded-xl border shadow-2xl text-xs font-medium ${
              toast.type === "error"
                ? "bg-red-950/95 border-red-500/40 text-red-200"
                : toast.type === "success"
                  ? "bg-emerald-950/95 border-emerald-500/40 text-emerald-200"
                  : "bg-zinc-900/95 border-zinc-700 text-zinc-200"
            }`}
          >
            <span className="flex-1">{toast.text}</span>
            <button
              onClick={clearToast}
              className="opacity-70 hover:opacity-100 cursor-pointer"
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
