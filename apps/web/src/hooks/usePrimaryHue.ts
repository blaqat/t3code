import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import * as Schema from "effect/Schema";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_PRIMARY_HUE,
  formatPrimaryHueForStorage,
  normalizePrimaryHue,
  parseStoredPrimaryHue,
  PRIMARY_HUE_CSS_VAR,
  PRIMARY_HUE_STORAGE_KEY,
} from "./primaryHue.logic";

export class PrimaryHueStorageError extends Schema.TaggedErrorClass<PrimaryHueStorageError>()(
  "PrimaryHueStorageError",
  {
    operation: Schema.Literals(["read", "write"]),
    storageKey: Schema.String,
    hue: Schema.optional(Schema.Number),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} primary hue preference for ${this.storageKey}.`;
  }
}

export const isPrimaryHueStorageError = Schema.is(PrimaryHueStorageError);

let listeners: Array<() => void> = [];
let lastSnapshot: number | null = null;
let lastAppliedHue: number | null = null;
let primaryHueStorageReadFailure: PrimaryHueStorageError | null = null;

function emitChange() {
  for (const listener of listeners) listener();
}

export function applyPrimaryHue(hue: number) {
  if (typeof document === "undefined") return;
  const next = normalizePrimaryHue(hue);
  if (lastAppliedHue === next) return;
  document.documentElement.style.setProperty(PRIMARY_HUE_CSS_VAR, String(next));
  lastAppliedHue = next;
}

export function readPrimaryHuePreference(): number {
  if (typeof window === "undefined") return DEFAULT_PRIMARY_HUE;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(PRIMARY_HUE_STORAGE_KEY);
  } catch (cause) {
    throw new PrimaryHueStorageError({
      operation: "read",
      storageKey: PRIMARY_HUE_STORAGE_KEY,
      cause,
    });
  }
  return parseStoredPrimaryHue(raw) ?? DEFAULT_PRIMARY_HUE;
}

export function writePrimaryHuePreference(hue: number): void {
  if (typeof window === "undefined") return;
  const next = normalizePrimaryHue(hue);
  try {
    window.localStorage.setItem(PRIMARY_HUE_STORAGE_KEY, formatPrimaryHueForStorage(next));
    primaryHueStorageReadFailure = null;
  } catch (cause) {
    throw new PrimaryHueStorageError({
      operation: "write",
      storageKey: PRIMARY_HUE_STORAGE_KEY,
      hue: next,
      cause,
    });
  }
}

function clearPrimaryHuePreference(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PRIMARY_HUE_STORAGE_KEY);
    primaryHueStorageReadFailure = null;
  } catch (cause) {
    throw new PrimaryHueStorageError({
      operation: "write",
      storageKey: PRIMARY_HUE_STORAGE_KEY,
      hue: DEFAULT_PRIMARY_HUE,
      cause,
    });
  }
}

function getStored(): number {
  if (primaryHueStorageReadFailure !== null) {
    return DEFAULT_PRIMARY_HUE;
  }
  try {
    return readPrimaryHuePreference();
  } catch (cause) {
    const error = isPrimaryHueStorageError(cause)
      ? cause
      : new PrimaryHueStorageError({
          operation: "read",
          storageKey: PRIMARY_HUE_STORAGE_KEY,
          cause,
        });
    primaryHueStorageReadFailure = error;
    console.error(error.message, {
      operation: error.operation,
      storageKey: error.storageKey,
      ...safeErrorLogAttributes(error),
    });
    return DEFAULT_PRIMARY_HUE;
  }
}

// Apply immediately on module load to prevent flash
if (typeof document !== "undefined" && typeof window !== "undefined") {
  applyPrimaryHue(getStored());
}

function getSnapshot(): number {
  if (typeof window === "undefined") return DEFAULT_PRIMARY_HUE;
  const hue = getStored();
  if (lastSnapshot === hue) return lastSnapshot;
  lastSnapshot = hue;
  return lastSnapshot;
}

function getServerSnapshot() {
  return DEFAULT_PRIMARY_HUE;
}

function subscribe(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  listeners.push(listener);

  const handleStorage = (e: StorageEvent) => {
    if (e.key === PRIMARY_HUE_STORAGE_KEY) {
      primaryHueStorageReadFailure = null;
      applyPrimaryHue(getStored());
      emitChange();
    }
  };
  window.addEventListener("storage", handleStorage);

  return () => {
    listeners = listeners.filter((l) => l !== listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function usePrimaryHue() {
  const hue = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const previewHue = useCallback((next: number) => {
    applyPrimaryHue(next);
  }, []);

  const setHue = useCallback((next: number) => {
    if (typeof window === "undefined") return;
    const normalized = normalizePrimaryHue(next);
    try {
      writePrimaryHuePreference(normalized);
    } catch (cause) {
      const error = isPrimaryHueStorageError(cause)
        ? cause
        : new PrimaryHueStorageError({
            operation: "write",
            storageKey: PRIMARY_HUE_STORAGE_KEY,
            hue: normalized,
            cause,
          });
      console.error(error.message, {
        operation: error.operation,
        storageKey: error.storageKey,
        hue: normalized,
        ...safeErrorLogAttributes(error),
      });
      // Still apply visually even if persistence fails.
      applyPrimaryHue(normalized);
      return;
    }
    applyPrimaryHue(normalized);
    emitChange();
  }, []);

  const resetHue = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      clearPrimaryHuePreference();
    } catch (cause) {
      const error = isPrimaryHueStorageError(cause)
        ? cause
        : new PrimaryHueStorageError({
            operation: "write",
            storageKey: PRIMARY_HUE_STORAGE_KEY,
            hue: DEFAULT_PRIMARY_HUE,
            cause,
          });
      console.error(error.message, {
        operation: error.operation,
        storageKey: error.storageKey,
        hue: DEFAULT_PRIMARY_HUE,
        ...safeErrorLogAttributes(error),
      });
      applyPrimaryHue(DEFAULT_PRIMARY_HUE);
      return;
    }
    applyPrimaryHue(DEFAULT_PRIMARY_HUE);
    emitChange();
  }, []);

  useEffect(() => {
    applyPrimaryHue(hue);
  }, [hue]);

  return { hue, previewHue, setHue, resetHue } as const;
}
