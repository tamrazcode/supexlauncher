import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Trash2, User } from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";

export function AccountsPage() {
  const locale = useAppStore((s) => s.locale);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const [username, setUsername] = useState("");
  const [customUuid, setCustomUuid] = useState("");
  const [allowNonStandard, setAllowNonStandard] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createOfflineAccount({
        username: username.trim(),
        customUuid: customUuid.trim() || null,
        allowNonStandardUsername: allowNonStandard,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      setUsername("");
      setCustomUuid("");
      showToast(
        "success",
        locale === "ru" ? "Аккаунт добавлен" : "Account added"
      );
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  const setActiveMutation = useMutation({
    mutationFn: (id: string) => api.setActiveAccount(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounts"] }),
    onError: (e) => showToast("error", formatError(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteAccount(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounts"] }),
    onError: (e) => showToast("error", formatError(e)),
  });

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
          {t.accounts.title}
        </h1>
        <p className="text-sm text-zinc-400">{t.accounts.subtitle}</p>
      </div>

      {/* Add Offline Account Card */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (username.trim()) createMutation.mutate();
        }}
        className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-zinc-100">
          {t.accounts.addOffline}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t.accounts.username}
            </label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t.accounts.usernamePlaceholder}
              className="w-full px-3 py-2 text-sm rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t.accounts.customUuid}
            </label>
            <input
              value={customUuid}
              onChange={(e) => setCustomUuid(e.target.value)}
              placeholder="Авто (UUID v3)"
              className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
            <input
              type="checkbox"
              checked={allowNonStandard}
              onChange={(e) => setAllowNonStandard(e.target.checked)}
              className="accent-emerald-500"
            />
            {t.accounts.allowNonStandard}
          </label>

          <button
            type="submit"
            disabled={!username.trim() || createMutation.isPending}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 text-xs font-semibold transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {t.accounts.addBtn}
          </button>
        </div>
      </form>

      {/* Accounts list */}
      <div className="space-y-2.5">
        {(accountsQuery.data ?? []).map((acc) => (
          <div
            key={acc.id}
            className={`flex items-center justify-between gap-4 p-4 rounded-2xl border transition ${
              acc.isActive
                ? "border-emerald-500/40 bg-emerald-500/5"
                : "border-zinc-800 bg-zinc-900/50"
            }`}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-zinc-800 flex items-center justify-center text-emerald-400 shrink-0">
                <User className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-zinc-100 truncate">
                    {acc.username}
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                    {t.accounts.offlineBadge}
                  </span>
                  {acc.isActive && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                      <Check className="w-3 h-3" />
                      {t.accounts.active}
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                  UUID: {acc.uuid}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!acc.isActive && (
                <button
                  onClick={() => setActiveMutation.mutate(acc.id)}
                  className="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
                >
                  {t.accounts.select}
                </button>
              )}
              <button
                onClick={() => deleteMutation.mutate(acc.id)}
                className="p-2 rounded-lg border border-zinc-800 text-zinc-400 hover:text-red-400 hover:border-red-500/30 transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
