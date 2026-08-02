import type { EnvironmentId } from "@t3tools/contracts";
import {
  getProjectFaviconCacheKey,
  isLikelyAnimatedProjectIconUrl,
  isProjectFaviconFallbackUrl,
} from "@t3tools/shared/projectFavicon";
import { FolderIcon } from "lucide-react";
import type { ComponentType } from "react";
import { useEffect, useState } from "react";
import { useAssetUrl } from "../assets/assetUrls";
import { cn } from "~/lib/utils";

const loadedProjectFaviconSrcs = new Map<string, string>();
const frozenFrameUrls = new Map<string, string>();
const frozenFrameInflight = new Map<string, Promise<string | null>>();

async function freezeAnimatedIconFrame(src: string): Promise<string | null> {
  const cached = frozenFrameUrls.get(src);
  if (cached) return cached;

  const inflight = frozenFrameInflight.get(src);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, image.naturalWidth);
      canvas.height = Math.max(1, image.naturalHeight);
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(image, 0, 0);
      const frozenUrl = canvas.toDataURL("image/png");
      frozenFrameUrls.set(src, frozenUrl);
      return frozenUrl;
    } catch {
      return null;
    } finally {
      frozenFrameInflight.delete(src);
    }
  })();

  frozenFrameInflight.set(src, task);
  return task;
}

export function ProjectFavicon(input: {
  environmentId: EnvironmentId;
  cwd: string;
  className?: string | undefined;
  fallbackIcon?: ComponentType<{ className?: string }>;
  /**
   * When false (default), animated icons (GIF/WebP/APNG) are frozen to their
   * first frame so settled/snoozed rows do not keep decoding. Pass true for
   * the active/selected or working thread.
   */
  animated?: boolean;
}) {
  const src = useAssetUrl(input.environmentId, {
    _tag: "project-favicon",
    cwd: input.cwd,
  });
  const FallbackIcon = input.fallbackIcon ?? FolderIcon;
  const animated = input.animated === true;

  if (!src || isProjectFaviconFallbackUrl(src)) {
    return <ProjectFaviconFallback className={input.className} icon={FallbackIcon} />;
  }

  const cacheKey = getProjectFaviconCacheKey(input.environmentId, input.cwd, src);

  return (
    <ProjectFaviconImage
      key={cacheKey}
      cacheKey={cacheKey}
      src={src}
      animated={animated}
      className={input.className}
      fallbackIcon={FallbackIcon}
    />
  );
}

function ProjectFaviconFallback({
  className,
  icon: Icon,
}: {
  readonly className?: string | undefined;
  readonly icon: ComponentType<{ className?: string }>;
}) {
  return <Icon className={cn("size-3.5 shrink-0 text-muted-foreground/50", className)} />;
}

function ProjectFaviconImage({
  cacheKey,
  src,
  animated,
  className,
  fallbackIcon: FallbackIcon,
}: {
  readonly cacheKey: string;
  readonly src: string;
  readonly animated: boolean;
  readonly className?: string | undefined;
  readonly fallbackIcon: ComponentType<{ className?: string }>;
}) {
  const shouldFreeze = !animated && isLikelyAnimatedProjectIconUrl(src);
  const [frozenSrc, setFrozenSrc] = useState<string | null>(() =>
    shouldFreeze ? (frozenFrameUrls.get(src) ?? null) : null,
  );
  const [displayedSrc, setDisplayedSrc] = useState<string | null>(() => {
    if (shouldFreeze) {
      return frozenFrameUrls.get(src) ?? null;
    }
    return loadedProjectFaviconSrcs.get(cacheKey) ?? null;
  });

  useEffect(() => {
    if (!shouldFreeze) {
      setFrozenSrc(null);
      return;
    }
    let cancelled = false;
    const cached = frozenFrameUrls.get(src);
    if (cached) {
      setFrozenSrc(cached);
      setDisplayedSrc(cached);
      return;
    }
    void freezeAnimatedIconFrame(src).then((url) => {
      if (cancelled || !url) return;
      setFrozenSrc(url);
      setDisplayedSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [shouldFreeze, src]);

  const effectiveSrc = shouldFreeze ? frozenSrc : src;
  const isLoading = effectiveSrc !== null && displayedSrc !== effectiveSrc;

  const handleLoadError = (failedSrc: string) => {
    if (loadedProjectFaviconSrcs.get(cacheKey) === failedSrc) {
      loadedProjectFaviconSrcs.delete(cacheKey);
    }
    setDisplayedSrc((currentSrc) => (currentSrc === failedSrc ? null : currentSrc));
  };

  // While freezing an animated icon, keep the live GIF off-DOM so it cannot
  // start decoding frames for a settled/snoozed row.
  if (shouldFreeze && effectiveSrc === null) {
    return <ProjectFaviconFallback className={className} icon={FallbackIcon} />;
  }

  return (
    <>
      {displayedSrc === null ? (
        <ProjectFaviconFallback className={className} icon={FallbackIcon} />
      ) : null}
      {displayedSrc ? (
        <img
          src={displayedSrc}
          alt=""
          className={cn("size-3.5 shrink-0 rounded-sm object-contain", className)}
          onError={() => handleLoadError(displayedSrc)}
        />
      ) : null}
      {isLoading && effectiveSrc ? (
        <img
          src={effectiveSrc}
          alt=""
          className="hidden"
          onLoad={() => {
            if (!shouldFreeze) {
              loadedProjectFaviconSrcs.set(cacheKey, effectiveSrc);
            }
            setDisplayedSrc(effectiveSrc);
          }}
          onError={() => handleLoadError(effectiveSrc)}
        />
      ) : null}
    </>
  );
}
