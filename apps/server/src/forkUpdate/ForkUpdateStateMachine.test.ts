import { assert, describe, it } from "@effect/vitest";
import {
  ForkFeatureId,
  ForkUpdateSessionId,
  ProjectId,
  type ForkUpdateInventory,
  type ForkUpdateReplayStep,
  type ForkUpdateSession,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  isForkUpdateAwaitingUser,
  mayMutateLiveCheckout,
  nextForkUpdateAction,
  reduceForkUpdateSession,
} from "./ForkUpdateStateMachine.ts";

const now = DateTime.makeUnsafe("2026-09-05T00:00:00.000Z");
const later = DateTime.makeUnsafe("2026-09-05T00:01:00.000Z");

const sha = (n: number) => n.toString().padStart(40, "0") as ForkUpdateInventory["baselineCommit"];

const idleSession = (): ForkUpdateSession => ({
  id: ForkUpdateSessionId.make("session-1"),
  projectId: ProjectId.make("project-1"),
  repoRoot: "/repo",
  phase: "idle",
  upstream: { remote: "upstream", branch: "main" },
  inventory: null,
  collisions: [],
  decisions: [],
  steps: [],
  checks: [],
  scratchWorktreePath: null,
  scratchBranch: null,
  updateThreadId: null,
  threadModelSelection: null,
  failure: null,
  createdAt: now,
  updatedAt: now,
});

const replayableInventory = (): ForkUpdateInventory => ({
  baselineCommit: sha(1),
  upstreamCommit: sha(2),
  incomingCommitCount: 3,
  features: [],
  drift: { entries: [], replayable: true },
});

const pendingStep = (): ForkUpdateReplayStep => ({
  ordinal: 1,
  featureId: ForkFeatureId.make("web"),
  operation: { type: "cherry_pick", sha: sha(10) },
  label: "touch web",
  status: "pending",
  conflictedPaths: [],
  detail: null,
});

describe("reduceForkUpdateSession", () => {
  it("blocks replay when the inventory has drift", () => {
    const session = reduceForkUpdateSession(
      idleSession(),
      {
        type: "inventory.completed",
        inventory: {
          ...replayableInventory(),
          drift: {
            replayable: false,
            entries: [{ type: "unowned_path", path: "apps/desktop/src/main.ts" }],
          },
        },
      },
      later,
    );
    assert.strictEqual(session.phase, "blocked_on_drift");
    assert.strictEqual(session.failure?.code, "manifest_drift");
    assert.isTrue(isForkUpdateAwaitingUser(session.phase));
  });

  it("skips the user when there are no collisions", () => {
    const comparing = reduceForkUpdateSession(
      idleSession(),
      { type: "inventory.completed", inventory: replayableInventory() },
      later,
    );
    const next = reduceForkUpdateSession(
      comparing,
      { type: "collisions.detected", collisions: [], updateThreadId: null },
      later,
    );
    assert.strictEqual(next.phase, "preparing_worktree");
  });

  it("parks on collisions until every feature is answered", () => {
    const featureId = ForkFeatureId.make("updater");
    const collision = {
      featureId,
      kind: "overlapping" as const,
      paths: ["apps/server/src/forkUpdate/ForkUpdateGit.ts"],
      upstreamCommits: [{ sha: sha(9), subject: "touch" }],
      detail: "overlap",
    };
    const awaiting = reduceForkUpdateSession(
      idleSession(),
      { type: "collisions.detected", collisions: [collision], updateThreadId: null },
      later,
    );
    assert.strictEqual(awaiting.phase, "awaiting_decisions");
    const stillWaiting = reduceForkUpdateSession(
      awaiting,
      { type: "collisions.resolved", decisions: [] },
      later,
    );
    assert.strictEqual(stillWaiting.phase, "awaiting_decisions");
    const resolved = reduceForkUpdateSession(
      awaiting,
      { type: "collisions.resolved", decisions: [{ featureId, resolution: "replay" }] },
      later,
    );
    assert.strictEqual(resolved.phase, "preparing_worktree");
  });

  it("refuses to unlock the live checkout from any phase but ready_to_finalize", () => {
    const idle = idleSession();
    const refused = reduceForkUpdateSession(idle, { type: "finalize.started" }, later);
    assert.strictEqual(refused.phase, "idle");
    assert.isFalse(mayMutateLiveCheckout(refused));

    const ready = { ...idle, phase: "ready_to_finalize" as const };
    const finalizing = reduceForkUpdateSession(ready, { type: "finalize.started" }, later);
    assert.strictEqual(finalizing.phase, "finalizing");
    assert.isTrue(mayMutateLiveCheckout(finalizing));
  });

  it("does not resurrect a cancelled session", () => {
    const cancelled = reduceForkUpdateSession(idleSession(), { type: "cancelled" }, later);
    const after = reduceForkUpdateSession(cancelled, { type: "fetch.started" }, later);
    assert.strictEqual(after.phase, "cancelled");
  });

  it("parks on failed validation and retries into validating", () => {
    const validating = { ...idleSession(), phase: "validating" as const };
    const blocked = reduceForkUpdateSession(
      validating,
      {
        type: "validation.updated",
        checks: [
          {
            name: "Live database migration ids",
            command: "effect_sql_migrations",
            status: "failed",
            detail: "slot 48",
          },
        ],
      },
      later,
    );
    assert.strictEqual(blocked.phase, "blocked_on_conflict");
    assert.strictEqual(blocked.failure?.code, "validation_failed");
    assert.isTrue(isForkUpdateAwaitingUser(blocked.phase));

    const retried = reduceForkUpdateSession(blocked, { type: "validation.retry" }, later);
    assert.strictEqual(retried.phase, "validating");
    assert.strictEqual(retried.failure, null);
    assert.deepEqual(retried.checks, []);
    assert.strictEqual(nextForkUpdateAction(retried).type, "validate");
  });

  it("does not treat a replay conflict as a validation retry", () => {
    const blocked = {
      ...idleSession(),
      phase: "blocked_on_conflict" as const,
      failure: {
        code: "replay_failed" as const,
        message: "conflict",
        remediation: "fix it",
        stepOrdinals: [1],
      },
    };
    const after = reduceForkUpdateSession(blocked, { type: "validation.retry" }, later);
    assert.strictEqual(after.phase, "blocked_on_conflict");
    assert.strictEqual(after.failure?.code, "replay_failed");
  });

  it("resumes replay at the first unfinished step", () => {
    const session: ForkUpdateSession = {
      ...idleSession(),
      phase: "replaying",
      steps: [
        { ...pendingStep(), status: "applied" },
        { ...pendingStep(), ordinal: 2, status: "pending" },
      ],
    };
    const action = nextForkUpdateAction(session);
    assert.strictEqual(action.type, "replay_step");
    if (action.type === "replay_step") {
      assert.strictEqual(action.step.ordinal, 2);
    }
  });
});
