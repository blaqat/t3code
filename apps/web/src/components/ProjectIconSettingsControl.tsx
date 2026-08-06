import type { EnvironmentId, ProjectIconMimeType } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  PROJECT_ICON_MAX_BYTES,
  PROJECT_ICON_MAX_DIMENSION,
  PROJECT_ICON_MIME_TYPES,
} from "@t3tools/shared/projectFavicon";
import { ImageIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import { compressAnimatedGifToByteLimit } from "~/lib/gifCompression";
import { compressImageToByteLimit, MAX_COMPRESSIBLE_SOURCE_BYTES } from "~/lib/imageCompression";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { assetEnvironment } from "~/state/assets";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { ProjectFavicon } from "./ProjectFavicon";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { stackedThreadToast, toastManager } from "./ui/toast";

const ACCEPT_ATTRIBUTE = [
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/svg+xml",
  ".png",
  ".apng",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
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

function isProjectIconMimeType(value: string): value is ProjectIconMimeType {
  return (PROJECT_ICON_MIME_TYPES as ReadonlyArray<string>).includes(value);
}

function resolveProjectIconMimeType(file: File): ProjectIconMimeType | null {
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

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function refreshProjectFaviconUrl(environmentId: EnvironmentId, cwd: string) {
  appAtomRegistry.refresh(
    assetEnvironment.createUrl({
      environmentId,
      input: {
        resource: {
          _tag: "project-favicon",
          cwd,
        },
      },
    }),
  );
}

/**
 * Oversized picks are downscaled/re-encoded client-side so the user never has
 * to hand-shrink a screenshot or GIF. Animated GIFs keep their frames; other
 * rasters become WebP/JPEG. SVG under the byte cap stays vector.
 */
async function prepareProjectIconFile(
  file: File,
): Promise<
  | { ok: true; file: File; mimeType: ProjectIconMimeType; recompressed: boolean }
  | { ok: false; reason: "unsupported" | "too-large" | "unreadable" }
> {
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

export function ProjectIconSettingsControl(input: {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly environmentLabel?: string | null;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const setIcon = useAtomCommand(projectEnvironment.setIcon, {
    reportFailure: false,
  });

  const persistIcon = async (
    image: { mimeType: ProjectIconMimeType; dataBase64: string } | null,
    options?: { recompressed?: boolean },
  ) => {
    const result = await setIcon({
      environmentId: input.environmentId,
      input: {
        cwd: input.workspaceRoot,
        image,
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: image === null ? "Failed to remove project icon" : "Failed to set project icon",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
      }
      return;
    }
    refreshProjectFaviconUrl(input.environmentId, input.workspaceRoot);
    toastManager.add({
      type: "success",
      title: image === null ? "Project icon removed" : "Project icon updated",
      ...(options?.recompressed ? { description: "Image was resized to fit." } : {}),
    });
  };

  const onFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const prepared = await prepareProjectIconFile(file);
      if (!prepared.ok) {
        if (prepared.reason === "unsupported") {
          toastManager.add({
            type: "warning",
            title: "Unsupported image type",
            description: "Use PNG, JPEG, GIF, APNG, or SVG.",
          });
          return;
        }
        toastManager.add({
          type: "warning",
          title: prepared.reason === "unreadable" ? "Could not read image" : "Image is too large",
          description:
            prepared.reason === "unreadable"
              ? "Try a different PNG, JPEG, GIF, or SVG."
              : "Even after resizing, this image could not fit the 2 MB icon limit.",
        });
        return;
      }

      const dataBase64 = await fileToBase64(prepared.file);
      await persistIcon(
        { mimeType: prepared.mimeType, dataBase64 },
        { recompressed: prepared.recompressed },
      );
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Failed to read image",
          description: error instanceof Error ? error.message : "An error occurred.",
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const onRemoveIcon = async () => {
    setBusy(true);
    try {
      await persistIcon(null);
    } finally {
      setBusy(false);
    }
  };

  const labelSuffix = input.environmentLabel ? ` in ${input.environmentLabel}` : "";

  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="font-medium text-foreground">Project icon</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span
          className="relative flex size-8 items-center justify-center rounded-md border border-border/70 bg-muted/40"
          aria-busy={busy || undefined}
        >
          {busy ? (
            <Spinner
              className="size-4 text-muted-foreground"
              aria-label="Processing project icon"
            />
          ) : (
            <ProjectFavicon
              environmentId={input.environmentId}
              cwd={input.workspaceRoot}
              className="size-4"
              fallbackIcon={ImageIcon}
              // Settings preview should show the live asset (including GIFs).
              animated
            />
          )}
        </span>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          className="hidden"
          disabled={busy}
          onChange={(event) => {
            const nextFile = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void onFileSelected(nextFile);
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          aria-label={`Change project icon${labelSuffix}`}
          onClick={() => fileInputRef.current?.click()}
        >
          {busy ? (
            <>
              <Spinner className="size-3.5" />
              Processing
            </>
          ) : (
            "Change"
          )}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-label={`Remove project icon${labelSuffix}`}
          onClick={() => void onRemoveIcon()}
        >
          <Trash2Icon />
          Remove
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Stored as <span className="font-mono">.t3/icon.*</span> with{" "}
        <span className="font-mono">t3.json</span> <span className="font-mono">iconPath</span>.
        Large images are resized automatically.
      </p>
    </div>
  );
}
