export type DesktopThreadUiSoundEvent = "threadCreate" | "threadDone" | "threadStop" | "threadWake";

export type DesktopThreadUiSoundSnapshot = {
  readonly ids: ReadonlySet<string>;
  readonly completedAtByKey: ReadonlyMap<string, string>;
  readonly stoppedAtByKey: ReadonlyMap<string, string>;
  readonly wokeAtByKey: ReadonlyMap<string, string>;
};

export type DesktopThreadUiSoundThread = {
  readonly key: string;
  readonly latestTurnCompletedAt: string | null;
  readonly latestTurnState: string | null;
  readonly sessionStatus: string | null;
  readonly backgroundLiveness: "working" | "monitoring" | null;
  readonly wokeAt: string | null;
};

function isThreadSessionIdleForSound(thread: DesktopThreadUiSoundThread): boolean {
  if (thread.sessionStatus === "running" || thread.sessionStatus === "starting") {
    return false;
  }
  if (thread.backgroundLiveness === "working" || thread.backgroundLiveness === "monitoring") {
    return false;
  }
  return true;
}

/**
 * "Thread done / ready" waits until the row would leave Working: the parent
 * turn can settle while native background tasks keep running. Interrupted
 * stops are a different cue — playing "done" here made Stop sound like success.
 */
export function isThreadReadyForDoneSound(thread: DesktopThreadUiSoundThread): boolean {
  if (!isThreadSessionIdleForSound(thread)) return false;
  return thread.latestTurnState === "completed" && thread.latestTurnCompletedAt != null;
}

/** Stop button / interrupt: the turn settled as interrupted, not completed. */
export function isThreadReadyForStopSound(thread: DesktopThreadUiSoundThread): boolean {
  if (!isThreadSessionIdleForSound(thread)) return false;
  return thread.latestTurnState === "interrupted" && thread.latestTurnCompletedAt != null;
}

export function snapshotDesktopThreadUiSounds(
  threads: ReadonlyArray<DesktopThreadUiSoundThread>,
): DesktopThreadUiSoundSnapshot {
  const ids = new Set<string>();
  const completedAtByKey = new Map<string, string>();
  const stoppedAtByKey = new Map<string, string>();
  const wokeAtByKey = new Map<string, string>();
  for (const thread of threads) {
    ids.add(thread.key);
    if (isThreadReadyForDoneSound(thread) && thread.latestTurnCompletedAt != null) {
      completedAtByKey.set(thread.key, thread.latestTurnCompletedAt);
    }
    if (isThreadReadyForStopSound(thread) && thread.latestTurnCompletedAt != null) {
      stoppedAtByKey.set(thread.key, thread.latestTurnCompletedAt);
    }
    if (thread.wokeAt != null) {
      wokeAtByKey.set(thread.key, thread.wokeAt);
    }
  }
  return { ids, completedAtByKey, stoppedAtByKey, wokeAtByKey };
}

export function diffDesktopThreadUiSounds(
  previous: DesktopThreadUiSoundSnapshot | null,
  next: DesktopThreadUiSoundSnapshot,
): ReadonlyArray<DesktopThreadUiSoundEvent> {
  if (previous === null) {
    return [];
  }

  const events: DesktopThreadUiSoundEvent[] = [];
  for (const key of next.ids) {
    if (!previous.ids.has(key)) {
      events.push("threadCreate");
    }
  }
  for (const [key, completedAt] of next.completedAtByKey) {
    if (previous.completedAtByKey.get(key) === completedAt) continue;
    events.push("threadDone");
  }
  for (const [key, stoppedAt] of next.stoppedAtByKey) {
    if (previous.stoppedAtByKey.get(key) === stoppedAt) continue;
    events.push("threadStop");
  }
  for (const [key, wokeAt] of next.wokeAtByKey) {
    if (previous.wokeAtByKey.get(key) === wokeAt) continue;
    events.push("threadWake");
  }
  return events;
}
