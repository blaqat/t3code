import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { useParams } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { isElectron } from "~/env";
import { getClientSettings } from "~/hooks/useSettings";
import { useThreadShells } from "~/state/entities";
import { resolveThreadRouteTarget } from "~/threadRoutes";

import { playUiSoundEvent } from "./desktopUiSounds";

/**
 * Desktop-only: play wake when a snooze timer/hand-raise wakes a thread, and
 * play done when a turn completes on a thread the user is not viewing.
 * Seeds silently on first observation so existing state does not fan out sounds.
 */
export function useDesktopThreadUiSounds(): void {
  const threads = useThreadShells();
  const routeParams = useParams({ strict: false });
  const routeTarget = resolveThreadRouteTarget(routeParams);
  const activeThreadKey =
    routeTarget?.kind === "server" ? scopedThreadKey(routeTarget.threadRef) : null;

  const seenCompletedAtRef = useRef<Map<string, string> | null>(null);
  const seenWokeAtRef = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!isElectron) return;

    const now = new Date().toISOString();
    const nextCompleted = new Map<string, string>();
    const nextWoke = new Map<string, string>();
    const settings = getClientSettings();

    for (const thread of threads) {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      const completedAt = thread.latestTurn?.completedAt;
      if (completedAt != null) {
        nextCompleted.set(key, completedAt);
      }
      const wokeAt = threadWokeAt(thread, { now });
      if (wokeAt != null) {
        nextWoke.set(key, wokeAt);
      }
    }

    if (seenCompletedAtRef.current === null || seenWokeAtRef.current === null) {
      seenCompletedAtRef.current = nextCompleted;
      seenWokeAtRef.current = nextWoke;
      return;
    }

    for (const [key, completedAt] of nextCompleted) {
      if (seenCompletedAtRef.current.get(key) === completedAt) continue;
      if (key === activeThreadKey) continue;
      playUiSoundEvent("threadDone", settings);
    }

    for (const [key, wokeAt] of nextWoke) {
      if (seenWokeAtRef.current.get(key) === wokeAt) continue;
      playUiSoundEvent("threadWake", settings);
    }

    seenCompletedAtRef.current = nextCompleted;
    seenWokeAtRef.current = nextWoke;
  }, [activeThreadKey, threads]);
}
