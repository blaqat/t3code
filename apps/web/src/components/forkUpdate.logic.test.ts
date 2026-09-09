import {
  EnvironmentId,
  ForkFeatureId,
  type ForkUpdateInventory,
  type ForkUpdateSession,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  canStartForkUpdateFromInventory,
  canStartNewForkUpdate,
  describeForkUpdateCheck,
  describeForkUpdateInventory,
  describeForkUpdateSession,
  getSettingsRebuildButtonLabel,
  isActiveForkUpdateSession,
  resolveForkUpdateProject,
  resolveForkUpdateUpstreamBranch,
  unresolvedForkUpdateCollisions,
} from "./forkUpdate.logic";

const environmentId = EnvironmentId.make("env-1");

function inventory(overrides: Partial<ForkUpdateInventory> = {}): ForkUpdateInventory {
  return {
    baselineCommit: "a".repeat(40) as ForkUpdateInventory["baselineCommit"],
    upstreamCommit: "b".repeat(40) as ForkUpdateInventory["upstreamCommit"],
    incomingCommitCount: 0,
    features: [],
    drift: { entries: [], replayable: true },
    ...overrides,
  };
}

describe("forkUpdate.logic", () => {
  it("defaults an empty upstream branch to main", () => {
    expect(resolveForkUpdateUpstreamBranch(undefined)).toBe("main");
    expect(resolveForkUpdateUpstreamBranch("")).toBe("main");
    expect(resolveForkUpdateUpstreamBranch("  feature/try-me  ")).toBe("feature/try-me");
  });

  it("prefers the project whose workspace matches the server cwd", () => {
    const matched = {
      id: "t3code",
      environmentId,
      workspaceRoot: "/work/t3code",
    };
    const other = { id: "other", environmentId, workspaceRoot: "/work/other" };
    expect(
      resolveForkUpdateProject({
        projects: [other, matched],
        environmentId,
        serverCwd: "/work/t3code",
      }),
    ).toEqual({ matched, hint: matched });
  });

  it("does not treat the oldest project as the fork when cwd does not match", () => {
    const first = {
      id: "first",
      environmentId,
      workspaceRoot: "/work/first",
    };
    expect(
      resolveForkUpdateProject({
        projects: [first, { id: "other", environmentId, workspaceRoot: "/work/other" }],
        environmentId,
        serverCwd: "/unrelated",
      }),
    ).toEqual({ matched: null, hint: first });
  });

  it("describes inventory and gates starting an update", () => {
    expect(describeForkUpdateInventory(inventory())).toContain("Already up to date");
    expect(describeForkUpdateInventory(inventory({ incomingCommitCount: 1 }))).toBe(
      "1 upstream commit available. Start an update to replay this fork.",
    );
    expect(
      describeForkUpdateInventory(
        inventory({ incomingCommitCount: 4, drift: { entries: [], replayable: false } }),
      ),
    ).toContain("Manifest drift");
    expect(
      describeForkUpdateInventory(
        inventory({
          incomingCommitCount: 4,
          drift: {
            replayable: false,
            entries: [{ type: "unowned_path", path: "apps/web/package.json" }],
          },
        }),
      ),
    ).toContain("unowned path apps/web/package.json");
    expect(
      describeForkUpdateInventory(
        inventory({
          incomingCommitCount: 4,
          drift: {
            replayable: false,
            entries: [
              {
                type: "broad_stable_claim",
                featureId: ForkFeatureId.make("orchestration-v2-engine"),
                path: "apps/server/src",
              },
            ],
          },
        }),
      ),
    ).toContain("whole-tree path apps/server/src");
    expect(canStartForkUpdateFromInventory(inventory({ incomingCommitCount: 2 }))).toBe(true);
    expect(canStartForkUpdateFromInventory(inventory())).toBe(false);
    const active = {
      phase: "awaiting_decisions",
      collisions: [],
      decisions: [],
    } as unknown as ForkUpdateSession;
    expect(isActiveForkUpdateSession(active)).toBe(true);
    expect(isActiveForkUpdateSession({ ...active, phase: "cancelled" })).toBe(false);
    expect(canStartNewForkUpdate(inventory({ incomingCommitCount: 2 }), active)).toBe(false);
    expect(canStartNewForkUpdate(inventory({ incomingCommitCount: 2 }), null)).toBe(true);
    expect(
      unresolvedForkUpdateCollisions({
        ...active,
        collisions: [
          {
            featureId: "fork-app-updater",
            kind: "overlapping",
            paths: ["apps/server/src/forkUpdate/ForkUpdateService.ts"],
            upstreamCommits: [],
            detail: "overlap",
          },
        ],
        decisions: [{ featureId: "fork-app-updater", resolution: "replay" }],
      } as unknown as ForkUpdateSession),
    ).toEqual([]);
  });

  it("describes an in-flight session and labels the rebuild button", () => {
    const session = {
      phase: "replaying",
      failure: null,
      inventory: inventory({ incomingCommitCount: 3 }),
    } as unknown as ForkUpdateSession;
    expect(describeForkUpdateSession(session)).toBe("Replaying retained features");
    expect(describeForkUpdateCheck(inventory({ incomingCommitCount: 700 }), session)).toBe(
      "Replaying retained features",
    );
    expect(describeForkUpdateCheck(inventory({ incomingCommitCount: 700 }), null)).toContain(
      "700 upstream commits",
    );
    const idleRebuild = {
      status: "idle" as const,
      repoRoot: null,
      artifactPath: null,
      message: null,
      logTail: [],
      startedAt: null,
      completedAt: null,
    };
    expect(getSettingsRebuildButtonLabel(null)).toBe("Rebuild");
    expect(getSettingsRebuildButtonLabel({ ...idleRebuild, status: "building" })).toBe("Building…");
    expect(getSettingsRebuildButtonLabel({ ...idleRebuild, status: "awaiting-relaunch" })).toBe(
      "Relaunch",
    );
  });
});
