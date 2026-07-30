/**
 * Safe CSS `font-family` serialization for user-selected installed fonts.
 * Unusual names (spaces, quotes, control characters) must not produce invalid CSS.
 */

export const DEFAULT_UI_FONT_STACK =
  '"DM Sans Variable", "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

export const DEFAULT_TERMINAL_FONT_STACK =
  '"SF Mono", "SFMono-Regular", "JetBrains Mono", Consolas, "Liberation Mono", Menlo, monospace';

/**
 * Quote a single font family token for CSS. Returns null when the name is empty
 * or contains characters that cannot be escaped safely for a CSS string.
 */
export function quoteCssFontFamily(family: string): string | null {
  const trimmed = family.trim();
  if (trimmed.length === 0) return null;
  // Reject control characters and unpaired surrogates that would break CSS.
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  return `"${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Build a CSS font-family list with an optional preferred family prepended to
 * the fallback stack. Empty/invalid preferences fall through to the fallback.
 */
export function resolveCssFontFamily(
  preferredFamily: string | null | undefined,
  fallbackStack: string,
): string {
  const quoted = preferredFamily ? quoteCssFontFamily(preferredFamily) : null;
  if (!quoted) return fallbackStack;
  return `${quoted}, ${fallbackStack}`;
}

export function resolveUiFontFamily(preferredFamily: string | null | undefined): string {
  return resolveCssFontFamily(preferredFamily, DEFAULT_UI_FONT_STACK);
}

export function resolveTerminalFontFamily(preferredFamily: string | null | undefined): string {
  return resolveCssFontFamily(preferredFamily, DEFAULT_TERMINAL_FONT_STACK);
}
