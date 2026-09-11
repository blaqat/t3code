import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { registerCustomTheme, resolveTheme } = vi.hoisted(() => ({
  registerCustomTheme: vi.fn(),
  resolveTheme: vi.fn(async () => ({
    bg: "#111111",
    fg: "#eeeeee",
    colors: { "editor.background": "#111111", "editor.foreground": "#eeeeee" },
  })),
}));

vi.mock("@pierre/diffs", () => ({
  registerCustomTheme,
  resolveTheme,
}));

import { parseThemeFile, THEME_FILE_VERSION, invalidateCustomThemes } from "./themePalette";
import {
  activeUiThemeHasSyntax,
  applySyntaxCodeSurface,
  getSyntaxHighlightingPreference,
  installImportedSyntaxTheme,
  parseShikiSyntaxThemeFile,
  PIERRE_SYNTAX_THEME_NAMES,
  resetSyntaxHighlightingPreference,
  resolveSyntaxHighlighterTheme,
  setSyntaxHighlightingChoice,
  SYNTAX_HIGHLIGHTING_STORAGE_KEY,
} from "./syntaxHighlightingTheme";

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

afterEach(() => {
  resetSyntaxHighlightingPreference();
  invalidateCustomThemes();
  vi.unstubAllGlobals();
  registerCustomTheme.mockReset();
  resolveTheme.mockClear();
});

beforeEach(() => {
  vi.stubGlobal("window", {
    localStorage: memoryStorage(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

describe("syntax highlighting themes", () => {
  it("defaults to Pierre when the UI theme has no token colors", () => {
    vi.stubGlobal("window", {
      localStorage: memoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    expect(resolveSyntaxHighlighterTheme("dark")).toBe(PIERRE_SYNTAX_THEME_NAMES.dark);
    expect(resolveSyntaxHighlighterTheme("light")).toBe(PIERRE_SYNTAX_THEME_NAMES.light);
    expect(registerCustomTheme).not.toHaveBeenCalled();
  });

  it("uses a bundled Shiki theme when selected", () => {
    vi.stubGlobal("window", {
      localStorage: memoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    setSyntaxHighlightingChoice("dark", { type: "bundled", name: "nord" });
    expect(getSyntaxHighlightingPreference().dark).toEqual({ type: "bundled", name: "nord" });
    expect(resolveSyntaxHighlighterTheme("dark")).toBe("nord");
    expect(resolveSyntaxHighlighterTheme("light")).toBe(PIERRE_SYNTAX_THEME_NAMES.light);
  });

  it("registers imported VS Code token colors for match mode", () => {
    const theme = parseThemeFile({
      version: THEME_FILE_VERSION,
      id: "night-tokens",
      name: "Night Tokens",
      appearance: "dark",
      colors: { canvas: "#111111" },
      syntax: {
        dark: {
          name: "Night Tokens",
          type: "dark",
          colors: { "editor.background": "#111111" },
          tokenColors: [{ scope: "comment", settings: { foreground: "#6a9955" } }],
        },
      },
    });
    vi.stubGlobal("window", {
      localStorage: memoryStorage({
        "t3code:theme": "night-tokens",
        "t3code:themes:v1": JSON.stringify([theme]),
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    invalidateCustomThemes();

    const name = resolveSyntaxHighlighterTheme("dark");
    expect(name).toMatch(/^t3-syntax-night-tokens-dark-/);
    expect(activeUiThemeHasSyntax("dark")).toBe(true);
    expect(registerCustomTheme).toHaveBeenCalledWith(name, expect.any(Function));
  });

  it("parses a Shiki token theme without an editor background", () => {
    vi.stubGlobal("window", {
      localStorage: memoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const imported = parseShikiSyntaxThemeFile({
      name: "plain-tokens",
      type: "dark",
      tokenColors: [{ scope: "keyword", settings: { foreground: "#569cd6" } }],
    });
    expect(imported.label).toBe("Plain Tokens");
    expect(imported.appearance).toBe("dark");
    expect(imported.theme.tokenColors).toHaveLength(1);
  });

  it("parses a TextMate settings theme", () => {
    vi.stubGlobal("window", {
      localStorage: memoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const imported = parseShikiSyntaxThemeFile({
      name: "legacy-textmate",
      type: "light",
      settings: [
        { settings: { background: "#fafafa", foreground: "#383a42" } },
        { scope: "comment", settings: { foreground: "#a0a1a7" } },
      ],
    });
    expect(imported.appearance).toBe("light");
    expect(imported.theme.settings).toHaveLength(2);
  });

  it("installs a syntax-only theme and selects it", () => {
    vi.stubGlobal("window", {
      localStorage: memoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const imported = parseShikiSyntaxThemeFile({
      name: "dracula-tokens",
      type: "dark",
      tokenColors: [{ scope: "string", settings: { foreground: "#f1fa8c" } }],
    });
    installImportedSyntaxTheme(imported);
    setSyntaxHighlightingChoice("dark", { type: "imported", id: imported.id });
    const name = resolveSyntaxHighlighterTheme("dark");
    expect(name).toMatch(/^t3-syntax-dracula-tokens-dark-/);
    expect(window.localStorage.getItem(SYNTAX_HIGHLIGHTING_STORAGE_KEY)).toContain("imported");
  });

  it("paints code surfaces from the syntax theme background", async () => {
    const properties = new Map<string, string>();
    vi.stubGlobal("document", {
      documentElement: {
        style: {
          setProperty: (name: string, value: string) => {
            properties.set(name, value);
          },
          removeProperty: (name: string) => {
            properties.delete(name);
          },
        },
      },
    });
    const imported = parseShikiSyntaxThemeFile({
      name: "night-owl-tokens",
      type: "dark",
      colors: { "editor.background": "#011627", "editor.foreground": "#d6deeb" },
      tokenColors: [{ scope: "string", settings: { foreground: "#addb67" } }],
    });
    installImportedSyntaxTheme(imported);
    setSyntaxHighlightingChoice("dark", { type: "imported", id: imported.id });
    applySyntaxCodeSurface("dark");
    expect(properties.get("--code-background")).toBe("#011627");
    expect(properties.get("--code-foreground")).toBe("#d6deeb");
    await Promise.resolve();
    expect(resolveTheme).toHaveBeenCalled();
  });
});
