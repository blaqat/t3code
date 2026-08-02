import { getSharedHighlighter, registerCustomTheme } from "@pierre/diffs";
import {
  DEFAULT_SYNTAX_HIGHLIGHT_THEME_DARK,
  DEFAULT_SYNTAX_HIGHLIGHT_THEME_LIGHT,
  type SyntaxHighlightThemeRef,
} from "@t3tools/contracts/settings";

import { getClientSettings } from "../hooks/useSettings";

export const SYNTAX_THEME_CUSTOM_SELECT_VALUE = "__custom__";

export type SyntaxThemePreferences = {
  readonly light: SyntaxHighlightThemeRef;
  readonly dark: SyntaxHighlightThemeRef;
};

const registeredCustomThemeKeys = new Set<string>();
const customThemeRegistrationPromises = new Map<string, Promise<void>>();

const FNV_OFFSET_BASIS_32 = 0x811c9dc5;
const FNV_PRIME_32 = 0x01000193;

function hashThemeUrl(url: string): string {
  let hash = FNV_OFFSET_BASIS_32 >>> 0;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME_32) >>> 0;
  }
  return hash.toString(36);
}

export function isSyntaxThemeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function customSyntaxThemeKey(url: string): string {
  return `custom-${hashThemeUrl(url.trim())}`;
}

export function resolveSyntaxThemeName(
  mode: "light" | "dark",
  prefs?: SyntaxThemePreferences,
): string {
  const resolvedPrefs = prefs ?? readSyntaxThemePreferences();
  const configured = mode === "dark" ? resolvedPrefs.dark : resolvedPrefs.light;
  if (isSyntaxThemeUrl(configured)) {
    return customSyntaxThemeKey(configured);
  }
  return configured;
}

export function readSyntaxThemePreferences(): SyntaxThemePreferences {
  const settings = getClientSettings();
  return {
    light: settings.syntaxHighlightThemeLight,
    dark: settings.syntaxHighlightThemeDark,
  };
}

export async function ensureSyntaxThemeRegistered(themeRef: string): Promise<string> {
  if (!isSyntaxThemeUrl(themeRef)) {
    return themeRef;
  }

  const themeKey = customSyntaxThemeKey(themeRef);
  if (registeredCustomThemeKeys.has(themeKey)) {
    return themeKey;
  }

  const existing = customThemeRegistrationPromises.get(themeKey);
  if (existing) {
    await existing;
    return themeKey;
  }

  const registration = (async () => {
    const response = await fetch(themeRef);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch syntax theme (${response.status} ${response.statusText}): ${themeRef}`,
      );
    }

    const theme = (await response.json()) as Record<string, unknown>;
    if (theme == null || typeof theme !== "object" || Array.isArray(theme)) {
      throw new Error(`Syntax theme URL did not return a theme object: ${themeRef}`);
    }

    // Pierre validates that the registered name matches theme.name.
    const namedTheme = { ...theme, name: themeKey };
    registerCustomTheme(themeKey, async () => namedTheme);
    registeredCustomThemeKeys.add(themeKey);
  })();

  customThemeRegistrationPromises.set(themeKey, registration);
  try {
    await registration;
  } catch (error) {
    customThemeRegistrationPromises.delete(themeKey);
    registeredCustomThemeKeys.delete(themeKey);
    throw error;
  }

  return themeKey;
}

export async function ensureSyntaxThemesReady(
  prefs: SyntaxThemePreferences = readSyntaxThemePreferences(),
): Promise<{ light: string; dark: string }> {
  const [light, dark] = await Promise.all([
    ensureSyntaxThemeRegistered(prefs.light).catch((error) => {
      console.warn("[syntax-theme] Falling back to default light theme:", error);
      return DEFAULT_SYNTAX_HIGHLIGHT_THEME_LIGHT;
    }),
    ensureSyntaxThemeRegistered(prefs.dark).catch((error) => {
      console.warn("[syntax-theme] Falling back to default dark theme:", error);
      return DEFAULT_SYNTAX_HIGHLIGHT_THEME_DARK;
    }),
  ]);

  await getSharedHighlighter({
    themes: [light, dark],
    langs: ["text"],
    preferredHighlighter: "shiki-js",
  });

  return { light, dark };
}

export const SYNTAX_HIGHLIGHT_THEME_PRESETS = {
  light: [
    { value: "pierre-light", label: "Pierre" },
    { value: "pierre-light-soft", label: "Pierre Soft" },
    { value: "pierre-light-vibrant", label: "Pierre Vibrant" },
    { value: "pierre-light-protanopia-deuteranopia", label: "Pierre Protanopia" },
    { value: "pierre-light-tritanopia", label: "Pierre Tritanopia" },
    { value: "github-light", label: "GitHub Light" },
    { value: "github-light-default", label: "GitHub Light Default" },
    { value: "github-light-high-contrast", label: "GitHub Light High Contrast" },
    { value: "catppuccin-latte", label: "Catppuccin Latte" },
    { value: "one-light", label: "One Light" },
    { value: "vitesse-light", label: "Vitesse Light" },
    { value: "solarized-light", label: "Solarized Light" },
    { value: "min-light", label: "Min Light" },
    { value: "rose-pine-dawn", label: "Rosé Pine Dawn" },
    { value: "material-theme-lighter", label: "Material Lighter" },
    { value: "light-plus", label: "Light+" },
  ],
  dark: [
    { value: "pierre-dark", label: "Pierre" },
    { value: "pierre-dark-soft", label: "Pierre Soft" },
    { value: "pierre-dark-vibrant", label: "Pierre Vibrant" },
    { value: "pierre-dark-protanopia-deuteranopia", label: "Pierre Protanopia" },
    { value: "pierre-dark-tritanopia", label: "Pierre Tritanopia" },
    { value: "github-dark", label: "GitHub Dark" },
    { value: "github-dark-default", label: "GitHub Dark Default" },
    { value: "github-dark-dimmed", label: "GitHub Dark Dimmed" },
    { value: "github-dark-high-contrast", label: "GitHub Dark High Contrast" },
    { value: "one-dark-pro", label: "One Dark Pro" },
    { value: "dracula", label: "Dracula" },
    { value: "nord", label: "Nord" },
    { value: "tokyo-night", label: "Tokyo Night" },
    { value: "catppuccin-mocha", label: "Catppuccin Mocha" },
    { value: "vitesse-dark", label: "Vitesse Dark" },
    { value: "solarized-dark", label: "Solarized Dark" },
    { value: "min-dark", label: "Min Dark" },
    { value: "rose-pine", label: "Rosé Pine" },
    { value: "material-theme-darker", label: "Material Darker" },
    { value: "monokai", label: "Monokai" },
    { value: "dark-plus", label: "Dark+" },
  ],
} as const;
