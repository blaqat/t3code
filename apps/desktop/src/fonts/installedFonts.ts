import type { DesktopInstalledFont } from "@t3tools/contracts";
import { getFonts2 } from "font-list";

function normalizeFamilyName(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Collapse detailed font-list rows into unique family entries, preferring the
 * monospace flag when any face in the family is monospace.
 */
export function normalizeInstalledFonts(
  fonts: ReadonlyArray<{
    readonly familyName?: string;
    readonly name?: string;
    readonly monospace?: boolean;
  }>,
): DesktopInstalledFont[] {
  const byFamily = new Map<string, DesktopInstalledFont>();

  for (const font of fonts) {
    const family = normalizeFamilyName(font.familyName ?? font.name ?? "");
    if (family.length === 0) continue;

    const key = family.toLocaleLowerCase();
    const monospace = font.monospace === true;
    const existing = byFamily.get(key);
    if (!existing) {
      byFamily.set(key, { family, monospace });
      continue;
    }
    if (monospace && !existing.monospace) {
      byFamily.set(key, { family: existing.family, monospace: true });
    }
  }

  return Array.from(byFamily.values()).sort((left, right) =>
    left.family.localeCompare(right.family, undefined, { sensitivity: "base" }),
  );
}

export async function listInstalledFonts(): Promise<readonly DesktopInstalledFont[]> {
  try {
    const fonts = await getFonts2({ disableQuoting: true });
    return normalizeInstalledFonts(fonts);
  } catch {
    return [];
  }
}
