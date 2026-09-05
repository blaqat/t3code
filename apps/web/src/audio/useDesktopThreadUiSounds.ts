import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { useEffect, useRef } from "react";

import { isElectron } from "~/env";
import { getClientSettings } from "~/hooks/useSettings";
import { useAllEnvironmentShellsBootstrapped, useThreadShells } from "~/state/entities";

import { playUiSoundEvent } from "./desktopUiSounds";
import {
  diffDesktopThreadUiSounds,
  snapshotDesktopThreadUiSounds,
  type DesktopThreadUiSoundSnapshot,
} from "./useDesktopThreadUiSounds.logic";

/**
 * Desktop-only: play create when a server thread appears, done when a thread
 * becomes ready (turn settled and background work finished), and wake when a
 * snooze timer/hand-raise wakes a thread.
 * Manual new-thread / unsnooze / settle / unsettle / snooze cues fire from
 * the actions that perform them. Seeds silently after shell bootstrap so
 * existing state does not fan out sounds.
 */
export function useDesktopThreadUiSounds(): void {
  const threads = useThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const seenRef = useRef<DesktopThreadUiSoundSnapshot | null>(null);

  useEffect(() => {
    if (!isElectron) return;
    if (!bootstrapped) return;

    const now = new Date().toISOString();
    const settings = getClientSettings();
    const next = snapshotDesktopThreadUiSounds(
      threads.map((thread) => ({
        key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        latestTurnCompletedAt: thread.latestRun?.completedAt ?? null,
        latestTurnState: thread.latestRun?.status ?? null,
        sessionStatus: thread.runtime?.status ?? null,
        backgroundLiveness: thread.pendingBackgroundTasks.length > 0 ? "working" : null,
        wokeAt: threadWokeAt(thread, { now }),
      })),
    );

    for (const event of diffDesktopThreadUiSounds(seenRef.current, next)) {
      playUiSoundEvent(event, settings);
    }
    seenRef.current = next;
  }, [bootstrapped, threads]);
}
