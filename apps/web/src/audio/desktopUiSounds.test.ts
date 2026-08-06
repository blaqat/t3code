import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  areToastUiSoundsSuppressed,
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
    expect(true).toBe(true);
  });
});
