import type {
  ForkUpdateCollision,
  ForkUpdateCollisionDecision,
  ForkUpdateFailure,
  ForkUpdateInventory,
  ForkUpdatePhase,
  ForkUpdateReplayStep,
  ForkUpdateSession,
  ForkUpdateValidationCheck,
  ThreadId,
} from "@t3tools/contracts";
import { FORK_UPDATE_TERMINAL_PHASES } from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";

import { unresolvedCollisions } from "./ForkUpdateAnalysis.ts";

/**
 * The updater's phases as one pure reducer. Persisting the reduced session
 * after every event is what makes the flow recoverable: a restart reloads the
 * last phase and asks `nextForkUpdateAction` what to do, instead of guessing
 * from the state of the filesystem.
 */

export type ForkUpdateEvent =
  | { readonly type: "fetch.started" }
  | { readonly type: "fetch.succeeded" }
  | { readonly type: "inventory.completed"; readonly inventory: ForkUpdateInventory }
  | {
      readonly type: "collisions.detected";
      readonly collisions: ReadonlyArray<ForkUpdateCollision>;
      readonly updateThreadId: ThreadId | null;
    }
  | {
      readonly type: "collisions.resolved";
      readonly decisions: ReadonlyArray<ForkUpdateCollisionDecision>;
    }
  | {
      readonly type: "worktree.prepared";
      readonly path: string;
      readonly branch: string;
      readonly steps: ReadonlyArray<ForkUpdateReplayStep>;
    }
  | { readonly type: "replay.step.updated"; readonly step: ForkUpdateReplayStep }
  | { readonly type: "replay.completed" }
  | {
      readonly type: "validation.updated";
      readonly checks: ReadonlyArray<ForkUpdateValidationCheck>;
    }
  | { readonly type: "validation.retry" }
  | { readonly type: "validation.completed" }
  | { readonly type: "finalize.started" }
  | { readonly type: "finalize.completed" }
  | { readonly type: "cancelled" }
  | { readonly type: "failed"; readonly failure: ForkUpdateFailure };

export function isTerminalForkUpdatePhase(phase: ForkUpdatePhase): boolean {
  return (FORK_UPDATE_TERMINAL_PHASES as ReadonlyArray<ForkUpdatePhase>).includes(phase);
}

/** Phases where the flow is parked on the user rather than doing work. */
export function isForkUpdateAwaitingUser(phase: ForkUpdatePhase): boolean {
  return (
    phase === "awaiting_decisions" ||
    phase === "blocked_on_drift" ||
    phase === "blocked_on_conflict" ||
    phase === "ready_to_finalize"
  );
}

/**
 * The live checkout is only ever touched from `finalizing`. Every caller that
 * could mutate the repo asks this first, so the guarantee is one predicate
 * rather than a convention spread across the service.
 */
export function mayMutateLiveCheckout(session: ForkUpdateSession): boolean {
  return session.phase === "finalizing";
}

function withTimestamp(
  session: ForkUpdateSession,
  now: DateTime.Utc,
  patch: Partial<ForkUpdateSession>,
): ForkUpdateSession {
  return { ...session, ...patch, updatedAt: now };
}

export function reduceForkUpdateSession(
  session: ForkUpdateSession,
  event: ForkUpdateEvent,
  now: DateTime.Utc,
): ForkUpdateSession {
  // Terminal sessions are history. Re-delivering an event must not resurrect
  // one, or a late worker could restart a flow the user already cancelled.
  if (isTerminalForkUpdatePhase(session.phase)) return session;

  switch (event.type) {
    case "fetch.started":
      return withTimestamp(session, now, { phase: "fetching", failure: null });

    case "fetch.succeeded":
      return withTimestamp(session, now, { phase: "inventorying" });

    case "inventory.completed":
      return withTimestamp(session, now, {
        inventory: event.inventory,
        phase: event.inventory.drift.replayable ? "comparing" : "blocked_on_drift",
        ...(event.inventory.drift.replayable
          ? {}
          : {
              failure: {
                code: "manifest_drift" as const,
                message: `The fork feature manifest disagrees with git in ${event.inventory.drift.entries.length} place${event.inventory.drift.entries.length === 1 ? "" : "s"}.`,
                remediation:
                  "Update fork-features.json so every listed product feature is well-formed, then start the update again.",
                stepOrdinals: [],
              },
            }),
      });

    case "collisions.detected": {
      const pending = unresolvedCollisions(event.collisions, session.decisions);
      return withTimestamp(session, now, {
        collisions: event.collisions,
        updateThreadId: event.updateThreadId,
        phase: pending.length === 0 ? "preparing_worktree" : "awaiting_decisions",
      });
    }

    case "collisions.resolved": {
      // Later answers win, so a user can revise one collision without
      // re-answering the rest.
      const merged = new Map(session.decisions.map((decision) => [decision.featureId, decision]));
      for (const decision of event.decisions) merged.set(decision.featureId, decision);
      const decisions = [...merged.values()];
      const pending = unresolvedCollisions(session.collisions, decisions);
      return withTimestamp(session, now, {
        decisions,
        phase: pending.length === 0 ? "preparing_worktree" : "awaiting_decisions",
      });
    }

    case "worktree.prepared":
      return withTimestamp(session, now, {
        scratchWorktreePath: event.path,
        scratchBranch: event.branch,
        steps: event.steps,
        phase: "replaying",
      });

    case "replay.step.updated": {
      const steps = session.steps.map((step) =>
        step.ordinal === event.step.ordinal ? event.step : step,
      );
      const blocked = steps.filter(
        (step) => step.status === "conflicted" || step.status === "failed",
      );
      return withTimestamp(session, now, {
        steps,
        phase: blocked.length > 0 ? "blocked_on_conflict" : "replaying",
        failure:
          blocked.length === 0
            ? null
            : {
                code: "replay_failed",
                message: `Replay stopped on "${blocked[0]?.label ?? "a step"}".`,
                remediation:
                  "Resolve the conflict in the scratch worktree and retry the step, or drop the feature and continue.",
                stepOrdinals: blocked.map((step) => step.ordinal),
              },
      });
    }

    case "replay.completed":
      return withTimestamp(session, now, { phase: "validating", failure: null });

    case "validation.updated": {
      const failed = event.checks.filter((check) => check.status === "failed");
      return withTimestamp(session, now, {
        checks: event.checks,
        ...(failed.length === 0
          ? {}
          : {
              phase: "blocked_on_conflict" as const,
              failure: {
                code: "validation_failed" as const,
                message: `${failed.length} validation check${failed.length === 1 ? "" : "s"} failed in the scratch worktree.`,
                remediation:
                  "Fix the failures in the scratch worktree, then open the update from Settings to re-run validation. Cancel discards the attempt. The live checkout is untouched.",
                stepOrdinals: [],
              },
            }),
      });
    }

    case "validation.retry":
      // Continue/Open on a validation failure re-runs the checks against the
      // scratch worktree so a committed fix can unblock Apply without restarting.
      return session.phase === "blocked_on_conflict" &&
        session.failure?.code === "validation_failed"
        ? withTimestamp(session, now, {
            phase: "validating",
            failure: null,
            checks: [],
          })
        : session;

    case "validation.completed":
      return withTimestamp(session, now, { phase: "ready_to_finalize", failure: null });

    case "finalize.started":
      // Guarded here rather than at the call site: this is the only transition
      // that unlocks mutation of the live checkout.
      return session.phase === "ready_to_finalize"
        ? withTimestamp(session, now, { phase: "finalizing" })
        : session;

    case "finalize.completed":
      return withTimestamp(session, now, { phase: "finalized", failure: null });

    case "cancelled":
      return withTimestamp(session, now, { phase: "cancelled" });

    case "failed":
      return withTimestamp(session, now, { phase: "failed", failure: event.failure });
  }
}

/**
 * What a resumed session should do next. Recovery reads the persisted phase and
 * calls this, so a restart in the middle of a replay picks up at the first
 * unfinished step instead of re-running the applied ones.
 */
export type ForkUpdateAction =
  | { readonly type: "fetch" }
  | { readonly type: "inventory" }
  | { readonly type: "compare" }
  | { readonly type: "prepare_worktree" }
  | { readonly type: "replay_step"; readonly step: ForkUpdateReplayStep }
  | { readonly type: "validate" }
  | { readonly type: "await_user"; readonly phase: ForkUpdatePhase }
  | { readonly type: "none" };

export function nextForkUpdateAction(session: ForkUpdateSession): ForkUpdateAction {
  if (isTerminalForkUpdatePhase(session.phase)) return { type: "none" };
  if (isForkUpdateAwaitingUser(session.phase)) {
    return { type: "await_user", phase: session.phase };
  }

  switch (session.phase) {
    case "idle":
    case "fetching":
      return { type: "fetch" };
    case "inventorying":
      return { type: "inventory" };
    case "comparing":
      return { type: "compare" };
    case "preparing_worktree":
      return { type: "prepare_worktree" };
    case "replaying": {
      const next = session.steps.find(
        (step) => step.status === "pending" || step.status === "running",
      );
      return next === undefined ? { type: "validate" } : { type: "replay_step", step: next };
    }
    case "validating":
      return { type: "validate" };
    // Finalization is desktop-driven and never resumed automatically: it is the
    // one phase that mutates the running app.
    case "finalizing":
      return { type: "none" };
    default:
      return { type: "none" };
  }
}
