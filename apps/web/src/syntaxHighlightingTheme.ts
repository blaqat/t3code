import { registerCustomTheme, resolveTheme, type ThemeRegistration } from "@pierre/diffs";
import { useSyncExternalStore } from "react";

import {
  getThemeDefinition,
  parseThemeHalves,
  subscribeToCustomThemes,
  THEME_HALVES_STORAGE_KEY,
  themeIdFromName,
  type ThemeAppearance,
  type ThemeSyntaxRegistration,
} from "./themePalette";
import { extractSyntaxTheme, humanizeThemeName, isShikiSyntaxThemeFile } from "./vscodeThemeImport";

export const SYNTAX_HIGHLIGHTING_STORAGE_KEY = "t3code:syntax-highlighting:v1";
export const IMPORTED_SYNTAX_THEMES_STORAGE_KEY = "t3code:syntax-themes:v1";

export const PIERRE_SYNTAX_THEME_NAMES = {
  light: "pierre-light",
  dark: "pierre-dark",
} as const;

export const BUNDLED_SHIKI_LIGHT_THEMES = [
  "ayu-light",
  "catppuccin-latte",
  "everforest-light",
  "github-light",
  "github-light-default",
  "github-light-high-contrast",
  "gruvbox-light-hard",
  "gruvbox-light-medium",
  "gruvbox-light-soft",
  "horizon-bright",
  "kanagawa-lotus",
  "light-plus",
  "material-theme-lighter",
  "min-light",
  "night-owl-light",
  "one-light",
  "rose-pine-dawn",
  "slack-ochin",
  "snazzy-light",
  "solarized-light",
  "vitesse-light",
] as const;

export const BUNDLED_SHIKI_DARK_THEMES = [
  "andromeeda",
  "aurora-x",
  "ayu-dark",
  "ayu-mirage",
  "catppuccin-frappe",
  "catppuccin-macchiato",
  "catppuccin-mocha",
  "dark-plus",
  "dracula",
  "dracula-soft",
  "everforest-dark",
  "github-dark",
  "github-dark-default",
  "github-dark-dimmed",
  "github-dark-high-contrast",
  "gruvbox-dark-hard",
  "gruvbox-dark-medium",
  "gruvbox-dark-soft",
  "horizon",
  "houston",
  "kanagawa-dragon",
  "kanagawa-wave",
  "laserwave",
  "material-theme",
  "material-theme-darker",
  "material-theme-ocean",
  "material-theme-palenight",
  "min-dark",
  "monokai",
  "night-owl",
  "nord",
  "one-dark-pro",
  "plastic",
  "poimandres",
  "red",
  "rose-pine",
  "rose-pine-moon",
  "slack-dark",
  "solarized-dark",
  "synthwave-84",
  "tokyo-night",
  "vesper",
  "vitesse-black",
  "vitesse-dark",
] as const;

export type BundledShikiThemeName =
  | (typeof BUNDLED_SHIKI_LIGHT_THEMES)[number]
  | (typeof BUNDLED_SHIKI_DARK_THEMES)[number];

const BUNDLED_SHIKI_LIGHT_THEME_SET: ReadonlySet<string> = new Set(BUNDLED_SHIKI_LIGHT_THEMES);
const BUNDLED_SHIKI_DARK_THEME_SET: ReadonlySet<string> = new Set(BUNDLED_SHIKI_DARK_THEMES);

export type SyntaxHighlightingChoice =
  | { readonly type: "match" }
  | { readonly type: "pierre" }
  | { readonly type: "bundled"; readonly name: BundledShikiThemeName }
  | { readonly type: "imported"; readonly id: string };

export type SyntaxHighlightingPreference = Readonly<{
  light: SyntaxHighlightingChoice;
  dark: SyntaxHighlightingChoice;
}>;

export type ImportedSyntaxTheme = Readonly<{
  id: string;
  label: string;
  appearance: ThemeAppearance;
  theme: ThemeSyntaxRegistration;
}>;

const MATCH_CHOICE: SyntaxHighlightingChoice = { type: "match" };
const DEFAULT_PREFERENCE: SyntaxHighlightingPreference = {
  light: MATCH_CHOICE,
  dark: MATCH_CHOICE,
};

const UI_THEME_STORAGE_KEY = "t3code:theme";
const syntaxListeners = new Set<() => void>();
let preferenceSnapshot: SyntaxHighlightingPreference | null = null;
let importedSnapshot: ReadonlyArray<ImportedSyntaxTheme> | null = null;

function notifySyntaxListeners(): void {
  preferenceSnapshot = null;
  importedSnapshot = null;
  for (const listener of syntaxListeners) listener();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function isBundledShikiThemeName(value: string): value is BundledShikiThemeName {
  return BUNDLED_SHIKI_LIGHT_THEME_SET.has(value) || BUNDLED_SHIKI_DARK_THEME_SET.has(value);
}

export function bundledShikiThemesForAppearance(
  appearance: ThemeAppearance,
): ReadonlyArray<BundledShikiThemeName> {
  return appearance === "light" ? BUNDLED_SHIKI_LIGHT_THEMES : BUNDLED_SHIKI_DARK_THEMES;
}

export function bundledShikiThemeLabel(name: string): string {
  return humanizeThemeName(name);
}

function parseChoice(value: unknown): SyntaxHighlightingChoice | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  if (value.type === "match" || value.type === "pierre") return { type: value.type };
  if (
    value.type === "bundled" &&
    typeof value.name === "string" &&
    isBundledShikiThemeName(value.name)
  ) {
    return { type: "bundled", name: value.name };
  }
  if (
    value.type === "imported" &&
    typeof value.id === "string" &&
    /^[a-z0-9-]{1,48}$/.test(value.id)
  ) {
    return { type: "imported", id: value.id };
  }
  return null;
}

export function parseSyntaxHighlightingPreference(
  raw: string | null,
): SyntaxHighlightingPreference {
  if (!raw) return DEFAULT_PREFERENCE;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return DEFAULT_PREFERENCE;
    return {
      light: parseChoice(value.light) ?? MATCH_CHOICE,
      dark: parseChoice(value.dark) ?? MATCH_CHOICE,
    };
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

function parseImportedSyntaxTheme(value: unknown): ImportedSyntaxTheme | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(value.id)) return null;
  if (typeof value.label !== "string" || value.label.trim().length === 0) return null;
  if (value.appearance !== "light" && value.appearance !== "dark") return null;
  const theme = extractSyntaxTheme(value.theme ?? value, value.appearance, value.label.trim());
  if (!theme) return null;
  return {
    id: value.id,
    label: value.label.trim().slice(0, 48),
    appearance: value.appearance,
    theme,
  };
}

export function getSyntaxHighlightingPreference(): SyntaxHighlightingPreference {
  if (preferenceSnapshot) return preferenceSnapshot;
  if (typeof window === "undefined") {
    preferenceSnapshot = DEFAULT_PREFERENCE;
    return preferenceSnapshot;
  }
  try {
    preferenceSnapshot = parseSyntaxHighlightingPreference(
      window.localStorage.getItem(SYNTAX_HIGHLIGHTING_STORAGE_KEY),
    );
  } catch {
    preferenceSnapshot = DEFAULT_PREFERENCE;
  }
  return preferenceSnapshot;
}

export function getImportedSyntaxThemes(): ReadonlyArray<ImportedSyntaxTheme> {
  if (importedSnapshot) return importedSnapshot;
  if (typeof window === "undefined") {
    importedSnapshot = [];
    return importedSnapshot;
  }
  try {
    const raw = window.localStorage.getItem(IMPORTED_SYNTAX_THEMES_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      importedSnapshot = [];
      return importedSnapshot;
    }
    const themes: ImportedSyntaxTheme[] = [];
    for (const value of parsed) {
      const theme = parseImportedSyntaxTheme(value);
      if (theme && !themes.some((existing) => existing.id === theme.id)) themes.push(theme);
    }
    importedSnapshot = themes;
  } catch {
    importedSnapshot = [];
  }
  return importedSnapshot;
}

export function subscribeToSyntaxHighlighting(listener: () => void): () => void {
  syntaxListeners.add(listener);
  const unsubscribeThemes = subscribeToCustomThemes(listener);
  if (typeof window === "undefined") {
    return () => {
      syntaxListeners.delete(listener);
      unsubscribeThemes();
    };
  }
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === SYNTAX_HIGHLIGHTING_STORAGE_KEY ||
      event.key === IMPORTED_SYNTAX_THEMES_STORAGE_KEY ||
      event.key === THEME_HALVES_STORAGE_KEY ||
      event.key === UI_THEME_STORAGE_KEY ||
      event.key === null
    ) {
      notifySyntaxListeners();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    syntaxListeners.delete(listener);
    unsubscribeThemes();
    window.removeEventListener("storage", handleStorage);
  };
}

export function setSyntaxHighlightingChoice(
  appearance: ThemeAppearance,
  choice: SyntaxHighlightingChoice,
): void {
  const current = getSyntaxHighlightingPreference();
  const next: SyntaxHighlightingPreference = { ...current, [appearance]: choice };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(SYNTAX_HIGHLIGHTING_STORAGE_KEY, JSON.stringify(next));
  }
  notifySyntaxListeners();
}

export function resetSyntaxHighlightingPreference(): void {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(SYNTAX_HIGHLIGHTING_STORAGE_KEY);
  }
  notifySyntaxListeners();
}

export function syntaxHighlightingChoiceEquals(
  left: SyntaxHighlightingChoice,
  right: SyntaxHighlightingChoice,
): boolean {
  if (left.type !== right.type) return false;
  if (left.type === "bundled" && right.type === "bundled") return left.name === right.name;
  if (left.type === "imported" && right.type === "imported") return left.id === right.id;
  return true;
}

export function isDefaultSyntaxHighlightingPreference(
  preference: SyntaxHighlightingPreference = getSyntaxHighlightingPreference(),
): boolean {
  return (
    syntaxHighlightingChoiceEquals(preference.light, MATCH_CHOICE) &&
    syntaxHighlightingChoiceEquals(preference.dark, MATCH_CHOICE)
  );
}

function writeImportedSyntaxThemes(themes: ReadonlyArray<ImportedSyntaxTheme>): void {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(IMPORTED_SYNTAX_THEMES_STORAGE_KEY, JSON.stringify(themes));
  }
  notifySyntaxListeners();
}

export function parseShikiSyntaxThemeFile(value: unknown): ImportedSyntaxTheme {
  if (!isShikiSyntaxThemeFile(value)) {
    throw new Error("That file is not a Shiki or VS Code token theme.");
  }
  if (!isRecord(value)) throw new Error("Theme files must contain a JSON object.");
  const labelCandidate =
    (typeof value.displayName === "string" && value.displayName.trim()) ||
    (typeof value.name === "string" && value.name.trim()) ||
    "Imported syntax theme";
  const label = humanizeThemeName(labelCandidate).slice(0, 48) || "Imported syntax theme";
  const type = typeof value.type === "string" ? value.type.toLowerCase() : "";
  const appearance: ThemeAppearance =
    type === "light" || type === "hc-light"
      ? "light"
      : type === "dark" || type === "hc-black"
        ? "dark"
        : "dark";
  const theme = extractSyntaxTheme(value, appearance, label);
  if (!theme) throw new Error("That token theme has no tokenColors or settings to highlight with.");
  let id = themeIdFromName(label);
  const occupied = new Set(getImportedSyntaxThemes().map((existing) => existing.id));
  if (occupied.has(id)) {
    for (let suffix = 2; suffix < 100; suffix += 1) {
      const candidate = `${id}-${suffix}`.slice(0, 48);
      if (!occupied.has(candidate)) {
        id = candidate;
        break;
      }
    }
  }
  return { id, label, appearance, theme };
}

export function installImportedSyntaxTheme(theme: ImportedSyntaxTheme): ImportedSyntaxTheme {
  const themes = getImportedSyntaxThemes();
  if (themes.some((existing) => existing.id === theme.id)) {
    throw new Error(`A highlighting theme named "${theme.label}" is already installed.`);
  }
  writeImportedSyntaxThemes([...themes, theme]);
  return theme;
}

export function removeImportedSyntaxTheme(themeId: string): void {
  const themes = getImportedSyntaxThemes();
  const next = themes.filter((theme) => theme.id !== themeId);
  if (next.length === themes.length) return;
  const preference = getSyntaxHighlightingPreference();
  const cleared: SyntaxHighlightingPreference = {
    light:
      preference.light.type === "imported" && preference.light.id === themeId
        ? MATCH_CHOICE
        : preference.light,
    dark:
      preference.dark.type === "imported" && preference.dark.id === themeId
        ? MATCH_CHOICE
        : preference.dark,
  };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(IMPORTED_SYNTAX_THEMES_STORAGE_KEY, JSON.stringify(next));
    if (
      !syntaxHighlightingChoiceEquals(cleared.light, preference.light) ||
      !syntaxHighlightingChoiceEquals(cleared.dark, preference.dark)
    ) {
      window.localStorage.setItem(SYNTAX_HIGHLIGHTING_STORAGE_KEY, JSON.stringify(cleared));
    }
  }
  notifySyntaxListeners();
}

function readUiThemePreference(): string {
  if (typeof window === "undefined") return "t3-chat";
  try {
    return window.localStorage.getItem(UI_THEME_STORAGE_KEY) ?? "t3-chat";
  } catch {
    return "t3-chat";
  }
}

function activeUiThemeId(appearance: ThemeAppearance): string {
  if (typeof window === "undefined") return "t3-chat";
  try {
    const halves = parseThemeHalves(window.localStorage.getItem(THEME_HALVES_STORAGE_KEY));
    if (halves?.[appearance]) return halves[appearance];
  } catch {
    // Fall through to the base preference.
  }
  return readUiThemePreference();
}

function syntaxRegistrationPierreName(
  id: string,
  appearance: ThemeAppearance,
  registration: ThemeSyntaxRegistration,
): string {
  const hash = hashString(JSON.stringify(registration));
  return `t3-syntax-${id}-${appearance}-${hash}`;
}

function asPierreThemeRegistration(
  name: string,
  registration: ThemeSyntaxRegistration,
): ThemeRegistration {
  return {
    name,
    type: registration.type,
    ...(registration.colors ? { colors: { ...registration.colors } } : {}),
    ...(registration.tokenColors ? { tokenColors: registration.tokenColors } : {}),
    ...(registration.settings ? { settings: registration.settings } : {}),
    ...(registration.semanticHighlighting !== undefined
      ? { semanticHighlighting: registration.semanticHighlighting }
      : {}),
    ...(registration.semanticTokenColors
      ? { semanticTokenColors: registration.semanticTokenColors }
      : {}),
  } as ThemeRegistration;
}

function ensureRegisteredCustomSyntaxTheme(
  name: string,
  registration: ThemeSyntaxRegistration,
): string {
  registerCustomTheme(name, async () => asPierreThemeRegistration(name, registration));
  return name;
}

function pierreNameForAppearance(appearance: ThemeAppearance): string {
  return appearance === "dark" ? PIERRE_SYNTAX_THEME_NAMES.dark : PIERRE_SYNTAX_THEME_NAMES.light;
}

function matchedUiSyntaxRegistration(
  appearance: ThemeAppearance,
): ThemeSyntaxRegistration | undefined {
  return getThemeDefinition(activeUiThemeId(appearance))?.syntax?.[appearance];
}

function resolveMatchedUiSyntaxTheme(appearance: ThemeAppearance): string {
  const definition = getThemeDefinition(activeUiThemeId(appearance));
  const registration = definition?.syntax?.[appearance];
  if (!definition || !registration) return pierreNameForAppearance(appearance);
  return ensureRegisteredCustomSyntaxTheme(
    syntaxRegistrationPierreName(definition.id, appearance, registration),
    registration,
  );
}

export function activeUiThemeHasSyntax(appearance: ThemeAppearance): boolean {
  return matchedUiSyntaxRegistration(appearance) !== undefined;
}

function currentSyntaxRegistration(
  appearance: ThemeAppearance,
): ThemeSyntaxRegistration | undefined {
  const choice = getSyntaxHighlightingPreference()[appearance];
  if (choice.type === "imported") {
    return getImportedSyntaxThemes().find((theme) => theme.id === choice.id)?.theme;
  }
  if (choice.type === "match") return matchedUiSyntaxRegistration(appearance);
  return undefined;
}

function syntaxSurfaceFromRegistration(registration: ThemeSyntaxRegistration | undefined): {
  background?: string;
  foreground?: string;
} {
  const colors = registration?.colors;
  if (!colors) return {};
  return {
    ...(typeof colors["editor.background"] === "string"
      ? { background: colors["editor.background"] }
      : {}),
    ...(typeof colors["editor.foreground"] === "string"
      ? { foreground: colors["editor.foreground"] }
      : typeof colors.foreground === "string"
        ? { foreground: colors.foreground }
        : {}),
  };
}

let syntaxCodeSurfaceGeneration = 0;

/** Drive `--code-background` / `--code-foreground` from the active Shiki theme. */
export function applySyntaxCodeSurface(appearance: ThemeAppearance): void {
  if (typeof document === "undefined") return;
  const generation = (syntaxCodeSurfaceGeneration += 1);
  const root = document.documentElement;
  if (!root?.style?.setProperty || typeof root.style.removeProperty !== "function") return;
  const name = resolveSyntaxHighlighterTheme(appearance);
  if (name === pierreNameForAppearance(appearance)) {
    root.style.removeProperty("--code-background");
    root.style.removeProperty("--code-foreground");
    return;
  }

  const immediate = syntaxSurfaceFromRegistration(currentSyntaxRegistration(appearance));
  if (immediate.background) root.style.setProperty("--code-background", immediate.background);
  if (immediate.foreground) root.style.setProperty("--code-foreground", immediate.foreground);

  void resolveTheme(name)
    .then((theme) => {
      if (generation !== syntaxCodeSurfaceGeneration) return;
      if (resolveSyntaxHighlighterTheme(appearance) !== name) return;
      const background =
        (typeof theme.colors?.["editor.background"] === "string" &&
          theme.colors["editor.background"]) ||
        (typeof theme.bg === "string" ? theme.bg : undefined);
      const foreground =
        (typeof theme.colors?.["editor.foreground"] === "string" &&
          theme.colors["editor.foreground"]) ||
        (typeof theme.fg === "string" ? theme.fg : undefined);
      if (background) root.style.setProperty("--code-background", background);
      if (foreground) root.style.setProperty("--code-foreground", foreground);
    })
    .catch(() => {
      // Keep the immediate surface, or the UI theme tokens if none were set.
    });
}

export function resolveSyntaxHighlighterTheme(appearance: ThemeAppearance): string {
  const choice = getSyntaxHighlightingPreference()[appearance];
  if (choice.type === "pierre") return pierreNameForAppearance(appearance);
  if (choice.type === "bundled") return choice.name;
  if (choice.type === "imported") {
    const imported = getImportedSyntaxThemes().find((theme) => theme.id === choice.id);
    if (!imported) return pierreNameForAppearance(appearance);
    return ensureRegisteredCustomSyntaxTheme(
      syntaxRegistrationPierreName(imported.id, imported.appearance, imported.theme),
      imported.theme,
    );
  }
  return resolveMatchedUiSyntaxTheme(appearance);
}

export function syntaxHighlightingChoiceLabel(
  choice: SyntaxHighlightingChoice,
  appearance: ThemeAppearance,
): string {
  if (choice.type === "match") {
    return activeUiThemeHasSyntax(appearance) ? "Match theme" : "Match theme (Pierre)";
  }
  if (choice.type === "pierre") return "Pierre";
  if (choice.type === "bundled") return bundledShikiThemeLabel(choice.name);
  const imported = getImportedSyntaxThemes().find((theme) => theme.id === choice.id);
  if (!imported) return "Imported theme";
  return imported.appearance === appearance
    ? imported.label
    : `${imported.label} (${imported.appearance})`;
}

export function useDiffThemeName(appearance: ThemeAppearance): string {
  return useSyncExternalStore(
    subscribeToSyntaxHighlighting,
    () => resolveSyntaxHighlighterTheme(appearance),
    () => pierreNameForAppearance(appearance),
  );
}

export function useSyntaxHighlightingPreference(): SyntaxHighlightingPreference {
  return useSyncExternalStore(
    subscribeToSyntaxHighlighting,
    getSyntaxHighlightingPreference,
    () => DEFAULT_PREFERENCE,
  );
}

export function useImportedSyntaxThemes(): ReadonlyArray<ImportedSyntaxTheme> {
  return useSyncExternalStore(subscribeToSyntaxHighlighting, getImportedSyntaxThemes, () => []);
}
