import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { getDict } from "../i18n";
import type {
  Account,
  AuthStatus,
  DeviceCodeInfo,
  YggdrasilLoginResult,
} from "../lib/types";
import { SkinViewer3D } from "../components/SkinViewer3D";
import { PlayerHeadAvatar } from "../components/PlayerHeadAvatar";

const YGGDRASIL_PRESETS = [
  { label: "Ely.by", url: "https://authserver.ely.by/api/authlib-injector" },
  { label: "LittleSkin", url: "https://littleskin.cn/api/yggdrasil" },
  { label: "Свой сервер", url: "" },
];

export function AccountsPage() {
  const locale = useAppStore((s) => s.locale);
  const showToast = useAppStore((s) => s.showToast);
  const t = getDict(locale);
  const queryClient = useQueryClient();

  const [authTab, setAuthTab] = useState<"microsoft" | "offline" | "yggdrasil">(
    "microsoft"
  );

  // Offline form
  const [username, setUsername] = useState("");
  const [customUuid, setCustomUuid] = useState("");
  const [allowNonStandard, setAllowNonStandard] = useState(false);

  // Microsoft Device Code state
  const [deviceCode, setDeviceCode] = useState<DeviceCodeInfo | null>(null);
  const [msPolling, setMsPolling] = useState(false);

  // Yggdrasil form
  const [yggPreset, setYggPreset] = useState(YGGDRASIL_PRESETS[0].url);
  const [yggUrl, setYggUrl] = useState(YGGDRASIL_PRESETS[0].url);
  const [yggUser, setYggUser] = useState("");
  const [yggPass, setYggPass] = useState("");
  const [yggPending, setYggPending] = useState<YggdrasilLoginResult | null>(
    null
  );

  // Skin upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [skinVariant, setSkinVariant] = useState<"classic" | "slim">("classic");
  const [uploadingSkin, setUploadingSkin] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const authStatusesQuery = useQuery({
    queryKey: ["auth-statuses"],
    queryFn: () => api.getAuthStatuses(),
    staleTime: Infinity,
  });
  const authStatusByAccount = new Map<string, AuthStatus>(
    (authStatusesQuery.data ?? []).map((s) => [s.accountId, s])
  );
  const microsoftAccounts = (accountsQuery.data ?? []).filter(
    (a) => a.accountType === "microsoft"
  );
  const refreshAuthMutation = useMutation({
    mutationFn: () => api.refreshMicrosoftTokens(true),
    onSuccess: (statuses) => {
      queryClient.setQueryData(["auth-statuses"], statuses);
      const reauth = statuses.filter((s) => s.status === "reauth_required");
      showToast(
        reauth.length > 0 ? "warning" : "success",
        reauth.length > 0
          ? "Есть аккаунты, требующие повторного входа"
          : "Сессии Microsoft активны"
      );
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  const activeAccount: Account | null =
    accountsQuery.data?.find((a) => a.isActive) ?? accountsQuery.data?.[0] ?? null;

  const msProfileQuery = useQuery({
    queryKey: ["ms-profile", activeAccount?.id],
    queryFn: () => api.getMicrosoftProfileDetails(activeAccount!.id),
    enabled: Boolean(activeAccount && activeAccount.accountType === "microsoft"),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  // Poll Microsoft Device Code sequentially (never overlap requests while XBL/XSTS/MC chain runs)
  useEffect(() => {
    if (!deviceCode || !msPolling) return;
    let cancelled = false;
    let timer: number | undefined;
    const intervalMs = Math.max(deviceCode.interval, 4) * 1000;

    const pollOnce = async () => {
      if (cancelled) return;
      try {
        const account = await api.msPollDeviceCode(deviceCode.deviceCode);
        if (cancelled) return;
        if (account) {
          setMsPolling(false);
          setDeviceCode(null);
          await queryClient.invalidateQueries({ queryKey: ["accounts"] });
          try {
            const statuses = await api.refreshMicrosoftTokens(false);
            queryClient.setQueryData(["auth-statuses"], statuses);
          } catch {
            // The background checker will retry status validation.
          }
          showToast("success", `Вход Microsoft выполнен: ${account.username}`);
          return;
        }
        timer = window.setTimeout(pollOnce, intervalMs);
      } catch (err) {
        if (!cancelled) {
          setMsPolling(false);
          setDeviceCode(null);
          showToast("error", formatError(err));
        }
      }
    };

    timer = window.setTimeout(pollOnce, intervalMs);

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [deviceCode, msPolling, queryClient, showToast]);

  const startMsLogin = async () => {
    try {
      const info = await api.msStartDeviceCode();
      setDeviceCode(info);
      setMsPolling(true);
      await navigator.clipboard.writeText(info.userCode).catch(() => {});
      await api.openExternalUrl(info.verificationUri).catch(() => {});
      showToast("info", `Код ${info.userCode} скопирован в буфер обмена`);
    } catch (e) {
      showToast("error", formatError(e));
    }
  };

  const createOfflineMutation = useMutation({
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
      showToast("success", "Оффлайн-аккаунт добавлен");
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  const yggLoginMutation = useMutation({
    mutationFn: () => api.yggdrasilLogin(yggUrl.trim(), yggUser.trim(), yggPass),
    onSuccess: async (res) => {
      if (res.selectedProfile) {
        await api.yggdrasilSaveProfile(
          res.apiUrl,
          res.selectedProfile,
          res.accessToken,
          res.clientToken
        );
        await queryClient.invalidateQueries({ queryKey: ["accounts"] });
        setYggUser("");
        setYggPass("");
        setYggPending(null);
        showToast("success", `Вход выполнен: ${res.selectedProfile.name}`);
      } else if (res.availableProfiles.length > 0) {
        setYggPending(res);
      } else {
        showToast("error", "У этого аккаунта Yggdrasil нет игровых профилей");
      }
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      queryClient.invalidateQueries({ queryKey: ["auth-statuses"] });
    },
    onError: (e) => showToast("error", formatError(e)),
  });

  const handleSkinFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !activeAccount) return;
    setUploadingSkin(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Ошибка чтения PNG файла"));
        reader.readAsDataURL(file);
      });

      if (activeAccount.accountType === "microsoft") {
        await api.uploadMicrosoftSkin(activeAccount.id, dataUrl, skinVariant);
        await queryClient.invalidateQueries({ queryKey: ["ms-profile", activeAccount.id] });
      } else {
        await api.setOfflineSkin(activeAccount.id, dataUrl, skinVariant);
      }
      await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      showToast("success", "Скин обновлён");
    } catch (err) {
      showToast("error", formatError(err));
    } finally {
      setUploadingSkin(false);
      e.target.value = "";
    }
  };

  const handleCapeSelect = async (capeId: string | null) => {
    if (!activeAccount) return;
    try {
      await api.setMicrosoftCape(activeAccount.id, capeId);
      await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      await queryClient.invalidateQueries({ queryKey: ["ms-profile", activeAccount.id] });
      showToast("success", capeId ? "Плащ активирован" : "Плащ скрыт");
    } catch (err) {
      showToast("error", formatError(err));
    }
  };

  const accountBadge = (type: string) => {
    if (type === "microsoft") {
      return (
        <span className="glow-pill glow-pill-blue">
          <ShieldCheck className="w-3 h-3" />
          Microsoft
        </span>
      );
    }
    if (type === "yggdrasil") {
      return (
        <span className="glow-pill glow-pill-violet">
          <Globe className="w-3 h-3" />
          Yggdrasil
        </span>
      );
    }
    return (
      <span className="glow-pill glow-pill-zinc">
        {t.accounts.offlineBadge}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
          {t.accounts.title}
        </h1>
        <p className="text-sm text-zinc-400">
          Microsoft (лицензия), Yggdrasil / Ely.by / LittleSkin и оффлайн-профили + 3D-скины
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 columns: Add account + Account list */}
        <div className="lg:col-span-2 space-y-5">
          {/* Add Account Card with tabs */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
            <div className="flex border-b border-zinc-800 bg-zinc-950/60">
              {(
                [
                  { id: "microsoft", label: "Microsoft (Лицензия)" },
                  { id: "yggdrasil", label: "Yggdrasil / Ely.by" },
                  { id: "offline", label: "Оффлайн" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setAuthTab(tab.id)}
                  className={`flex-1 px-4 py-3 text-xs font-semibold border-b-2 transition cursor-pointer ${
                    authTab === tab.id
                      ? ""
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                  style={
                    authTab === tab.id
                      ? {
                          borderColor: "var(--accent-500)",
                          color: "var(--accent-400)",
                          backgroundColor: "rgba(var(--accent-rgb), 0.08)",
                        }
                      : undefined
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-5">
              {authTab === "microsoft" && (
                <div className="space-y-4">
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Официальная авторизация Microsoft OAuth 2.0 (Xbox Live → XSTS → Minecraft Services). Токены хранятся исключительно в системном хранилище Windows Credential Manager / Keychain.
                  </p>

                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="text-[11px] text-zinc-400 leading-relaxed max-w-xl">
                        Токены проверяются при запуске и автоматически обновляются, пока приложение открыто. Если сессия Microsoft истечёт, здесь появится предупреждение и кнопка повторного входа.
                      </div>
                      {microsoftAccounts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => refreshAuthMutation.mutate()}
                          disabled={refreshAuthMutation.isPending}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 disabled:opacity-50 text-xs font-semibold transition cursor-pointer"
                        >
                          {refreshAuthMutation.isPending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          Проверить токены
                        </button>
                      )}
                    </div>

                    {microsoftAccounts.map((acc) => {
                      const st = authStatusByAccount.get(acc.id);
                      const status = st?.status ?? "checking";
                      const label =
                        status === "valid"
                          ? "Сессия активна"
                          : status === "reauth_required"
                            ? "Нужно войти заново"
                            : status === "error"
                              ? "Ошибка проверки"
                              : "Проверка...";
                      const pillClass =
                        status === "valid"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : status === "reauth_required"
                            ? "bg-red-500/15 text-red-300"
                            : status === "error"
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-zinc-700/40 text-zinc-300";
                      const expiresText = st?.expiresAt
                        ? new Date(st.expiresAt * 1000).toLocaleString()
                        : null;
                      const detail =
                        status === "valid"
                          ? expiresText
                            ? `Токен активен до ${expiresText}. Обновляется автоматически.`
                            : "Токен активен. Обновляется автоматически."
                          : status === "reauth_required"
                            ? st?.error || "Сессия Microsoft истекла. Войдите в аккаунт заново."
                            : status === "error"
                              ? st?.error || "Не удалось проверить сессию Microsoft."
                              : "Проверяем сохранённые токены Microsoft…";
                      return (
                        <div
                          key={acc.id}
                          className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-zinc-100 truncate">
                                {acc.username}
                              </span>
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${pillClass}`}>
                                {label}
                              </span>
                            </div>
                            <div className="text-[11px] text-zinc-400 mt-1 break-words">
                              {detail}
                            </div>
                          </div>
                          {status === "reauth_required" && (
                            <button
                              type="button"
                              onClick={startMsLogin}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 text-zinc-950 hover:bg-sky-400 text-xs font-bold transition cursor-pointer shrink-0"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Войти заново
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {!deviceCode ? (
                    <button
                      onClick={startMsLogin}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500 text-zinc-950 hover:bg-sky-400 text-xs font-bold transition cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      Войти через Microsoft
                    </button>
                  ) : (
                    <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-sky-200 flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Ожидание подтверждения в браузере...
                        </span>
                        <button
                          onClick={() => {
                            setMsPolling(false);
                            setDeviceCode(null);
                          }}
                          className="text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        >
                          Отмена
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="px-4 py-2 rounded-xl bg-zinc-950 border border-sky-500/40 font-mono text-lg font-bold tracking-widest text-sky-300 select-all">
                          {deviceCode.userCode}
                        </div>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(deviceCode.userCode);
                            showToast("info", "Код скопирован");
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Копировать
                        </button>
                        <button
                          type="button"
                          onClick={() => api.openExternalUrl(deviceCode.verificationUri)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500 text-zinc-950 text-xs font-semibold hover:bg-sky-400 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Открыть microsoft.com/link
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {authTab === "yggdrasil" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-1.5">
                    {YGGDRASIL_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setYggPreset(preset.url);
                          setYggUrl(preset.url);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                          yggPreset === preset.url
                            ? "border-violet-500/50 bg-violet-500/15 text-violet-300"
                            : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (yggUrl && yggUser && yggPass) yggLoginMutation.mutate();
                    }}
                    className="space-y-3"
                  >
                    <div>
                      <label className="block text-xs text-zinc-400 mb-1">
                        URL сервера авторизации (Authlib-Injector)
                      </label>
                      <input
                        value={yggUrl}
                        onChange={(e) => setYggUrl(e.target.value)}
                        placeholder="https://authserver.ely.by/api/authlib-injector"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-violet-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        value={yggUser}
                        onChange={(e) => setYggUser(e.target.value)}
                        placeholder="Email или логин"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-violet-500"
                      />
                      <input
                        type="password"
                        value={yggPass}
                        onChange={(e) => setYggPass(e.target.value)}
                        placeholder="Пароль"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-violet-500"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={yggLoginMutation.isPending || !yggUrl || !yggUser || !yggPass}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-500 text-zinc-950 hover:bg-violet-400 disabled:opacity-50 text-xs font-bold transition cursor-pointer"
                    >
                      {yggLoginMutation.isPending && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      Войти через Yggdrasil
                    </button>
                  </form>

                  {yggPending && (
                    <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-3 space-y-2">
                      <div className="text-xs font-semibold text-violet-200">
                        Выберите персонажа:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {yggPending.availableProfiles.map((p) => (
                          <button
                            key={p.id}
                            onClick={async () => {
                              try {
                                await api.yggdrasilSaveProfile(
                                  yggPending.apiUrl,
                                  p,
                                  yggPending.accessToken,
                                  yggPending.clientToken
                                );
                                await queryClient.invalidateQueries({
                                  queryKey: ["accounts"],
                                });
                                setYggPending(null);
                                setYggPass("");
                                showToast("success", `Профиль ${p.name} добавлен`);
                              } catch (err) {
                                showToast("error", formatError(err));
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-violet-500/40 text-xs text-zinc-100 hover:bg-violet-500/20 cursor-pointer"
                          >
                            {p.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {authTab === "offline" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (username.trim()) createOfflineMutation.mutate();
                  }}
                  className="space-y-4"
                >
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
                      disabled={!username.trim() || createOfflineMutation.isPending}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 text-xs font-semibold transition cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      {t.accounts.addBtn}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Saved accounts list */}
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
                  <PlayerHeadAvatar
                    skinUrl={acc.skinUrl}
                    username={acc.username}
                    size={40}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-zinc-100 truncate">
                        {acc.username}
                      </span>
                      {accountBadge(acc.accountType)}
                      {acc.isActive && (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                          <Check className="w-3 h-3" />
                          {t.accounts.active}
                        </span>
                      )}
                      {acc.accountType === "microsoft" &&
                        authStatusByAccount.get(acc.id)?.status === "reauth_required" && (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-red-500/15 text-red-300">
                            <AlertTriangle className="w-3 h-3" />
                            Нужен вход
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

        {/* Right column: 3D Skin & Cape Studio */}
        <div className="glow-card glow-card-emerald p-5 space-y-4 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">
              3D Скин и плащ
            </h2>
            {activeAccount && (
              <span className="text-xs font-mono text-emerald-300 truncate max-w-[140px]">
                {activeAccount.username}
              </span>
            )}
          </div>

          <SkinViewer3D
            skinUrl={activeAccount?.skinUrl}
            capeUrl={activeAccount?.capeUrl}
            model={activeAccount?.skinModel ?? "classic"}
            username={activeAccount?.username}
          />

          {activeAccount && (
            <div className="space-y-3 pt-2 border-t border-zinc-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSkinVariant("classic")}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    skinVariant === "classic"
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400"
                  }`}
                >
                  Steve (Classic)
                </button>
                <button
                  type="button"
                  onClick={() => setSkinVariant("slim")}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    skinVariant === "slim"
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400"
                  }`}
                >
                  Alex (Slim)
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png"
                onChange={handleSkinFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingSkin}
                onClick={() => fileInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 text-xs font-semibold transition cursor-pointer"
              >
                {uploadingSkin ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Загрузить PNG-скин
              </button>

              {/* Microsoft Capes selector */}
              {activeAccount.accountType === "microsoft" &&
                msProfileQuery.data &&
                msProfileQuery.data.capes.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                    <div className="text-xs font-medium text-zinc-400">
                      Плащи Microsoft
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        onClick={() => handleCapeSelect(null)}
                        className="px-2.5 py-1 rounded-lg border border-zinc-800 bg-zinc-950 text-[11px] text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                      >
                        Без плаща
                      </button>
                      {msProfileQuery.data.capes.map((cape) => (
                        <button
                          key={cape.id}
                          onClick={() => handleCapeSelect(cape.id)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                            cape.state === "ACTIVE"
                              ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                              : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          {cape.alias}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
