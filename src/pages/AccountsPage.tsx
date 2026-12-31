import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookmarkPlus,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
  UserPlus,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { SkinViewer3D } from "../components/SkinViewer3D";
import { PlayerHeadAvatar } from "../components/PlayerHeadAvatar";
import type {
  Account,
  AuthStatus,
  DeviceCodeInfo,
  SavedSkin,
  YggdrasilLoginResult,
} from "../lib/types";

const YGGDRASIL_PRESETS = [
  { name: "Ely.by", url: "https://authserver.ely.by/api/authlib-injector" },
  { name: "LittleSkin", url: "https://littleskin.cn/api/yggdrasil" },
];

function formatTokenRemaining(expiresAt: number | null): string {
  if (!expiresAt) return "—";
  const diffSec = expiresAt - Math.floor(Date.now() / 1000);
  if (diffSec <= 0) return "Истёк";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} мин`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} ч ${mins % 60} мин`;
}

export function AccountsPage() {
  const pushToast = useAppStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addTab, setAddTab] = useState<"microsoft" | "offline" | "yggdrasil">(
    "microsoft"
  );

  // Microsoft Device Code Flow state
  const [deviceCode, setDeviceCode] = useState<DeviceCodeInfo | null>(null);
  const [pollingMs, setPollingMs] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  // Offline form
  const [offlineName, setOfflineName] = useState("");
  const [offlineUuid, setOfflineUuid] = useState("");
  const [allowNonStandard, setAllowNonStandard] = useState(false);

  // Yggdrasil form
  const [yggUrl, setYggUrl] = useState(YGGDRASIL_PRESETS[0].url);
  const [yggUser, setYggUser] = useState("");
  const [yggPass, setYggPass] = useState("");
  const [yggPending, setYggPending] = useState<YggdrasilLoginResult | null>(
    null
  );

  // Skin studio & Global Skin Library
  const [skinModel, setSkinModel] = useState<"classic" | "slim">("classic");
  const [importNick, setImportNick] = useState("");
  const [savingSkin, setSavingSkin] = useState(false);
  const [applyingSkinId, setApplyingSkinId] = useState<string | null>(null);
  const skinFileRef = useRef<HTMLInputElement>(null);
  const libraryFileRef = useRef<HTMLInputElement>(null);

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.listAccounts(),
  });

  const authStatusesQuery = useQuery({
    queryKey: ["auth-statuses"],
    queryFn: () => api.getAuthStatuses(),
  });

  const savedSkinsQuery = useQuery({
    queryKey: ["saved-skins"],
    queryFn: () => api.listSavedSkins(),
  });

  const accounts = accountsQuery.data ?? [];
  const savedSkins = savedSkinsQuery.data ?? [];

  const statusByAccount = useMemo(() => {
    const map = new Map<string, AuthStatus>();
    for (const st of authStatusesQuery.data ?? []) {
      map.set(st.accountId, st);
    }
    return map;
  }, [authStatusesQuery.data]);

  const selectedAccount: Account | null = useMemo(() => {
    if (selectedId) {
      const found = accounts.find((a) => a.id === selectedId);
      if (found) return found;
    }
    return accounts.find((a) => a.isActive) ?? accounts[0] ?? null;
  }, [accounts, selectedId]);

  useEffect(() => {
    if (selectedAccount) {
      setSkinModel(
        selectedAccount.skinModel === "slim" ? "slim" : "classic"
      );
    }
  }, [selectedAccount?.id, selectedAccount?.skinModel]);

  const msProfileQuery = useQuery({
    queryKey: ["ms-profile", selectedAccount?.id],
    queryFn: () => api.getMicrosoftProfileDetails(selectedAccount!.id),
    enabled: selectedAccount?.accountType === "microsoft",
    retry: false,
  });

  // Cleanup Microsoft polling on unmount / modal close
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  const stopMsPolling = () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setPollingMs(false);
  };

  const startMsLogin = async () => {
    stopMsPolling();
    try {
      const info = await api.msStartDeviceCode();
      setDeviceCode(info);
      setPollingMs(true);
      await api.copyTextToClipboard(info.userCode).catch(() => {});
      pushToast({
        type: "info",
        title: `Код скопирован: ${info.userCode}`,
        description: "Откройте ссылку Microsoft и вставьте код.",
      });

      const intervalMs = Math.max(3000, (info.interval || 5) * 1000);
      let inFlight = false;
      pollTimerRef.current = window.setInterval(async () => {
        if (inFlight) return;
        inFlight = true;
        try {
          const acc = await api.msPollDeviceCode(info.deviceCode);
          if (acc) {
            stopMsPolling();
            setDeviceCode(null);
            setAddModalOpen(false);
            setSelectedId(acc.id);
            await queryClient.invalidateQueries({ queryKey: ["accounts"] });
            await queryClient.invalidateQueries({ queryKey: ["auth-statuses"] });
            pushToast({
              type: "success",
              title: `Добро пожаловать, ${acc.username}!`,
            });
          }
        } catch (err) {
          stopMsPolling();
          pushToast({
            type: "error",
            title: "Ошибка входа Microsoft",
            description: formatError(err),
          });
        } finally {
          inFlight = false;
        }
      }, intervalMs);
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось начать вход Microsoft",
        description: formatError(err),
      });
    }
  };

  const refreshTokensMutation = useMutation({
    mutationFn: () => api.refreshMicrosoftTokens(true),
    onSuccess: (statuses) => {
      queryClient.setQueryData(["auth-statuses"], statuses);
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      pushToast({
        type: "success",
        title: "Токены Microsoft проверены",
      });
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка проверки токенов",
        description: formatError(e),
      }),
  });

  const createOfflineMutation = useMutation({
    mutationFn: () =>
      api.createOfflineAccount({
        username: offlineName.trim(),
        customUuid: offlineUuid.trim() || null,
        allowNonStandardUsername: allowNonStandard,
      }),
    onSuccess: (acc) => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      setOfflineName("");
      setOfflineUuid("");
      setAddModalOpen(false);
      setSelectedId(acc.id);
      pushToast({ type: "success", title: `Профиль «${acc.username}» создан` });
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка создания профиля",
        description: formatError(e),
      }),
  });

  const yggLoginMutation = useMutation({
    mutationFn: () => api.yggdrasilLogin(yggUrl.trim(), yggUser.trim(), yggPass),
    onSuccess: (res) => {
      if (res.selectedProfile) {
        api
          .yggdrasilSaveProfile(
            yggUrl.trim(),
            res.selectedProfile,
            res.accessToken,
            res.clientToken
          )
          .then((acc) => {
            queryClient.invalidateQueries({ queryKey: ["accounts"] });
            setAddModalOpen(false);
            setSelectedId(acc.id);
            pushToast({ type: "success", title: `Вход выполнен: ${acc.username}` });
          });
      } else if (res.availableProfiles.length > 0) {
        setYggPending(res);
      } else {
        pushToast({
          type: "error",
          title: "У этого аккаунта Yggdrasil нет игровых профилей",
        });
      }
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка входа Yggdrasil",
        description: formatError(e),
      }),
  });

  const setActiveMutation = useMutation({
    mutationFn: (id: string) => api.setActiveAccount(id),
    onSuccess: (acc) => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      pushToast({ type: "success", title: `Активный профиль: ${acc.username}` });
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка смены аккаунта",
        description: formatError(e),
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteAccount(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      queryClient.invalidateQueries({ queryKey: ["auth-statuses"] });
      pushToast({ type: "info", title: "Профиль удалён" });
    },
    onError: (e) =>
      pushToast({
        type: "error",
        title: "Ошибка удаления",
        description: formatError(e),
      }),
  });

  const handleDirectSkinUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !selectedAccount) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result ?? "");
      try {
        if (selectedAccount.accountType === "microsoft") {
          const b64 = dataUrl.split(",")[1] ?? "";
          await api.uploadMicrosoftSkin(selectedAccount.id, b64, skinModel);
          await queryClient.invalidateQueries({
            queryKey: ["ms-profile", selectedAccount.id],
          });
        } else {
          await api.setOfflineSkin(selectedAccount.id, dataUrl, skinModel);
        }
        await queryClient.invalidateQueries({ queryKey: ["accounts"] });
        pushToast({ type: "success", title: "Скин обновлён" });
      } catch (err) {
        pushToast({
          type: "error",
          title: "Ошибка загрузки скина",
          description: formatError(err),
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLibraryFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      setSavingSkin(true);
      try {
        const cleanName = file.name.replace(/\.png$/i, "");
        await api.saveSkinToLibrary({
          name: cleanName || "Скин",
          model: skinModel,
          dataUrl: String(reader.result ?? ""),
        });
        await queryClient.invalidateQueries({ queryKey: ["saved-skins"] });
        pushToast({
          type: "success",
          title: `Скин «${cleanName}» добавлен в библиотеку`,
        });
      } catch (err) {
        pushToast({
          type: "error",
          title: "Ошибка сохранения скина",
          description: formatError(err),
        });
      } finally {
        setSavingSkin(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImportByNick = async (e: React.FormEvent) => {
    e.preventDefault();
    const nick = importNick.trim();
    if (!nick) return;
    setSavingSkin(true);
    try {
      await api.saveSkinToLibrary({
        name: nick,
        model: skinModel,
        usernameLookup: nick,
      });
      setImportNick("");
      await queryClient.invalidateQueries({ queryKey: ["saved-skins"] });
      pushToast({
        type: "success",
        title: `Скин игрока ${nick} сохранён в библиотеку`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось найти скин по нику",
        description: formatError(err),
      });
    } finally {
      setSavingSkin(false);
    }
  };

  const handleSaveCurrentSkinToLibrary = async () => {
    if (!selectedAccount?.skinUrl) return;
    setSavingSkin(true);
    try {
      await api.saveSkinToLibrary({
        name: selectedAccount.username,
        model: selectedAccount.skinModel || "classic",
        dataUrl: selectedAccount.skinUrl,
      });
      await queryClient.invalidateQueries({ queryKey: ["saved-skins"] });
      pushToast({
        type: "success",
        title: `Скин «${selectedAccount.username}» сохранён в библиотеку`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось сохранить текущий скин",
        description: formatError(err),
      });
    } finally {
      setSavingSkin(false);
    }
  };

  const handleApplyLibrarySkin = async (skin: SavedSkin) => {
    if (!selectedAccount) return;
    setApplyingSkinId(skin.id);
    try {
      await api.applySavedSkin(selectedAccount.id, skin.id);
      await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      if (selectedAccount.accountType === "microsoft") {
        await queryClient.invalidateQueries({
          queryKey: ["ms-profile", selectedAccount.id],
        });
      }
      pushToast({
        type: "success",
        title: `Применён скин «${skin.name}»`,
        description: `Профиль: ${selectedAccount.username}`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось применить скин",
        description: formatError(err),
      });
    } finally {
      setApplyingSkinId(null);
    }
  };

  const handleDeleteLibrarySkin = async (skin: SavedSkin) => {
    try {
      await api.deleteSavedSkin(skin.id);
      await queryClient.invalidateQueries({ queryKey: ["saved-skins"] });
      pushToast({ type: "info", title: `Удалён скин «${skin.name}»` });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка удаления скина",
        description: formatError(err),
      });
    }
  };

  const hasMicrosoftAccounts = accounts.some(
    (a) => a.accountType === "microsoft"
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">
            Личный кабинет и скины
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Управление профилями Microsoft, Yggdrasil и Offline, 3D-студия и глобальная библиотека скинов
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {hasMicrosoftAccounts && (
            <button
              type="button"
              disabled={refreshTokensMutation.isPending}
              onClick={() => refreshTokensMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-zinc-200 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshTokensMutation.isPending ? "animate-spin" : ""}`}
              />
              Проверить токены
            </button>
          )}
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="btn-luminous px-5 py-2.5 text-xs"
          >
            <UserPlus className="w-4 h-4" />
            Добавить профиль
          </button>
        </div>
      </div>

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Accounts List (4 cols) */}
        <div className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Профили ({accounts.length})
            </span>
          </div>

          {accountsQuery.isLoading ? (
            <div className="py-12 flex justify-center text-zinc-500">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : accounts.length === 0 ? (
            <div className="obsidian-panel rounded-3xl p-8 text-center space-y-3">
              <User className="w-9 h-9 text-zinc-600 mx-auto" />
              <div className="text-sm font-semibold text-zinc-200">
                Нет добавленных аккаунтов
              </div>
              <p className="text-xs text-zinc-500">
                Войдите через Microsoft, Ely.by или создайте локальный профиль.
              </p>
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="btn-luminous px-4 py-2 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить профиль
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {accounts.map((acc) => {
                const isSelected = selectedAccount?.id === acc.id;
                const st = statusByAccount.get(acc.id);
                const needsReauth = st?.status === "reauth_required";
                return (
                  <div
                    key={acc.id}
                    onClick={() => setSelectedId(acc.id)}
                    className={`obsidian-panel rounded-2xl p-3.5 border transition cursor-pointer ${
                      isSelected
                        ? "border-[var(--accent-400)] bg-white/[0.06]"
                        : "border-white/[0.07] hover:border-white/15"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <PlayerHeadAvatar
                        skinUrl={acc.skinUrl}
                        username={acc.username}
                        size={44}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-white truncate">
                            {acc.username}
                          </span>
                          {acc.isActive && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300 shrink-0">
                              Активный
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className="text-[11px] text-zinc-400 capitalize">
                            {acc.accountType === "microsoft"
                              ? "Microsoft"
                              : acc.accountType === "yggdrasil"
                                ? "Yggdrasil"
                                : "Offline"}
                          </span>
                          {acc.accountType === "microsoft" && st && (
                            <>
                              <span className="text-zinc-600">•</span>
                              {needsReauth ? (
                                <span className="inline-flex items-center gap-1 text-[11px] text-amber-300 font-medium">
                                  <AlertTriangle className="w-3 h-3" />
                                  Нужен вход
                                </span>
                              ) : st.status === "valid" ? (
                                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                                  <CheckCircle2 className="w-3 h-3" />
                                  {formatTokenRemaining(st.expiresAt)}
                                </span>
                              ) : (
                                <span className="text-[11px] text-red-400">
                                  Ошибка сети
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-white/[0.06]">
                      {!acc.isActive ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMutation.mutate(acc.id);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-zinc-100 transition cursor-pointer"
                        >
                          <Check className="w-3 h-3 text-emerald-400" />
                          Сделать активным
                        </button>
                      ) : (
                        <span className="text-[11px] text-zinc-500 font-mono truncate">
                          {acc.uuid.slice(0, 8)}...
                        </span>
                      )}

                      <div className="flex items-center gap-1">
                        {needsReauth && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAddTab("microsoft");
                              setAddModalOpen(true);
                              startMsLogin();
                            }}
                            className="px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 transition cursor-pointer"
                          >
                            Войти заново
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteMutation.mutate(acc.id);
                          }}
                          className="p-1.5 rounded-xl text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                          title="Удалить профиль"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: 3D Skin Studio + Global Skin Library (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {selectedAccount ? (
            <>
              {/* 3D Skin Studio Card */}
              <section className="obsidian-panel rounded-3xl p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                <div className="md:col-span-5 flex flex-col items-center">
                  <SkinViewer3D
                    skinUrl={selectedAccount.skinUrl}
                    capeUrl={selectedAccount.capeUrl}
                    model={skinModel}
                    username={selectedAccount.username}
                  />
                </div>

                <div className="md:col-span-7 space-y-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-extrabold text-white">
                        {selectedAccount.username}
                      </h2>
                      {selectedAccount.accountType === "microsoft" && (
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                      UUID: {selectedAccount.uuid}
                    </div>
                  </div>

                  {/* Model toggle */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-zinc-300">
                      Модель рук
                    </div>
                    <div className="inline-flex rounded-full border border-white/10 bg-black/40 p-1">
                      {(["classic", "slim"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSkinModel(m)}
                          className={`px-3.5 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                            skinModel === m
                              ? "text-zinc-950"
                              : "text-zinc-400 hover:text-white"
                          }`}
                          style={
                            skinModel === m
                              ? { backgroundColor: "var(--accent-500)" }
                              : undefined
                          }
                        >
                          {m === "classic" ? "Classic (Steve)" : "Slim (Alex)"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Direct skin actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      ref={skinFileRef}
                      type="file"
                      accept="image/png"
                      className="hidden"
                      onChange={handleDirectSkinUpload}
                    />
                    <button
                      type="button"
                      onClick={() => skinFileRef.current?.click()}
                      className="btn-luminous px-4 py-2 text-xs"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Загрузить PNG
                    </button>

                    {selectedAccount.skinUrl && (
                      <button
                        type="button"
                        disabled={savingSkin}
                        onClick={handleSaveCurrentSkinToLibrary}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-semibold text-zinc-200 transition cursor-pointer"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        В библиотеку
                      </button>
                    )}
                  </div>

                  {/* Microsoft Capes */}
                  {selectedAccount.accountType === "microsoft" &&
                    msProfileQuery.data &&
                    msProfileQuery.data.capes.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                        <div className="text-xs font-semibold text-zinc-300">
                          Плащи Microsoft
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.setMicrosoftCape(
                                selectedAccount.id,
                                null
                              );
                              await queryClient.invalidateQueries({
                                queryKey: ["accounts"],
                              });
                              await queryClient.invalidateQueries({
                                queryKey: ["ms-profile", selectedAccount.id],
                              });
                            }}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
                              !selectedAccount.capeUrl
                                ? "accent-active"
                                : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
                            }`}
                          >
                            Без плаща
                          </button>
                          {msProfileQuery.data.capes.map((cape) => {
                            const active =
                              cape.state.toUpperCase() === "ACTIVE";
                            return (
                              <button
                                key={cape.id}
                                type="button"
                                onClick={async () => {
                                  await api.setMicrosoftCape(
                                    selectedAccount.id,
                                    cape.id
                                  );
                                  await queryClient.invalidateQueries({
                                    queryKey: ["accounts"],
                                  });
                                  await queryClient.invalidateQueries({
                                    queryKey: [
                                      "ms-profile",
                                      selectedAccount.id,
                                    ],
                                  });
                                }}
                                className={`px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
                                  active
                                    ? "accent-active"
                                    : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
                                }`}
                              >
                                {cape.alias || "Плащ"}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                </div>
              </section>

              {/* Global Skin Library Card */}
              <section className="obsidian-panel rounded-3xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-white flex items-center gap-2">
                      <Sparkles
                        className="w-4 h-4"
                        style={{ color: "var(--accent-400)" }}
                      />
                      Глобальная библиотека скинов
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Сохраняйте скины из PNG или по нику игрока и применяйте к профилю в 1 клик
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={libraryFileRef}
                      type="file"
                      accept="image/png"
                      className="hidden"
                      onChange={handleLibraryFileUpload}
                    />
                    <form
                      onSubmit={handleImportByNick}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        value={importNick}
                        onChange={(e) => setImportNick(e.target.value)}
                        placeholder="Импорт по нику..."
                        className="px-3 py-1.5 rounded-xl border border-white/10 bg-[#0b0c10] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-white/25 w-40"
                      />
                      <button
                        type="submit"
                        disabled={savingSkin || !importNick.trim()}
                        className="px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-100 transition cursor-pointer disabled:opacity-40"
                      >
                        Найти
                      </button>
                    </form>
                    <button
                      type="button"
                      disabled={savingSkin}
                      onClick={() => libraryFileRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-100 transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Файл PNG
                    </button>
                  </div>
                </div>

                {savedSkins.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    Библиотека пуста — добавьте PNG-скин или введите любой ник Minecraft выше.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {savedSkins.map((skin) => (
                      <div
                        key={skin.id}
                        className="rounded-2xl p-3 flex flex-col items-center gap-2.5 group hover:bg-white/[0.04] transition"
                      >
                        <PlayerHeadAvatar
                          skinUrl={skin.dataUrl}
                          username={skin.name}
                          size={56}
                        />
                        <div className="w-full text-center min-w-0">
                          <div className="text-xs font-semibold text-zinc-100 truncate">
                            {skin.name}
                          </div>
                          <div className="text-[10px] text-zinc-500 capitalize">
                            {skin.model}
                          </div>
                        </div>
                        <div className="w-full flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={applyingSkinId === skin.id}
                            onClick={() => handleApplyLibrarySkin(skin)}
                            className="flex-1 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white text-zinc-100 hover:text-zinc-950 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                          >
                            {applyingSkinId === skin.id ? "..." : "Применить"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteLibrarySkin(skin)}
                            className="p-1.5 rounded-xl text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                            title="Удалить"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : (
            <div className="obsidian-panel rounded-3xl p-12 text-center space-y-3">
              <Camera className="w-10 h-10 text-zinc-600 mx-auto" />
              <div className="text-sm font-semibold text-zinc-300">
                Выберите профиль слева или добавьте новый
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add Account Modal */}
      {addModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => {
              stopMsPolling();
              setDeviceCode(null);
              setYggPending(null);
              setAddModalOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl obsidian-modal p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white">
                  Добавить профиль
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    stopMsPolling();
                    setDeviceCode(null);
                    setYggPending(null);
                    setAddModalOpen(false);
                  }}
                  className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-black/50 border border-white/[0.08]">
                {(
                  [
                    { id: "microsoft", label: "Microsoft" },
                    { id: "offline", label: "Offline" },
                    { id: "yggdrasil", label: "Yggdrasil" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setAddTab(t.id)}
                    className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                      addTab === t.id
                        ? "text-zinc-950"
                        : "text-zinc-400 hover:text-white"
                    }`}
                    style={
                      addTab === t.id
                        ? { backgroundColor: "var(--accent-500)" }
                        : undefined
                    }
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {addTab === "microsoft" && (
                <div className="space-y-4">
                  {!deviceCode ? (
                    <>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        Официальная лицензия Minecraft через Microsoft Device Code Flow. Токены хранятся в системном защищённом хранилище Windows и продлеваются автоматически.
                      </p>
                      <button
                        type="button"
                        onClick={startMsLogin}
                        className="w-full btn-luminous py-2.5 text-xs justify-center"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        Войти через Microsoft
                      </button>
                    </>
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-2xl border border-white/10 bg-black/50 p-4 text-center space-y-2">
                        <div className="text-[11px] text-zinc-400">
                          Код подтверждения
                        </div>
                        <div className="text-2xl font-mono font-extrabold tracking-widest text-white">
                          {deviceCode.userCode}
                        </div>
                        <div className="flex items-center justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              api
                                .copyTextToClipboard(deviceCode.userCode)
                                .catch(() => {});
                              pushToast({
                                type: "success",
                                title: "Код скопирован",
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-zinc-100 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Копировать
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              api.openExternalUrl(deviceCode.verificationUri)
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Открыть
                          </button>
                        </div>
                      </div>
                      {pollingMs && (
                        <div className="flex items-center justify-center gap-2 text-xs text-zinc-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Ожидаем подтверждения входа в браузере...
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {addTab === "offline" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createOfflineMutation.mutate();
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Никнейм
                    </label>
                    <input
                      value={offlineName}
                      onChange={(e) => setOfflineName(e.target.value)}
                      placeholder="Steve"
                      required
                      className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none focus:border-white/25"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Свой UUID (необязательно)
                    </label>
                    <input
                      value={offlineUuid}
                      onChange={(e) => setOfflineUuid(e.target.value)}
                      placeholder="Автоматически по нику"
                      className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white font-mono outline-none focus:border-white/25"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowNonStandard}
                      onChange={(e) => setAllowNonStandard(e.target.checked)}
                    />
                    Разрешить нестандартный ник
                  </label>
                  <button
                    type="submit"
                    disabled={createOfflineMutation.isPending}
                    className="w-full btn-luminous py-2.5 text-xs justify-center"
                  >
                    Создать оффлайн-профиль
                  </button>
                </form>
              )}

              {addTab === "yggdrasil" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    yggLoginMutation.mutate();
                  }}
                  className="space-y-3"
                >
                  <div className="flex flex-wrap gap-1.5">
                    {YGGDRASIL_PRESETS.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => setYggUrl(p.url)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] text-zinc-300 cursor-pointer"
                      >
                        <Globe className="w-3 h-3" />
                        {p.name}
                      </button>
                    ))}
                  </div>
                  <input
                    value={yggUrl}
                    onChange={(e) => setYggUrl(e.target.value)}
                    placeholder="Authlib-Injector API URL"
                    required
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none"
                  />
                  <input
                    value={yggUser}
                    onChange={(e) => setYggUser(e.target.value)}
                    placeholder="Email / логин"
                    required
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none"
                  />
                  <input
                    type="password"
                    value={yggPass}
                    onChange={(e) => setYggPass(e.target.value)}
                    placeholder="Пароль"
                    required
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none"
                  />
                  {yggPending && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-xs text-zinc-300 font-semibold">
                        Выберите игровой профиль:
                      </div>
                      {yggPending.availableProfiles.map((prof) => (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={async () => {
                            const acc = await api.yggdrasilSaveProfile(
                              yggUrl.trim(),
                              prof,
                              yggPending.accessToken,
                              yggPending.clientToken
                            );
                            await queryClient.invalidateQueries({
                              queryKey: ["accounts"],
                            });
                            setYggPending(null);
                            setAddModalOpen(false);
                            setSelectedId(acc.id);
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white cursor-pointer"
                        >
                          {prof.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={yggLoginMutation.isPending}
                    className="w-full btn-luminous py-2.5 text-xs justify-center"
                  >
                    Войти через Yggdrasil
                  </button>
                </form>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
