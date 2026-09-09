import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_UI_SOUND_EVENTS, patchSnapShotCaptureSound } from "./uiSounds.ts";

describe("patchSnapShotCaptureSound", () => {
  it("keeps the capture toggle on snapShotPlaySound and the cue on the event map", () => {
    const disabled = patchSnapShotCaptureSound(DEFAULT_UI_SOUND_EVENTS, true, { enabled: false });
    expect(disabled.snapShotPlaySound).toBe(false);
    expect(disabled.uiSoundEvents.snapShotCapture).toEqual({ enabled: false, cue: "snap" });

    const cue = patchSnapShotCaptureSound(disabled.uiSoundEvents, disabled.snapShotPlaySound, {
      cue: "checkpoint",
    });
    expect(cue.snapShotPlaySound).toBe(false);
    expect(cue.uiSoundEvents.snapShotCapture).toEqual({ enabled: false, cue: "checkpoint" });
  });
});
