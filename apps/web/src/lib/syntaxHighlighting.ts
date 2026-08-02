import {
  getSharedHighlighter,
  type DiffsHighlighter,
  type SupportedLanguages,
} from "@pierre/diffs";

import { resolveSyntaxThemeName, readSyntaxThemePreferences } from "./syntaxTheme";

const highlighterPromiseCache = new Map<string, Promise<DiffsHighlighter>>();

export function getSyntaxHighlighterPromise(language: string): Promise<DiffsHighlighter> {
  const prefs = readSyntaxThemePreferences();
  const lightTheme = resolveSyntaxThemeName("light", prefs);
  const darkTheme = resolveSyntaxThemeName("dark", prefs);
  const cacheKey = `${language}:${lightTheme}:${darkTheme}`;
  const cached = highlighterPromiseCache.get(cacheKey);
  if (cached) return cached;

  const promise = getSharedHighlighter({
    themes: [darkTheme, lightTheme],
    langs: [language as SupportedLanguages],
    preferredHighlighter: "shiki-js",
  }).catch((error) => {
    if (language === "text") {
      highlighterPromiseCache.delete(cacheKey);
      // "text" itself failed — Shiki cannot initialize at all, surface the error
      throw error;
    }
    // Language not supported by Shiki — fall back to "text"
    return getSyntaxHighlighterPromise("text");
  });
  highlighterPromiseCache.set(cacheKey, promise);
  return promise;
}
