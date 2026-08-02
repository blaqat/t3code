import {
  DEFAULT_SYNTAX_HIGHLIGHT_THEME_DARK,
  DEFAULT_SYNTAX_HIGHLIGHT_THEME_LIGHT,
} from "@t3tools/contracts/settings";
import { useEffect, useState } from "react";

import { useClientSettings } from "./useSettings";
import { useTheme } from "./useTheme";
import {
  ensureSyntaxThemesReady,
  isSyntaxThemeUrl,
  resolveSyntaxThemeName,
  type SyntaxThemePreferences,
} from "../lib/syntaxTheme";

/**
 * Resolves the active Shiki theme for the current app light/dark mode,
 * registering custom URL themes when needed.
 */
export function useResolvedSyntaxThemeName(): string {
  const { resolvedTheme } = useTheme();
  const light = useClientSettings((settings) => settings.syntaxHighlightThemeLight);
  const dark = useClientSettings((settings) => settings.syntaxHighlightThemeDark);
  const activeRef = resolvedTheme === "dark" ? dark : light;
  const desiredThemeName = resolveSyntaxThemeName(resolvedTheme, { light, dark });
  const [readyThemeName, setReadyThemeName] = useState(() =>
    isSyntaxThemeUrl(activeRef)
      ? resolvedTheme === "dark"
        ? DEFAULT_SYNTAX_HIGHLIGHT_THEME_DARK
        : DEFAULT_SYNTAX_HIGHLIGHT_THEME_LIGHT
      : desiredThemeName,
  );

  useEffect(() => {
    let cancelled = false;
    const prefs: SyntaxThemePreferences = { light, dark };

    if (!isSyntaxThemeUrl(light) && !isSyntaxThemeUrl(dark)) {
      setReadyThemeName(desiredThemeName);
      void ensureSyntaxThemesReady(prefs);
      return;
    }

    void ensureSyntaxThemesReady(prefs)
      .then((resolved) => {
        if (cancelled) return;
        setReadyThemeName(resolvedTheme === "dark" ? resolved.dark : resolved.light);
      })
      .catch((error) => {
        console.warn("[syntax-theme] Failed to prepare highlighter themes:", error);
        if (!cancelled) {
          setReadyThemeName(
            resolvedTheme === "dark"
              ? DEFAULT_SYNTAX_HIGHLIGHT_THEME_DARK
              : DEFAULT_SYNTAX_HIGHLIGHT_THEME_LIGHT,
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [dark, desiredThemeName, light, resolvedTheme]);

  return readyThemeName;
}
