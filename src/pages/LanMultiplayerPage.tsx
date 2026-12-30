import { useState } from "react";
import { Loader2, Radio, Search, Server, Wifi } from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import type { LanWorldAnnouncement, ServerPingResult } from "../lib/types";

export function LanMultiplayerPage() {
  const showToast = useAppStore((s) => s.showToast);

  // Server SLP ping
  const [serverAddr, setServerAddr] = useState("mc.hypixel.net");
  const [pinging, setPinging] = useState(false);
  const [pingResult, setPingResult] = useState<ServerPingResult | null>(null);

  // LAN Discovery
  const [scanning, setScanning] = useState(false);
  const [lanWorlds, setLanWorlds] = useState<LanWorldAnnouncement[]>([]);

  // LAN Broadcast
  const [motd, setMotd] = useState("Supex LAN World");
  const [port, setPort] = useState("25565");

  const handlePing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverAddr.trim()) return;
    setPinging(true);
    try {
      const res = await api.pingMcServer(serverAddr.trim());
      setPingResult(res);
    } catch (err) {
      showToast("error", formatError(err));
    } finally {
      setPinging(false);
    }
  };

  const handleScanLan = async () => {
    setScanning(true);
    try {
      const found = await api.discoverLanWorlds(2200);
      setLanWorlds(found);
      if (found.length === 0) {
        showToast("info", "Активные LAN-миры в локальной сети не обнаружены");
      }
    } catch (err) {
      showToast("error", formatError(err));
    } finally {
      setScanning(false);
    }
  };

  const handleBroadcast = async () => {
    try {
      await api.broadcastLanWorld(motd.trim() || "Supex LAN", Number(port) || 25565);
      showToast("success", `Анонс LAN-мира отправлен на порт ${port}`);
    } catch (err) {
      showToast("error", formatError(err));
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
          Сеть, Серверы и P2P LAN
        </h1>
        <p className="text-sm text-zinc-400">
          Живой пинг серверов Minecraft (SLP) и обнаружение/трансляция LAN-миров (UDP 224.0.2.60:4445)
        </p>
      </div>

      {/* Live Minecraft Server Ping */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Server className="w-4 h-4 text-emerald-400" />
          Проверка статуса сервера (Server List Ping)
        </div>

        <form onSubmit={handlePing} className="flex gap-2">
          <input
            value={serverAddr}
            onChange={(e) => setServerAddr(e.target.value)}
            placeholder="play.example.com:25565"
            className="flex-1 px-3.5 py-2 text-sm font-mono rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={pinging}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold cursor-pointer"
          >
            {pinging ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Пинг
          </button>
        </form>

        {pingResult && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    pingResult.online ? "bg-emerald-400" : "bg-red-500"
                  }`}
                />
                <span className="font-mono text-sm font-semibold text-zinc-100">
                  {pingResult.address}
                </span>
                {pingResult.versionName && (
                  <span className="text-xs px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">
                    {pingResult.versionName}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">{pingResult.motd}</p>
            </div>
            {pingResult.online && (
              <div className="text-right font-mono text-xs space-y-0.5">
                <div className="text-emerald-300 font-bold">
                  {pingResult.playersOnline ?? 0} / {pingResult.playersMax ?? 0} игроков
                </div>
                {pingResult.latencyMs !== null && (
                  <div className="text-zinc-500">{pingResult.latencyMs} мс</div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* LAN Discovery & Broadcast */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Wifi className="w-4 h-4 text-emerald-400" />
              Поиск LAN-миров
            </div>
            <button
              onClick={handleScanLan}
              disabled={scanning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-medium cursor-pointer"
            >
              {scanning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Сканировать
            </button>
          </div>

          <div className="space-y-2">
            {lanWorlds.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Откройте мир для сети в Minecraft («Open to LAN») и нажмите «Сканировать».
              </p>
            ) : (
              lanWorlds.map((w, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold text-zinc-100">{w.motd}</div>
                    <div className="font-mono text-zinc-500">
                      {w.sourceIp}:{w.port}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                    LAN
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Radio className="w-4 h-4 text-emerald-400" />
            Трансляция мира в LAN
          </div>
          <div className="space-y-3">
            <input
              value={motd}
              onChange={(e) => setMotd(e.target.value)}
              placeholder="Название мира (MOTD)"
              className="w-full px-3 py-2 text-xs rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100"
            />
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="Порт (например, 25565)"
              className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100"
            />
            <button
              onClick={handleBroadcast}
              className="w-full py-2 rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-xs font-semibold cursor-pointer"
            >
              Отправить LAN-анонс
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
