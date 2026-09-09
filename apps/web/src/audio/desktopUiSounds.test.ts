import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  getUiSoundCueVolume,
  areToastUiSoundsSuppressed,
  playSnapShotCaptureSound,
  playToastUiSound,
  playUiSoundEvent,
  suppressToastUiSounds,
} from "./desktopUiSounds";

describe("desktopUiSounds gates", () => {
  it("suppresses toast sounds for a short window", () => {
    expect(areToastUiSoundsSuppressed(1_000)).toBe(false);
    suppressToastUiSounds(500);
    expect(areToastUiSoundsSuppressed(Date.now())).toBe(true);
  });

  it("no-ops event and toast playback outside Electron", () => {
    // isElectron is false in unit tests; these must not throw.
    playUiSoundEvent("threadWake", {
      ...DEFAULT_CLIENT_SETTINGS,
      uiSoundsEnabled: true,
    });
    playToastUiSound("error", {
      ...DEFAULT_CLIENT_SETTINGS,
      uiSoundsEnabled: true,
    });
    playSnapShotCaptureSound(DEFAULT_CLIENT_SETTINGS);
    expect(true).toBe(true);
  });
});

describe("desktopUiSounds volume", () => {
  it("opens full per-cue headroom when the master volume exceeds 100%", () => {
    // wake defaultVolume is 0.17; 150% is halfway to 1, 200% is full gain.
    expect(getUiSoundCueVolume(100, "wake")).toBeUndefined();
    expect(getUiSoundCueVolume(150, "wake")).toBeCloseTo(0.585);
    expect(getUiSoundCueVolume(200, "wake")).toBeCloseTo(1);
  });
});
