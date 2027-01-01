import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Globe,
  Link2,
  Loader2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Square,
  Trash2,
  Users,
  Wifi,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { CustomSelect } from "../components/ui/CustomSelect";
import type { LanWorldAnnouncement, ServerPingResult } from "../lib/types";

interface SavedServer {
  name: string;
  address: string;
}

const SERVERS_STORAGE_KEY = "supex_saved_servers_v1";

function loadSavedServers(): SavedServer[] {
  try {
    const raw = localStorage.getItem(SERVERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return [
    { name: "Hypixel", address: "mc.hypixel.net" },
    { name: "CubeCraft", address: "play.cubecraft.net" },
  ];
}

export function LanMultiplayerPage() {
  const pushToast = useAppStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"p2p" | "servers" | "lan">("p2p");
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [tabPill, setTabPill] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  }>({ left: 0, top: 0, width: 0, height: 0 });

  useEffect(() => {
    const update = () => {
      const el = tabBtnRefs.current[tab];
      if (el) {
        setTabPill({
          left: el.offsetLeft,
          top: el.offsetTop,
          width: el.offsetWidth,
          height: el.offsetHeight,
        });
      }
    };
    const raf = requestAnimationFrame(update);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", update);
    };
  }, [tab]);

  // P2P Host state
  const [hostPort, setHostPort] = useState("25565");
  const [relayHost, setRelayHost] = useState("");
  const [startingHost, setStartingHost] = useState(false);

  // P2P Join state
  const [joinCode, setJoinCode] = useState("");
  const [joiningRoom, setJoiningRoom] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Quick Play instance picker
  const [qpInstanceId, setQpInstanceId] = useState("");

  // Servers state
  const [servers, setServers] = useState<SavedServer[]>(loadSavedServers);
  const [newSrvName, setNewSrvName] = useState("");
  const [newSrvAddr, setNewSrvAddr] = useState("");
  const [pings, setPings] = useState<Record<string, ServerPingResult>>({});
  const [pingingAddr, setPingingAddr] = useState<string | null>(null);

  // LAN state
  const [lanWorlds, setLanWorlds] = useState<LanWorldAnnouncement[]>([]);
  const [scanningLan, setScanningLan] = useState(false);
  const [broadcastMotd, setBroadcastMotd] = useState("Supex LAN World");
  const [broadcastPort, setBroadcastPort] = useState("25565");

  const instancesQuery = useQuery({
    queryKey: ["instances"],
    queryFn: () => api.listInstances(),
  });

  const tunnelQuery = useQuery({
    queryKey: ["p2p-tunnel"],
    queryFn: () => api.getP2pTunnelStatus(),
    refetchInterval: tab === "p2p" ? 5000 : false,
  });

  const joinedRoomQuery = useQuery({
    queryKey: ["p2p-joined"],
    queryFn: () => api.getJoinedP2pRoom(),
    refetchInterval: tab === "p2p" ? 5000 : false,
  });

  const instances = instancesQuery.data ?? [];
  const activeQpInstance =
    instances.find((i) => i.id === qpInstanceId) ?? instances[0] ?? null;

  const copyValue = (val: string, label: string) => {
    api.copyTextToClipboard(val).catch(() => {});
    setCopiedText(val);
    setTimeout(() => setCopiedText(null), 1600);
    pushToast({ type: "success", title: `${label} скопирован` });
  };

  const handleQuickPlay = async (serverAddress: string) => {
    if (!activeQpInstance) {
      pushToast({
        type: "warning",
        title: "Нет инстанса для запуска",
        description: "Сначала создайте инстанс Minecraft.",
      });
      return;
    }
    try {
      await api.launchInstance(activeQpInstance.id, null, serverAddress);
      pushToast({
        type: "success",
        title: `Запуск «${activeQpInstance.name}»`,
        description: `Автоподключение к ${serverAddress}`,
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка Quick Play",
        description: formatError(err),
      });
    }
  };

  const handleStartHost = async () => {
    const port = Number(hostPort);
    if (!port || port < 1 || port > 65535) {
      pushToast({ type: "warning", title: "Укажите корректный локальный порт (1–65535)" });
      return;
    }
    setStartingHost(true);
    try {
      const info = await api.startP2pTunnel(port, relayHost.trim() || null);
      queryClient.setQueryData(["p2p-tunnel"], info);
      copyValue(info.roomCode, "Код комнаты");
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось открыть P2P-туннель",
        description: formatError(err),
      });
    } finally {
      setStartingHost(false);
    }
  };

  const handleStopHost = async () => {
    await api.stopP2pTunnel();
    queryClient.setQueryData(["p2p-tunnel"], null);
    pushToast({ type: "info", title: "P2P-туннель остановлен" });
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setJoiningRoom(true);
    try {
      const info = await api.joinP2pRoom(joinCode.trim(), null);
      queryClient.setQueryData(["p2p-joined"], info);
      pushToast({
        type: "success",
        title: `Подключено к комнате ${info.roomCode}`,
        description: "Мир автоматически появился в «Сетевой игре» (LAN)!",
      });
    } catch (err) {
      pushToast({
        type: "error",
        title: "Не удалось подключиться к комнате",
        description: formatError(err),
      });
    } finally {
      setJoiningRoom(false);
    }
  };

  const handleLeaveRoom = async () => {
    await api.leaveP2pRoom();
    queryClient.setQueryData(["p2p-joined"], null);
    pushToast({ type: "info", title: "Вы отключились от комнаты" });
  };

  const handleScanLan = async () => {
    setScanningLan(true);
    try {
      const found = await api.discoverLanWorlds(2200);
      setLanWorlds(found);
      if (found.length > 0) {
        setHostPort(String(found[0].port));
      }
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка сканирования LAN",
        description: formatError(err),
      });
    } finally {
      setScanningLan(false);
    }
  };

  const saveServersList = (next: SavedServer[]) => {
    setServers(next);
    localStorage.setItem(SERVERS_STORAGE_KEY, JSON.stringify(next));
  };

  const handlePing = async (address: string) => {
    setPingingAddr(address);
    try {
      const res = await api.pingMcServer(address);
      setPings((prev) => ({ ...prev, [address]: res }));
    } finally {
      setPingingAddr(null);
    }
  };

  const tunnel = tunnelQuery.data;
  const joined = joinedRoomQuery.data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white flex items-center gap-2.5">
            <Globe className="w-6 h-6" style={{ color: "var(--accent-400)" }} />
            Мультиплеер и P2P
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Игра с друзьями без Hamachi/Radmin по коду комнаты, избранные серверы с Quick Play и локальная сеть
          </p>
        </div>

        {instances.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-400">Инстанс для Quick Play:</span>
            <CustomSelect
              value={activeQpInstance?.id ?? ""}
              onChange={setQpInstanceId}
              options={instances.map((i) => ({
                value: i.id,
                label: i.name,
                sublabel: `${i.mcVersion} • ${i.loaderType}`,
              }))}
              className="w-56"
            />
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="relative flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-black/45 border border-white/[0.08] w-fit">
        {tabPill.width > 0 && (
          <span
            aria-hidden="true"
            style={{
              transform: `translate(${tabPill.left}px, ${tabPill.top}px)`,
              width: `${tabPill.width}px`,
              height: `${tabPill.height}px`,
              backgroundColor: "var(--accent-500)",
            }}
            className="pointer-events-none absolute left-0 top-0 rounded-xl transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
          />
        )}
        {[
          { id: "p2p" as const, label: "Игра с друзьями (P2P)", icon: Users },
          { id: "servers" as const, label: "Избранные серверы", icon: Server },
          { id: "lan" as const, label: "Локальная сеть (LAN)", icon: Wifi },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabBtnRefs.current[item.id] = el;
              }}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative z-10 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors duration-200 cursor-pointer ${
                active
                  ? "text-zinc-950"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: P2P Tunnel */}
      {tab === "p2p" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Host a world */}
          <section className="obsidian-panel rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Radio
                    className="w-4 h-4"
                    style={{ color: "var(--accent-400)" }}
                  />
                  Открыть мир друзьям (Хост)
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Откройте мир для сети в Minecraft (Esc → Открыть для сети) и укажите порт ниже
                </p>
              </div>
              <button
                type="button"
                onClick={handleScanLan}
                disabled={scanningLan}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs text-zinc-300 cursor-pointer shrink-0"
                title="Автоматически найти открытый LAN-мир"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${scanningLan ? "animate-spin" : ""}`}
                />
                Найти порт
              </button>
            </div>

            {tunnel ? (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.08]">
                  <span className="inline-flex items-center gap-2 text-xs font-bold text-emerald-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Комната активна (порт {tunnel.localPort})
                  </span>
                  <button
                    type="button"
                    onClick={handleStopHost}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-red-500/15 border border-red-500/30 text-xs font-semibold text-red-200 hover:bg-red-500/25 cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Закрыть
                  </button>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                        Код для друга в Supex
                      </div>
                      <div className="text-sm font-mono font-extrabold text-white tracking-wide truncate mt-0.5">
                        {tunnel.roomCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyValue(tunnel.roomCode, "Код комнаты")}
                      className="p-2 rounded-xl hover:bg-white/[0.08] text-zinc-200 hover:text-white cursor-pointer shrink-0"
                    >
                      {copiedText === tunnel.roomCode ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="text-[10px] text-zinc-500">
                        Прямой адрес (для любого лаунчера)
                      </div>
                      <div className="text-xs font-mono text-zinc-200 truncate mt-0.5">
                        {tunnel.publicAddress}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(tunnel.publicAddress, "Адрес сервера")
                      }
                      className="p-2 rounded-xl hover:bg-white/[0.08] text-zinc-200 hover:text-white cursor-pointer shrink-0"
                    >
                      {copiedText === tunnel.publicAddress ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Локальный порт Minecraft
                    </label>
                    <input
                      value={hostPort}
                      onChange={(e) => setHostPort(e.target.value)}
                      placeholder="25565 или порт LAN"
                      className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs font-mono text-white outline-none focus:border-white/25"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Ретранслятор (по умолчанию Pinggy)
                    </label>
                    <input
                      value={relayHost}
                      onChange={(e) => setRelayHost(e.target.value)}
                      placeholder="Авто (Pinggy TCP 443)"
                      className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs font-mono text-white outline-none focus:border-white/25"
                    />
                  </div>
                </div>

                {lanWorlds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {lanWorlds.map((w) => (
                      <button
                        key={`${w.sourceIp}:${w.port}`}
                        type="button"
                        onClick={() => setHostPort(String(w.port))}
                        className="px-2.5 py-1 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.1] text-[11px] text-zinc-200 cursor-pointer"
                      >
                        {w.motd} (:{w.port})
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={startingHost}
                  onClick={handleStartHost}
                  className="w-full btn-luminous py-2.5 text-xs justify-center"
                >
                  {startingHost ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Radio className="w-4 h-4" />
                  )}
                  Создать P2P-комнату
                </button>
              </div>
            )}
          </section>

          {/* Join a friend's room */}
          <section className="obsidian-panel rounded-3xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Link2
                  className="w-4 h-4"
                  style={{ color: "var(--accent-400)" }}
                />
                Подключиться к другу
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Вставьте код комнаты (SUPEX-XXXX) или адрес — мир появится в «Сетевой игре» или запустится сразу через Quick Play
              </p>
            </div>

            {joined ? (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.08]">
                  <span className="text-xs font-bold text-sky-300 truncate">
                    Подключено: {joined.roomCode}
                  </span>
                  <button
                    type="button"
                    onClick={handleLeaveRoom}
                    className="px-3 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 cursor-pointer shrink-0"
                  >
                    Отключиться
                  </button>
                </div>
                <div className="text-xs text-zinc-300">
                  Локальный прокси:{" "}
                  <span className="font-mono text-white">
                    127.0.0.1:{joined.localProxyPort}
                  </span>{" "}
                  (транслируется в LAN)
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickPlay(`127.0.0.1:${joined.localProxyPort}`)
                  }
                  className="w-full py-2.5 rounded-2xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-extrabold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Войти в мир друга (Quick Play)
                </button>
              </div>
            ) : (
              <form onSubmit={handleJoinRoom} className="space-y-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">
                    Код комнаты или адрес сервера
                  </label>
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="SUPEX-XXXX или bore.pub:12345"
                    required
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-white/10 bg-black/50 text-xs font-mono text-white outline-none focus:border-white/25"
                  />
                </div>
                <button
                  type="submit"
                  disabled={joiningRoom}
                  className="w-full btn-luminous py-2.5 text-xs justify-center"
                >
                  {joiningRoom ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Users className="w-4 h-4" />
                  )}
                  Подключиться к комнате
                </button>
              </form>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Favorite Servers with Quick Play */}
      {tab === "servers" && (
        <section className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newSrvAddr.trim()) return;
              const next = [
                ...servers,
                {
                  name: newSrvName.trim() || newSrvAddr.trim(),
                  address: newSrvAddr.trim(),
                },
              ];
              saveServersList(next);
              setNewSrvName("");
              setNewSrvAddr("");
            }}
            className="obsidian-panel rounded-3xl p-4 flex flex-wrap items-center gap-2.5"
          >
            <input
              value={newSrvName}
              onChange={(e) => setNewSrvName(e.target.value)}
              placeholder="Название сервера"
              className="px-3.5 py-2 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none w-44"
            />
            <input
              value={newSrvAddr}
              onChange={(e) => setNewSrvAddr(e.target.value)}
              placeholder="Адрес (mc.example.net:25565)"
              required
              className="flex-1 min-w-[200px] px-3.5 py-2 rounded-2xl border border-white/10 bg-black/50 text-xs font-mono text-white outline-none"
            />
            <button type="submit" className="btn-luminous px-4 py-2 text-xs">
              <Plus className="w-3.5 h-3.5" />
              Добавить
            </button>
          </form>

          <div className="space-y-2.5">
            {servers.map((srv, idx) => {
              const ping = pings[srv.address];
              return (
                <div
                  key={`${srv.address}-${idx}`}
                  className="obsidian-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white">
                        {srv.name}
                      </span>
                      <span className="text-xs font-mono text-zinc-500">
                        {srv.address}
                      </span>
                      {ping && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            ping.online
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-red-500/15 text-red-300"
                          }`}
                        >
                          {ping.online
                            ? `${ping.playersOnline ?? 0}/${ping.playersMax ?? 0} • ${ping.latencyMs ?? 0} ms`
                            : "Оффлайн"}
                        </span>
                      )}
                    </div>
                    {ping?.motd && (
                      <div className="text-xs text-zinc-400 mt-1 truncate max-w-xl">
                        {ping.motd}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={pingingAddr === srv.address}
                      onClick={() => handlePing(srv.address)}
                      className="px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-semibold text-zinc-200 cursor-pointer"
                    >
                      {pingingAddr === srv.address ? "..." : "Пинг"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickPlay(srv.address)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      Войти
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        saveServersList(servers.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 rounded-xl text-zinc-500 hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB 3: Local LAN */}
      {tab === "lan" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="obsidian-panel rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">
                Активные LAN-миры в локальной сети
              </h2>
              <button
                type="button"
                disabled={scanningLan}
                onClick={handleScanLan}
                className="btn-luminous px-4 py-1.5 text-xs"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${scanningLan ? "animate-spin" : ""}`}
                />
                Сканировать
              </button>
            </div>
            {lanWorlds.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 py-10 text-center text-xs text-zinc-500">
                Нажмите «Сканировать», чтобы найти открытые миры в локальной сети.
              </div>
            ) : (
              <div className="space-y-2">
                {lanWorlds.map((w) => (
                  <div
                    key={`${w.sourceIp}:${w.port}`}
                    className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-xs font-bold text-white">{w.motd}</div>
                      <div className="text-[11px] font-mono text-zinc-400">
                        {w.sourceIp}:{w.port}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleQuickPlay(`${w.sourceIp}:${w.port}`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white text-zinc-950 text-xs font-bold cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      Войти
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="obsidian-panel rounded-3xl p-6 space-y-3">
            <h2 className="text-sm font-bold text-white">
              Трансляция мира в локальную сеть
            </h2>
            <input
              value={broadcastMotd}
              onChange={(e) => setBroadcastMotd(e.target.value)}
              placeholder="Название мира (MOTD)"
              className="w-full px-3.5 py-2 rounded-2xl border border-white/10 bg-black/50 text-xs text-white outline-none"
            />
            <input
              value={broadcastPort}
              onChange={(e) => setBroadcastPort(e.target.value)}
              placeholder="Порт (25565)"
              className="w-full px-3.5 py-2 rounded-2xl border border-white/10 bg-black/50 text-xs font-mono text-white outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                await api.broadcastLanWorld(
                  broadcastMotd,
                  Number(broadcastPort) || 25565
                );
                pushToast({
                  type: "success",
                  title: "Объявление LAN отправлено в сеть",
                });
              }}
              className="btn-luminous px-4 py-2 text-xs"
            >
              Отправить LAN-пакет
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
