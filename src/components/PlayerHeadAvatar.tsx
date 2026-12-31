import { useEffect, useState } from "react";

interface PlayerHeadAvatarProps {
  skinUrl?: string | null;
  username: string;
  size?: number;
  className?: string;
}

const headCache = new Map<string, string>();

function renderHeadToDataUrl(url: string): Promise<string> {
  const cached = headCache.get(url);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const outSize = 64;
        const canvas = document.createElement("canvas");
        canvas.width = outSize;
        canvas.height = outSize;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("no 2d context"));
        ctx.imageSmoothingEnabled = false;

        // Scale unit (8px on a standard 64px wide skin; scales cleanly for 128px+ HD skins)
        const unit = img.width / 8;
        // Base face layer (8, 8, 8, 8) — full edge-to-edge bleed with exact 1:1 proportions
        ctx.drawImage(img, unit, unit, unit, unit, 0, 0, outSize, outSize);
        // Outer hat/hair layer (40, 8, 8, 8) overlaid edge-to-edge cleanly
        ctx.drawImage(img, unit * 5, unit, unit, unit, 0, 0, outSize, outSize);

        const dataUrl = canvas.toDataURL("image/png");
        if (headCache.size >= 100) {
          const oldestKey = headCache.keys().next().value;
          if (oldestKey !== undefined) headCache.delete(oldestKey);
        }
        headCache.set(url, dataUrl);
        resolve(dataUrl);
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error("skin load failed"));
    img.src = url;
  });
}

export function PlayerHeadAvatar({
  skinUrl,
  username,
  size = 36,
  className = "",
}: PlayerHeadAvatarProps) {
  const [headUrl, setHeadUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const primary =
      skinUrl ||
      (username
        ? `https://minotar.net/skin/${encodeURIComponent(username)}`
        : null);
    if (!primary) {
      setHeadUrl(null);
      return;
    }

    renderHeadToDataUrl(primary)
      .then((res) => {
        if (alive) setHeadUrl(res);
      })
      .catch(() => {
        if (alive) setHeadUrl(null);
      });

    return () => {
      alive = false;
    };
  }, [skinUrl, username]);

  const initial = (username || "?").slice(0, 1).toUpperCase();

  return (
    <div
      style={{ width: size, height: size }}
      className={`rounded-xl overflow-hidden bg-zinc-900 border border-white/15 flex items-center justify-center shrink-0 ${className}`}
    >
      {headUrl ? (
        <img
          src={headUrl}
          alt={username}
          style={{ imageRendering: "pixelated" }}
          className="w-full h-full object-cover scale-[1.03]"
        />
      ) : (
        <span className="text-xs font-bold" style={{ color: "var(--accent-400)" }}>
          {initial}
        </span>
      )}
    </div>
  );
}
