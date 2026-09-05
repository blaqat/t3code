import { describe, expect, it } from "vite-plus/test";

import {
  diffDesktopThreadUiSounds,
  isThreadReadyForDoneSound,
  snapshotDesktopThreadUiSounds,
  type DesktopThreadUiSoundThread,
} from "./useDesktopThreadUiSounds.logic";

function thread(
  overrides: Partial<DesktopThreadUiSoundThread> & Pick<DesktopThreadUiSoundThread, "key">,
): DesktopThreadUiSoundThread {
  return {
    latestTurnCompletedAt: null,
    latestTurnState: null,
    sessionStatus: null,
    backgroundLiveness: null,
    wokeAt: null,
    ...overrides,
  };
}

describe("isThreadReadyForDoneSound", () => {
  it("waits until the session and background work have actually finished", () => {
    expect(
      isThreadReadyForDoneSound(
        thread({
          key: "a",
          latestTurnCompletedAt: "2026-08-17T12:00:00.000Z",
          latestTurnState: "completed",
          sessionStatus: "running",
        }),
      ),
    ).toBe(false);
    expect(
      isThreadReadyForDoneSound(
        thread({
          key: "a",
          latestTurnCompletedAt: "2026-08-17T12:00:00.000Z",
          latestTurnState: "completed",
          backgroundLiveness: "working",
        }),
      ),
    ).toBe(false);
    expect(
      isThreadReadyForDoneSound(
        thread({
          key: "a",
          latestTurnCompletedAt: "2026-08-17T12:00:00.000Z",
          latestTurnState: "completed",
        }),
      ),
    ).toBe(true);
    expect(
      isThreadReadyForDoneSound(
        thread({
          key: "a",
          latestTurnCompletedAt: "2026-08-17T12:00:00.000Z",
          latestTurnState: "interrupted",
        }),
      ),
    ).toBe(false);
  });
});

describe("diffDesktopThreadUiSounds", () => {
  it("seeds silently so existing threads do not fan out sounds", () => {
    const next = snapshotDesktopThreadUiSounds([
      thread({
        key: "existing",
        latestTurnCompletedAt: "2026-08-17T12:00:00.000Z",
        latestTurnState: "completed",
      }),
    ]);
    expect(diffDesktopThreadUiSounds(null, next)).toEqual([]);
  });

  it("plays create when a new thread appears after seed", () => {
    const previous = snapshotDesktopThreadUiSounds([thread({ key: "existing" })]);
    const next = snapshotDesktopThreadUiSounds([
      thread({ key: "existing" }),
      thread({ key: "fresh" }),
    ]);
    expect(diffDesktopThreadUiSounds(previous, next)).toEqual(["threadCreate"]);
  });

  it("plays done when a turn becomes ready, including on the viewed thread", () => {
    const previous = snapshotDesktopThreadUiSounds([
      thread({
        key: "active",
        latestTurnState: "running",
        sessionStatus: "running",
      }),
    ]);
    const next = snapshotDesktopThreadUiSounds([
      thread({
        key: "active",
        latestTurnCompletedAt: "2026-08-17T12:01:00.000Z",
        latestTurnState: "completed",
        sessionStatus: "ready",
      }),
    ]);
    expect(diffDesktopThreadUiSounds(previous, next)).toEqual(["threadDone"]);
  });

  it("holds done until background tasks finish after the parent turn settles", () => {
    const previous = snapshotDesktopThreadUiSounds([
      thread({
        key: "task",
        latestTurnState: "running",
        sessionStatus: "running",
      }),
    ]);
    const parentSettled = snapshotDesktopThreadUiSounds([
      thread({
        key: "task",
        latestTurnCompletedAt: "2026-08-17T12:01:00.000Z",
        latestTurnState: "completed",
        sessionStatus: "ready",
        backgroundLiveness: "working",
      }),
    ]);
    expect(diffDesktopThreadUiSounds(previous, parentSettled)).toEqual([]);

    const tasksFinished = snapshotDesktopThreadUiSounds([
      thread({
        key: "task",
        latestTurnCompletedAt: "2026-08-17T12:01:00.000Z",
        latestTurnState: "completed",
        sessionStatus: "ready",
      }),
    ]);
    expect(diffDesktopThreadUiSounds(parentSettled, tasksFinished)).toEqual(["threadDone"]);
  });

  it("plays stop instead of done when a running turn is interrupted", () => {
    const previous = snapshotDesktopThreadUiSounds([
      thread({
        key: "active",
        latestTurnState: "running",
        sessionStatus: "running",
      }),
    ]);
    const next = snapshotDesktopThreadUiSounds([
      thread({
        key: "active",
        latestTurnCompletedAt: "2026-08-17T12:01:00.000Z",
        latestTurnState: "interrupted",
        sessionStatus: "stopped",
      }),
    ]);
    expect(diffDesktopThreadUiSounds(previous, next)).toEqual(["threadStop"]);
  });

  it("plays wake when a snooze timer elapses after seed", () => {
    const previous = snapshotDesktopThreadUiSounds([thread({ key: "snoozed" })]);
    const next = snapshotDesktopThreadUiSounds([
      thread({ key: "snoozed", wokeAt: "2026-08-17T12:02:00.000Z" }),
    ]);
    expect(diffDesktopThreadUiSounds(previous, next)).toEqual(["threadWake"]);
  });
});
