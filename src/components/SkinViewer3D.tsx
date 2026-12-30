import { useEffect, useRef, useState } from "react";
import {
  IdleAnimation,
  RunningAnimation,
  SkinViewer,
  WalkingAnimation,
} from "skinview3d";
import { Layers, Pause, Play, Zap } from "lucide-react";

interface SkinViewer3DProps {
  skinUrl?: string | null;
  capeUrl?: string | null;
  model?: "classic" | "slim" | string;
  username?: string;
}

export function SkinViewer3D({
  skinUrl,
  capeUrl,
  model = "classic",
  username,
}: SkinViewer3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<SkinViewer | null>(null);
  const [anim, setAnim] = useState<"idle" | "walk" | "run">("walk");
  const [showOuter, setShowOuter] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const viewer = new SkinViewer({
      canvas,
      width: 260,
      height: 330,
    });
    viewer.fov = 45;
    viewer.zoom = 0.85;
    viewer.autoRotate = false;
    viewer.animation = new WalkingAnimation();
    viewerRef.current = viewer;

    return () => {
      viewer.dispose();
      viewerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const resolvedModel = model === "slim" ? "slim" : "default";
    if (skinUrl) {
      viewer.loadSkin(skinUrl, { model: resolvedModel }).catch(() => {});
    } else if (username) {
      // Fallback to Minecraft avatar texture if no custom URL
      viewer
        .loadSkin(`https://minotar.net/skin/${encodeURIComponent(username)}`, {
          model: resolvedModel,
        })
        .catch(() => {});
    }
  }, [skinUrl, model, username]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (capeUrl) {
      viewer.loadCape(capeUrl).catch(() => {});
    } else {
      viewer.resetCape();
    }
  }, [capeUrl]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (anim === "idle") viewer.animation = new IdleAnimation();
    else if (anim === "walk") viewer.animation = new WalkingAnimation();
    else viewer.animation = new RunningAnimation();
  }, [anim]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const skin = viewer.playerObject.skin;
    skin.head.outerLayer.visible = showOuter;
    skin.body.outerLayer.visible = showOuter;
    skin.rightArm.outerLayer.visible = showOuter;
    skin.leftArm.outerLayer.visible = showOuter;
    skin.rightLeg.outerLayer.visible = showOuter;
    skin.leftLeg.outerLayer.visible = showOuter;
  }, [showOuter]);

  return (
    <div className="flex flex-col items-center">
      <div className="relative rounded-2xl border border-zinc-800 bg-gradient-to-b from-zinc-900 to-zinc-950 p-2 overflow-hidden">
        <canvas ref={canvasRef} className="cursor-grab active:cursor-grabbing" />
      </div>

      <div className="flex items-center gap-1.5 mt-3">
        {(
          [
            { id: "idle", label: "Покой", icon: Pause },
            { id: "walk", label: "Ходьба", icon: Play },
            { id: "run", label: "Бег", icon: Zap },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setAnim(item.id)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                anim === item.id
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Icon className="w-3 h-3" />
              {item.label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setShowOuter((v) => !v)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
            showOuter
              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
              : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
          }`}
          title="Второй слой одежды"
        >
          <Layers className="w-3 h-3" />
          2-й слой
        </button>
      </div>
    </div>
  );
}
