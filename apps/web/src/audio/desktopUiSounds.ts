import type { ClientSettings, UiSoundCue, UiSoundEventKey, UiSoundPack } from "@t3tools/contracts";
import { createUISFX, getCue, type CueName, type PackName, type UISFXPlayer } from "uisfx";

import { isElectron } from "~/env";

type PlayMode = "event" | "preview";

let player: UISFXPlayer | null = null;
let unlockBound = false;
let toastSoundSuppressedUntilMs = 0;

function ensurePlayer(): UISFXPlayer | null {
  if (!isElectron) return null;
  if (player !== null) return player;
  player = createUISFX({
    pack: "zen",
    volume: 0.8,
    enabled: true,
  });
  return player;
}

function bindUnlockGestures(target: UISFXPlayer): void {
  if (unlockBound || typeof window === "undefined") return;
  unlockBound = true;
  const unlock = () => {
    void target.unlock();
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock);
}

function applyPlaybackConfig(input: {
  readonly pack: UiSoundPack;
  readonly volume: number;
}): UISFXPlayer | null {
  const next = ensurePlayer();
  if (next === null) return null;
  bindUnlockGestures(next);
  next.setPack(input.pack as PackName);
  // uisfx clamps master and per-cue gain to 1. 0–100% uses master; above that opens cue headroom.
  next.setVolume(Math.min(1, Math.max(0, input.volume / 100)));
  next.setEnabled(true);
  return next;
}

/**
 * uisfx clamps both master and play() volume to 1, and pack defaults are intentionally quiet
 * (~0.07–0.24). Multiplying those defaults by the 100–200% slider barely moves the needle.
 * Map that range across the remaining per-cue headroom up to 1 so 200% is actually loud.
 */
export function getUiSoundCueVolume(volume: number, cue: UiSoundCue): number | undefined {
  const volumeRatio = Math.min(2, Math.max(0, volume / 100));
  if (volumeRatio <= 1) return undefined;
  const defaultVolume = getCue(cue).defaultVolume;
  const boostT = volumeRatio - 1; // 0 at 100%, 1 at 200%
  return defaultVolume + (1 - defaultVolume) * boostT;
}

function playCue(input: {
  readonly pack: UiSoundPack;
  readonly volume: number;
  readonly cue: UiSoundCue;
  readonly mode: PlayMode;
}): void {
  const next = applyPlaybackConfig(input);
  if (next === null) return;
  void next.unlock().then((unlocked) => {
    if (!unlocked && input.mode === "event") return;
    const cueVolume = getUiSoundCueVolume(input.volume, input.cue);
    next.play(input.cue as CueName, {
      retrigger: "overlap",
      ...(cueVolume === undefined ? {} : { volume: cueVolume }),
    });
  });
}

/** Suppress generic toast sounds after a more specific lifecycle cue. */
export function suppressToastUiSounds(durationMs = 750): void {
  toastSoundSuppressedUntilMs = Date.now() + durationMs;
}

export function areToastUiSoundsSuppressed(nowMs = Date.now()): boolean {
  return nowMs < toastSoundSuppressedUntilMs;
}

export function playSnapShotCaptureSound(
  settings: Pick<
    ClientSettings,
    "snapShotPlaySound" | "uiSoundVolume" | "uiSoundPack" | "uiSoundEvents"
  >,
): void {
  if (!isElectron) return;
  // Capture feedback is opted in on SnapShots, independent of the Audio master toggle.
  if (!settings.snapShotPlaySound) return;
  playCue({
    pack: settings.uiSoundPack,
    volume: settings.uiSoundVolume,
    cue: settings.uiSoundEvents.snapShotCapture.cue,
    mode: "event",
  });
}

export function playUiSoundEvent(
  eventKey: UiSoundEventKey,
  settings: Pick<
    ClientSettings,
    "uiSoundsEnabled" | "uiSoundVolume" | "uiSoundPack" | "uiSoundEvents"
  >,
): void {
  if (!isElectron) return;
  if (!settings.uiSoundsEnabled) return;
  const event = settings.uiSoundEvents[eventKey];
  if (!event.enabled) return;
  playCue({
    pack: settings.uiSoundPack,
    volume: settings.uiSoundVolume,
    cue: event.cue,
    mode: "event",
  });
}

/** Settings preview: plays even when the master toggle is off. */
export function previewUiSound(input: {
  readonly pack: UiSoundPack;
  readonly volume: number;
  readonly cue: UiSoundCue;
}): void {
  if (!isElectron) return;
  playCue({
    pack: input.pack,
    volume: input.volume,
    cue: input.cue,
    mode: "preview",
  });
}

export function playToastUiSound(
  toastType: string | undefined,
  settings: Pick<
    ClientSettings,
    "uiSoundsEnabled" | "uiSoundVolume" | "uiSoundPack" | "uiSoundEvents"
  >,
): void {
  if (areToastUiSoundsSuppressed()) return;
  if (toastType === "error") {
    playUiSoundEvent("notificationError", settings);
    return;
  }
  if (
    toastType === "success" ||
    toastType === "warning" ||
    toastType === "info" ||
    toastType === undefined
  ) {
    playUiSoundEvent("notificationDefault", settings);
  }
}
