import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_TERMINAL_FONT_STACK,
  DEFAULT_UI_FONT_STACK,
  quoteCssFontFamily,
  resolveTerminalFontFamily,
  resolveUiFontFamily,
} from "./fontFamily";

describe("quoteCssFontFamily", () => {
  it("quotes families with spaces", () => {
    expect(quoteCssFontFamily("JetBrains Mono")).toBe('"JetBrains Mono"');
  });

  it("escapes embedded quotes and backslashes", () => {
    expect(quoteCssFontFamily('Foo "Bar"')).toBe('"Foo \\"Bar\\""');
    expect(quoteCssFontFamily("Foo\\Bar")).toBe('"Foo\\\\Bar"');
  });

  it("rejects empty and control-character names", () => {
    expect(quoteCssFontFamily("")).toBeNull();
    expect(quoteCssFontFamily("   ")).toBeNull();
    expect(quoteCssFontFamily("Bad\nName")).toBeNull();
  });
});

describe("resolveUiFontFamily / resolveTerminalFontFamily", () => {
  it("falls back to the built-in stacks when preference is empty", () => {
    expect(resolveUiFontFamily("")).toBe(DEFAULT_UI_FONT_STACK);
    expect(resolveUiFontFamily(null)).toBe(DEFAULT_UI_FONT_STACK);
    expect(resolveTerminalFontFamily(undefined)).toBe(DEFAULT_TERMINAL_FONT_STACK);
  });

  it("prepends a preferred family to the fallback stack", () => {
    expect(resolveUiFontFamily("Inter")).toBe(`"Inter", ${DEFAULT_UI_FONT_STACK}`);
    expect(resolveTerminalFontFamily("Menlo")).toBe(`"Menlo", ${DEFAULT_TERMINAL_FONT_STACK}`);
  });
});
