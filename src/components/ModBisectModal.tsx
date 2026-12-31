import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import type { InstalledResource } from "../lib/types";

interface ModBisectModalProps {
  open: boolean;
  instanceId: string;
  mods: InstalledResource[];
  onClose: () => void;
}

export function ModBisectModal({
  open,
  instanceId,
  mods,
  onClose,
}: ModBisectModalProps) {
  const pushToast = useAppStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const currentEnabled = useMemo(
    () =>
      mods
        .filter((m) => m.enabled)
        .map((m) => m.fileName.replace(/\.disabled$/i, "")),
    [mods]
  );

  // Snapshot initially enabled mods once when bisect starts so mid-bisect refetches never corrupt restore
  const initialSnapshotRef = useRef<string[]>([]);

  const [started, setStarted] = useState(false);
  const [suspects, setSuspects] = useState<string[]>([]);
  const [activeHalf, setActiveHalf] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [culprit, setCulprit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setStarted(false);
      setSuspects([]);
      setActiveHalf([]);
      setStep(0);
      setCulprit(null);
      initialSnapshotRef.current = [];
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !started && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, started, busy, onClose]);

  if (!open) return null;

  const baselineCount = started
    ? initialSnapshotRef.current.length
    : currentEnabled.length;
  const estimatedSteps = Math.max(
    1,
    Math.ceil(Math.log2(Math.max(2, baselineCount)))
  );

  const startBisect = async () => {
    initialSnapshotRef.current = [...currentEnabled];
    await applyHalf(currentEnabled, 1);
  };

  const applyHalf = async (list: string[], nextStep: number) => {
    setBusy(true);
    try {
      const mid = Math.ceil(list.length / 2);
      const half = list.slice(0, mid);
      await api.setModsEnabledBatch(instanceId, half);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", instanceId, "mod"],
      });
      setSuspects(list);
      setActiveHalf(half);
      setStep(nextStep);
      setStarted(true);
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка переключения модов",
        description: formatError(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOutcome = async (crashed: boolean) => {
    const mid = Math.ceil(suspects.length / 2);
    const nextSuspects = crashed ? suspects.slice(0, mid) : suspects.slice(mid);
    if (nextSuspects.length <= 1) {
      setCulprit(nextSuspects[0] ?? null);
      return;
    }
    await applyHalf(nextSuspects, step + 1);
  };

  const handleRestoreAll = async (excludeCulprit?: string) => {
    setBusy(true);
    try {
      const baseline =
        initialSnapshotRef.current.length > 0
          ? initialSnapshotRef.current
          : currentEnabled;
      const restored = excludeCulprit
        ? baseline.filter((f) => f !== excludeCulprit)
        : baseline;
      await api.setModsEnabledBatch(instanceId, restored);
      await queryClient.invalidateQueries({
        queryKey: ["instance-resources", instanceId, "mod"],
      });
      pushToast({
        type: "success",
        title: excludeCulprit
          ? `Мод «${excludeCulprit}» отключён, остальные восстановлены`
          : "Исходный набор модов восстановлен",
      });
      setStarted(false);
      setCulprit(null);
      onClose();
    } catch (err) {
      pushToast({
        type: "error",
        title: "Ошибка восстановления модов",
        description: formatError(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => {
        if (!started && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl obsidian-modal p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Bug className="w-4 h-4 text-amber-400" />
            Поиск сломанного мода (Mod Bisect)
          </h2>
          {!started && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {!started ? (
          <div className="space-y-4">
            <p className="text-xs text-zinc-300 leading-relaxed">
              Лаунчер запомнит текущее состояние всех{" "}
              <strong className="text-white">{currentEnabled.length}</strong>{" "}
              включённых модов, разделит их пополам и поможет найти виновника краша примерно за{" "}
              <strong className="text-white">{estimatedSteps} шагов</strong>. Вы сами запускаете тест и отмечаете результат; в любой момент можно вернуть всё как было.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-full border border-white/10 bg-white/[0.04] text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={busy || currentEnabled.length < 2}
                onClick={startBisect}
                className="btn-luminous px-5 py-2 text-xs"
              >
                Начать поиск
              </button>
            </div>
          </div>
        ) : culprit ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-1.5">
              <div className="text-xs font-bold text-amber-300">
                Найден вероятный виновник краша:
              </div>
              <div className="text-sm font-mono font-bold text-white break-all">
                {culprit}
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRestoreAll()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-white/10 bg-white/[0.04] text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Вернуть всё как было
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRestoreAll(culprit)}
                className="btn-luminous px-5 py-2 text-xs"
              >
                Отключить этот мод и вернуть остальные
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">Шаг {step}</span>
                <span className="text-zinc-400">
                  Подозреваемых: {suspects.length} • Включено сейчас: {activeHalf.length}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Запустите игру, проверьте, воспроизводится ли краш, и выберите результат ниже.
              </p>
            </div>

            <button
              type="button"
              onClick={async () => {
                try {
                  await api.launchInstance(instanceId);
                } catch (err) {
                  pushToast({
                    type: "error",
                    title: "Ошибка запуска теста",
                    description: formatError(err),
                  });
                }
              }}
              className="btn-luminous w-full py-2.5 rounded-2xl text-xs font-extrabold inline-flex items-center justify-center gap-2"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Запустить тест Minecraft
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleOutcome(true)}
                className="py-2.5 rounded-2xl border border-red-500/30 bg-red-500/15 hover:bg-red-500/25 text-xs font-bold text-red-200 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Крашнулось
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleOutcome(false)}
                className="py-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-bold text-emerald-200 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Работает нормально
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRestoreAll()}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Прервать и вернуть все моды
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
