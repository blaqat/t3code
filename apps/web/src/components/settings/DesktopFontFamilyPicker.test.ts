import { describe, expect, it } from "vite-plus/test";

import { buildDesktopFontOptions } from "./DesktopFontFamilyPicker";

describe("buildDesktopFontOptions", () => {
  it("prepends the default option and sorts monospace first when preferred", () => {
    expect(
      buildDesktopFontOptions({
        fonts: [
          { family: "Arial", monospace: false },
          { family: "Menlo", monospace: true },
          { family: "Inter", monospace: false },
        ],
        selectedFamily: "",
        preferMonospace: true,
        defaultLabel: "Default (SF Mono stack)",
      }),
    ).toEqual([
      { value: "__t3-default-font__", label: "Default (SF Mono stack)", monospace: true },
      { value: "Menlo", label: "Menlo", monospace: true },
      { value: "Arial", label: "Arial", monospace: false },
      { value: "Inter", label: "Inter", monospace: false },
    ]);
  });

  it("preserves a selected unavailable font after the default option", () => {
    expect(
      buildDesktopFontOptions({
        fonts: [{ family: "Inter", monospace: false }],
        selectedFamily: "Missing Font",
        preferMonospace: false,
        defaultLabel: "Default",
      }),
    ).toEqual([
      { value: "__t3-default-font__", label: "Default", monospace: false },
      {
        value: "Missing Font",
        label: "Missing Font (unavailable)",
        monospace: false,
        unavailable: true,
      },
      { value: "Inter", label: "Inter", monospace: false },
    ]);
  });
});
