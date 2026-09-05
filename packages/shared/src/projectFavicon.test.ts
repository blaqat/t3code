import { describe, expect, it } from "vite-plus/test";

import {
  extensionForProjectIconMimeType,
  getProjectFaviconCacheKey,
  isLikelyAnimatedProjectIconUrl,
  isManagedProjectIconPath,
  isProjectFaviconFallbackUrl,
  managedProjectIconRelativePath,
  PROJECT_FAVICON_FALLBACK_MARKER,
} from "./projectFavicon.ts";

describe("project favicon", () => {
  it("uses the project and versioned filename as the cache identity", () => {
    const firstUrl = "https://environment.example/api/assets/first-signed-token/v1-20-favicon.svg";
    const refreshedUrl =
      "https://environment.example/api/assets/refreshed-signed-token/v1-20-favicon.svg";

    expect(getProjectFaviconCacheKey("environment-1", "/workspace", firstUrl)).toBe(
      getProjectFaviconCacheKey("environment-1", "/workspace", refreshedUrl),
    );
    expect(getProjectFaviconCacheKey("environment-1", "/workspace", firstUrl)).not.toBe(
      getProjectFaviconCacheKey(
        "environment-1",
        "/workspace",
        "https://environment.example/api/assets/refreshed-signed-token/v2-20-favicon.svg",
      ),
    );
    expect(getProjectFaviconCacheKey("environment-1", "/workspace", firstUrl)).not.toBe(
      getProjectFaviconCacheKey("environment-2", "/workspace", firstUrl),
    );
  });

  it("identifies fallback asset URLs by their dedicated filename", () => {
    expect(
      isProjectFaviconFallbackUrl(
        `https://environment.example/api/assets/signed-token/${PROJECT_FAVICON_FALLBACK_MARKER}`,
      ),
    ).toBe(true);
    expect(
      isProjectFaviconFallbackUrl(`/api/assets/signed-token/${PROJECT_FAVICON_FALLBACK_MARKER}`),
    ).toBe(true);
  });

  it("does not mistake real favicons or query parameters for fallbacks", () => {
    expect(
      isProjectFaviconFallbackUrl("https://environment.example/api/assets/token/favicon.svg"),
    ).toBe(false);
    expect(
      isProjectFaviconFallbackUrl(
        `https://environment.example/api/assets/token/favicon.svg?name=${PROJECT_FAVICON_FALLBACK_MARKER}`,
      ),
    ).toBe(false);
    expect(isProjectFaviconFallbackUrl(null)).toBe(false);
  });

  it("maps accepted mime types onto managed icon paths", () => {
    expect(extensionForProjectIconMimeType("image/png")).toBe(".png");
    expect(extensionForProjectIconMimeType("image/apng")).toBe(".png");
    expect(extensionForProjectIconMimeType("image/jpeg")).toBe(".jpg");
    expect(extensionForProjectIconMimeType("image/gif")).toBe(".gif");
    expect(extensionForProjectIconMimeType("image/svg+xml")).toBe(".svg");
    expect(extensionForProjectIconMimeType("image/webp")).toBe(".webp");
    expect(managedProjectIconRelativePath(".png")).toBe(".t3/icon.png");
    expect(isManagedProjectIconPath(".t3/icon.svg")).toBe(true);
    expect(isManagedProjectIconPath(".t3/icon.webp")).toBe(true);
    expect(isManagedProjectIconPath("favicon.svg")).toBe(false);
  });

  it("detects favicon URLs that may animate", () => {
    expect(
      isLikelyAnimatedProjectIconUrl("https://environment.example/api/assets/token/v1-icon.gif"),
    ).toBe(true);
    expect(
      isLikelyAnimatedProjectIconUrl("https://environment.example/api/assets/token/v1-icon.webp"),
    ).toBe(true);
    expect(
      isLikelyAnimatedProjectIconUrl("https://environment.example/api/assets/token/v1-icon.png"),
    ).toBe(false);
    expect(
      isLikelyAnimatedProjectIconUrl("https://environment.example/api/assets/token/v1-icon.svg"),
    ).toBe(false);
  });
});
