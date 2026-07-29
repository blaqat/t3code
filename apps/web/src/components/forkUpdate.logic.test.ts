import { describe, expect, it } from "vite-plus/test";

import {
  formatForkUpdateProgressCaption,
  getForkUpdatePillLabel,
  getForkUpdatePillTone,
  getForkUpdateProgress,
  getForkUpdateRebuildButtonLabel,
  isForkUpdateInProgress,
} from "./forkUpdate.logic";

describe("forkUpdate.logic", () => {
  it("detects in-progress statuses", () => {
    expect(isForkUpdateInProgress("merging")).toBe(true);
    expect(isForkUpdateInProgress("building")).toBe(true);
    expect(isForkUpdateInProgress("awaiting-close")).toBe(false);
  });

  it("maps pill tone for success and error states", () => {
    expect(getForkUpdatePillTone("awaiting-close", false)).toBe("success");
    expect(getForkUpdatePillTone("error", false)).toBe("error");
    expect(getForkUpdatePillTone("error", true)).toBe("error");
    expect(getForkUpdatePillTone("building", false)).toBe("primary");
  });

  it("reports rebuild-only progress as a single step", () => {
    expect(getForkUpdateProgress("building", "Building desktop app", false)).toEqual({
      currentStep: 1,
      totalSteps: 1,
      stepLabel: "Building desktop app",
    });
  });

  it("reports merge+build progress across three steps", () => {
    expect(getForkUpdateProgress("merging", "Fetching upstream", true)).toEqual({
      currentStep: 1,
      totalSteps: 3,
      stepLabel: "Fetching upstream",
    });
    expect(getForkUpdateProgress("merging", "Merging upstream/main", true)).toEqual({
      currentStep: 2,
      totalSteps: 3,
      stepLabel: "Merging upstream/main",
    });
    expect(getForkUpdateProgress("building", "Building desktop app (2m 05s)", true)).toEqual({
      currentStep: 3,
      totalSteps: 3,
      stepLabel: "Building desktop app (2m 05s)",
    });
  });

  it("formats labels and rebuild button text", () => {
    expect(
      getForkUpdatePillLabel({
        status: "awaiting-close",
        behindCount: 0,
        branch: "main",
      }),
    ).toBe("Click to install & restart");
    expect(
      getForkUpdateRebuildButtonLabel({
        status: "building",
        behindCount: 0,
        branch: "main",
        stageLabel: "Building desktop app",
      }),
    ).toBe("Building desktop app");
    expect(
      formatForkUpdateProgressCaption({
        currentStep: 2,
        totalSteps: 3,
        stepLabel: "Merging upstream/main",
      }),
    ).toBe("Step 2 of 3");
  });
});
