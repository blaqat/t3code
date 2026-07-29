export const DEFAULT_PRIMARY_HUE = 5.8;
export const PRIMARY_HUE_STORAGE_KEY = "t3code:primary-hue";
export const PRIMARY_HUE_CSS_VAR = "--primary-hue";

/** Wrap a hue into the half-open interval [0, 360), rounded to 0.1°. */
export function normalizePrimaryHue(hue: number): number {
  if (!Number.isFinite(hue)) return DEFAULT_PRIMARY_HUE;
  const wrapped = ((hue % 360) + 360) % 360;
  // Match the slider's 0.1 step and avoid modulo float drift (e.g. 5.8 → 5.800000000000011).
  const rounded = Math.round(wrapped * 10) / 10;
  return rounded === 360 ? 0 : rounded;
}

/** Parse a stored localStorage string into a normalized hue, or null if invalid. */
export function parseStoredPrimaryHue(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return normalizePrimaryHue(parsed);
}

export function formatPrimaryHueForStorage(hue: number): string {
  return String(normalizePrimaryHue(hue));
}

export function isDefaultPrimaryHue(hue: number): boolean {
  return normalizePrimaryHue(hue) === DEFAULT_PRIMARY_HUE;
}
