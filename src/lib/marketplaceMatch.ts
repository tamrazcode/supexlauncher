import type { InstalledResource } from "./types";

function norm(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Matches a marketplace project (by slug / title) against resources already installed in an instance.
 */
export function findInstalledResource(
  resources: InstalledResource[],
  project: { slug: string; title: string }
): InstalledResource | undefined {
  const nSlug = norm(project.slug);
  const nTitle = norm(project.title);

  return resources.find((res) => {
    const nModId = norm(res.modId);
    const nName = norm(res.name);
    const nFile = norm(res.fileName);

    if (nSlug && nModId && (nModId === nSlug || nModId.replace(/mod$/, "") === nSlug)) {
      return true;
    }
    if (nTitle && nName && nName === nTitle) {
      return true;
    }
    if (nSlug.length >= 4 && nFile.includes(nSlug)) {
      return true;
    }
    if (nTitle.length >= 5 && nName.includes(nTitle)) {
      return true;
    }
    return false;
  });
}
