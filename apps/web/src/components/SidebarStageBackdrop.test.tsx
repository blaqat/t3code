import { describe, expect, it } from "vite-plus/test";
import { renderToStaticMarkup } from "react-dom/server";

import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarArtworkPresentation,
  resolveSidebarStageBackdropVariant,
  resolveSidebarStageFocusRingOffsetClass,
  StageBackdropArt,
  StageBackdropButtonArt,
} from "./SidebarStageBackdrop";

describe("SidebarStageBackdrop", () => {
  it("resolves custom theme artwork independently of the app stage", () => {
    expect(
      resolveSidebarArtworkPresentation({
        stageLabel: "Latest",
        identificationEnabled: false,
        themeArtwork: { version: "nightly", hue: "oklch(0.6 0.2 20)" },
        accent: "oklch(0.6 0.2 260)",
      }),
    ).toMatchObject({ variant: "nightly" });
    expect(
      resolveSidebarArtworkPresentation({
        stageLabel: "Dev",
        identificationEnabled: true,
        themeArtwork: { version: "off" },
        accent: "oklch(0.6 0.2 260)",
      }),
    ).toBeNull();
    expect(
      resolveSidebarArtworkPresentation({
        stageLabel: "Nightly",
        identificationEnabled: true,
        themeArtwork: true,
        accent: "oklch(0.6 0.2 260)",
      }),
    ).toEqual({ variant: "nightly", hueRotateDeg: 0 });
    expect(
      resolveSidebarArtworkPresentation({
        stageLabel: "Dev",
        identificationEnabled: true,
        themeArtwork: undefined,
        accent: "oklch(0.6 0.2 260)",
        previewArtwork: { version: "dev", hue: "oklch(0.6 0.2 20)" },
      })?.variant,
    ).toBe("dev");
  });

  it("resolves stage artwork only when enabled", () => {
    expect(resolveSidebarStageBackdropVariant("Dev")).toBe("dev");
    expect(resolveSidebarStageBackdropVariant("Nightly")).toBe("nightly");
    expect(resolveSidebarStageBackdropVariant("Litter")).toBe("litter");
    expect(resolveSidebarStageBackdropVariant("local")).toBe("litter");
    expect(resolveSidebarStageBackdropVariant("Dev", false)).toBeNull();
    expect(resolveSidebarStageBackdropVariant("Alpha")).toBeNull();
  });

  it("resolves supported environment pill labels", () => {
    expect(resolveEnvironmentIdentificationPillLabel("Dev")).toBe("Dev");
    expect(resolveEnvironmentIdentificationPillLabel("nightly")).toBe("Nightly");
    expect(resolveEnvironmentIdentificationPillLabel("Latest")).toBeNull();
    expect(resolveEnvironmentIdentificationPillLabel("Alpha")).toBeNull();
  });

  it("matches the focus-ring offset to each artwork palette", () => {
    expect(resolveSidebarStageFocusRingOffsetClass("nightly")).toBe(
      "focus-visible:ring-offset-(--stage-night-bottom)",
    );
    expect(resolveSidebarStageFocusRingOffsetClass("dev")).toBe(
      "focus-visible:ring-offset-(--stage-art-bottom)",
    );
    expect(resolveSidebarStageFocusRingOffsetClass("litter")).toBe(
      "focus-visible:ring-offset-(--stage-bp-bottom)",
    );
  });

  it.each(["nightly", "dev", "litter"] as const)(
    "uses unique SVG definition ids when %s artwork is rendered more than once",
    (variant) => {
      const markup = renderToStaticMarkup(
        <>
          <StageBackdropArt variant={variant} />
          <StageBackdropArt variant={variant} />
        </>,
      );
      const ids = Array.from(markup.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);

      expect(ids.length).toBeGreaterThan(0);
      expect(new Set(ids).size).toBe(ids.length);
    },
  );

  it("paints each artwork variant with theme-owned color tokens", () => {
    const nightlyMarkup = renderToStaticMarkup(<StageBackdropArt variant="nightly" />);
    const devMarkup = renderToStaticMarkup(<StageBackdropArt variant="dev" />);

    expect(nightlyMarkup).toContain("var(--stage-night-bottom)");
    expect(nightlyMarkup).toContain("var(--stage-night-line)");
    expect(devMarkup).toContain("var(--stage-art-bottom)");
    expect(devMarkup).toContain("var(--stage-art-line)");
    expect(nightlyMarkup).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(devMarkup).not.toMatch(/#[0-9a-f]{3,8}/i);
  });

  it("applies a hue-rotate filter when the theme shifts artwork color", () => {
    const markup = renderToStaticMarkup(<StageBackdropArt hueRotateDeg={42} variant="dev" />);
    expect(markup).toContain("hue-rotate(42deg)");
  });

  it.each([
    ["nightly", "96 0 8192 96"],
    ["dev", "64 0 8192 96"],
    ["litter", "64 0 8192 96"],
  ] as const)("uses the compact %s crop inside the send button", (variant, viewBox) => {
    const markup = renderToStaticMarkup(<StageBackdropButtonArt variant={variant} />);

    expect(markup).toContain(`viewBox="${viewBox}"`);
    const classHint =
      variant === "nightly"
        ? "stage-nightly"
        : variant === "litter"
          ? "stage-blueprint-litter"
          : "stage-blueprint";
    expect(markup).toContain(classHint);
  });
});
