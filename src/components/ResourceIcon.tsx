import { useEffect, useState } from "react";

/**
 * Generates a crisp 2-letter monogram for mods/resourcepacks/shaders without an icon:
 * - 2+ words -> first letter of word 1 + first letter of word 2 (e.g. "Better Mount HUD" -> "BM")
 * - 1 word   -> first letter + last letter (e.g. "Sodium" -> "SM", "Continuity" -> "CY")
 */
export function getResourceMonogram(rawName: string): string {
  const cleaned = rawName
    .replace(/\.(jar|zip)(\.disabled)?$/i, "")
    .replace(/[-_+]v?\d+[\d.+a-z-]*$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();

  const words = cleaned
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Zа-яА-ЯёЁ0-9]/g, ""))
    .filter((w) => w.length > 0);

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (words.length === 1) {
    const w = words[0];
    if (w.length >= 2) {
      return `${w[0]}${w[w.length - 1]}`.toUpperCase();
    }
    return w[0].toUpperCase();
  }
  return "MC";
}

interface ResourceIconProps {
  name: string;
  iconUrl?: string | null;
  iconDataUrl?: string | null;
  size?: number;
  className?: string;
}

export function ResourceIcon({
  name,
  iconUrl,
  iconDataUrl,
  size = 40,
  className = "",
}: ResourceIconProps) {
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => {
    setImgErr(false);
  }, [iconUrl, iconDataUrl]);
  const src = !imgErr ? iconUrl || iconDataUrl : null;
  const monogram = getResourceMonogram(name);

  return (
    <div
      style={{ width: size, height: size }}
      className={`rounded-xl overflow-hidden border border-white/10 bg-white/[0.05] flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {src ? (
        <img
          src={src}
          alt={name}
          onError={() => setImgErr(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span
          className="font-bold tracking-tight text-zinc-200"
          style={{ fontSize: Math.max(11, Math.round(size * 0.34)) }}
        >
          {monogram}
        </span>
      )}
    </div>
  );
}
