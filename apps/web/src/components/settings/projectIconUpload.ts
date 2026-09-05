/**
 * Client-side preparation for uploaded project icons.
 *
 * Oversized picks are downscaled/re-encoded here so the user never has to
 * hand-shrink a screenshot or GIF. Animated GIFs keep their frames; other
 * rasters become WebP/JPEG. SVG under the byte cap stays vector.
 */
import type { ProjectIconMimeType } from "@t3tools/contracts";
import {
  PROJECT_ICON_MAX_BYTES,
  PROJECT_ICON_MAX_DIMENSION,
  PROJECT_ICON_MIME_TYPES,
} from "@t3tools/shared/projectFavicon";

import { compressAnimatedGifToByteLimit } from "~/lib/gifCompression";
import { compressImageToByteLimit, MAX_COMPRESSIBLE_SOURCE_BYTES } from "~/lib/imageCompression";

export const PROJECT_ICON_ACCEPT_ATTRIBUTE = [
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/svg+xml",
  "image/webp",
  ".png",
  ".apng",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
].join(",");

const EXTENSION_MIME_TYPES: Record<string, ProjectIconMimeType> = {
  ".png": "image/png",
  ".apng": "image/apng",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

export function isProjectIconMimeType(value: string): value is ProjectIconMimeType {
  return (PROJECT_ICON_MIME_TYPES as ReadonlyArray<string>).includes(value);
}

export function resolveProjectIconMimeType(file: {
  readonly name: string;
  readonly type: string;
}): ProjectIconMimeType | null {
  const mimeType = file.type.trim().toLowerCase();
  if (isProjectIconMimeType(mimeType)) {
    return mimeType;
  }
  const extensionMatch = /\.([a-z0-9]+)$/i.exec(file.name.trim());
  if (!extensionMatch) {
    return null;
  }
  return EXTENSION_MIME_TYPES[`.${extensionMatch[1]!.toLowerCase()}`] ?? null;
}

export async function fileToBase64(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export type PreparedProjectIconFile =
  | { ok: true; file: File; mimeType: ProjectIconMimeType; recompressed: boolean }
  | { ok: false; reason: "unsupported" | "too-large" | "unreadable" };

export async function prepareProjectIconFile(file: File): Promise<PreparedProjectIconFile> {
  const sourceMimeType = resolveProjectIconMimeType(file);
  if (sourceMimeType === null) {
    return { ok: false, reason: "unsupported" };
  }
  if (file.size <= PROJECT_ICON_MAX_BYTES) {
    return { ok: true, file, mimeType: sourceMimeType, recompressed: false };
  }
  if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
    return { ok: false, reason: "too-large" };
  }

  const compressed =
    sourceMimeType === "image/gif"
      ? await compressAnimatedGifToByteLimit(file, PROJECT_ICON_MAX_BYTES, {
          maxDimension: PROJECT_ICON_MAX_DIMENSION,
        })
      : await compressImageToByteLimit(file, PROJECT_ICON_MAX_BYTES, {
          maxDimension: PROJECT_ICON_MAX_DIMENSION,
        });
  if (!compressed.ok) {
    return compressed;
  }
  const mimeType = compressed.file.type.trim().toLowerCase();
  if (!isProjectIconMimeType(mimeType)) {
    return { ok: false, reason: "unreadable" };
  }
  return {
    ok: true,
    file: compressed.file,
    mimeType,
    recompressed: compressed.recompressed,
  };
}
