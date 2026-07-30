import { describe, expect, it } from "vite-plus/test";

import { normalizeInstalledFonts } from "./installedFonts.ts";

describe("normalizeInstalledFonts", () => {
  it("deduplicates families case-insensitively and sorts by name", () => {
    expect(
      normalizeInstalledFonts([
        { familyName: "Menlo", monospace: true },
        { familyName: "Arial", monospace: false },
        { familyName: "menlo", monospace: false },
        { familyName: "JetBrains Mono", monospace: true },
      ]),
    ).toEqual([
      { family: "Arial", monospace: false },
      { family: "JetBrains Mono", monospace: true },
      { family: "Menlo", monospace: true },
    ]);
  });

  it("promotes a family to monospace when any face is monospace", () => {
    expect(
      normalizeInstalledFonts([
        { familyName: "SF Mono", monospace: false },
        { familyName: "SF Mono", monospace: true },
      ]),
    ).toEqual([{ family: "SF Mono", monospace: true }]);
  });

  it("strips surrounding quotes and drops empty names", () => {
    expect(
      normalizeInstalledFonts([
        { familyName: '"Adobe Arabic"', monospace: false },
        { familyName: "   ", monospace: false },
        { name: "'Courier New'", monospace: true },
      ]),
    ).toEqual([
      { family: "Adobe Arabic", monospace: false },
      { family: "Courier New", monospace: true },
    ]);
  });

  it("falls back to name when familyName is missing", () => {
    expect(normalizeInstalledFonts([{ name: "Helvetica", monospace: false }])).toEqual([
      { family: "Helvetica", monospace: false },
    ]);
  });
});
