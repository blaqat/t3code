export const PROJECT_FAVICON_FALLBACK_MARKER = "project-favicon-missing";

export function getProjectFaviconResourceKey(
  environmentId: string,
  workspaceRoot: string,
  faviconPath?: string | null,
) {
  return JSON.stringify([environmentId, workspaceRoot, faviconPath || null]);
}

/** Directory (under the workspace root) where T3 Code stores a user-set project icon. */
export const PROJECT_MANAGED_ICON_DIR = ".t3";

/** Basename (without extension) for the managed project icon file. */
export const PROJECT_MANAGED_ICON_BASENAME = "icon";

/** Extensions written for managed project icons. */
export const PROJECT_MANAGED_ICON_EXTENSIONS = [".png", ".jpg", ".gif", ".svg", ".webp"] as const;
export type ProjectManagedIconExtension = (typeof PROJECT_MANAGED_ICON_EXTENSIONS)[number];

/** Max decoded byte length accepted by `projects.setIcon`. */
export const PROJECT_ICON_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Longest edge used when auto-resizing an oversized project icon. Sidebar
 * icons are tiny; 512px keeps them sharp on retina without shipping megapixels.
 */
export const PROJECT_ICON_MAX_DIMENSION = 512;

/** MIME types accepted by `projects.setIcon`. */
export const PROJECT_ICON_MIME_TYPES = [
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/svg+xml",
  "image/webp",
] as const;
export type ProjectIconMimeType = (typeof PROJECT_ICON_MIME_TYPES)[number];

const PROJECT_ICON_EXTENSION_BY_MIME = {
  "image/png": ".png",
  "image/apng": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/webp": ".webp",
} as const satisfies Record<ProjectIconMimeType, ProjectManagedIconExtension>;

export function managedProjectIconRelativePath(extension: ProjectManagedIconExtension): string {
  return `${PROJECT_MANAGED_ICON_DIR}/${PROJECT_MANAGED_ICON_BASENAME}${extension}`;
}

export function managedProjectIconRelativePaths(): ReadonlyArray<string> {
  return PROJECT_MANAGED_ICON_EXTENSIONS.map(managedProjectIconRelativePath);
}

export function isManagedProjectIconPath(relativePath: string): boolean {
  const normalized = relativePath.replaceAll("\\", "/").replace(/^\.?\//, "");
  return managedProjectIconRelativePaths().includes(normalized);
}

export function extensionForProjectIconMimeType(
  mimeType: string,
): ProjectManagedIconExtension | null {
  const key = mimeType.trim().toLowerCase();
  if (!Object.hasOwn(PROJECT_ICON_EXTENSION_BY_MIME, key)) {
    return null;
  }
  return PROJECT_ICON_EXTENSION_BY_MIME[key as ProjectIconMimeType];
}

export function getProjectFaviconCacheKey(
  environmentId: string,
  workspaceRoot: string,
  url: string,
) {
  let revision = url;

  try {
    const pathname = new URL(url, "https://t3.invalid").pathname;
    revision = pathname.slice(pathname.lastIndexOf("/") + 1);
  } catch {
    // Keep the full value as a safe fallback for malformed URLs.
  }

  return JSON.stringify([environmentId, workspaceRoot, revision]);
}

export function isProjectFaviconFallbackUrl(url: string | null | undefined): boolean {
  if (!url) return false;

  try {
    const pathname = new URL(url, "https://t3.invalid").pathname;
    return pathname.slice(pathname.lastIndexOf("/") + 1) === PROJECT_FAVICON_FALLBACK_MARKER;
  } catch {
    return false;
  }
}

const ANIMATED_FAVICON_EXTENSIONS = new Set([".gif", ".webp", ".apng"]);

/**
 * Heuristic for asset URLs that may animate. Used to freeze icons for
 * settled/snoozed rows so GIF/WebP/APNG favicons do not keep decoding frames
 * off-screen.
 */
export function isLikelyAnimatedProjectIconUrl(url: string | null | undefined): boolean {
  if (!url) return false;

  try {
    const pathname = new URL(url, "https://t3.invalid").pathname.toLowerCase();
    const filename = pathname.slice(pathname.lastIndexOf("/") + 1);
    const dotIndex = filename.lastIndexOf(".");
    if (dotIndex === -1) return false;
    return ANIMATED_FAVICON_EXTENSIONS.has(filename.slice(dotIndex));
  } catch {
    return false;
  }
}
