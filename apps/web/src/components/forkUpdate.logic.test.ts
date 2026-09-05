import {
  EnvironmentId,
  type ForkUpdateInventory,
  type ForkUpdateSession,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  canStartForkUpdateFromInventory,
  describeForkUpdateInventory,
  describeForkUpdateSession,
  getSettingsRebuildButtonLabel,
  resolveForkUpdateProject,
  resolveForkUpdateUpstreamBranch,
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
    expect(
      resolveForkUpdateProject({
        projects: [{ id: "other", environmentId, workspaceRoot: "/work/other" }, matched],
        environmentId,
        serverCwd: "/work/t3code",
      }),
    ).toEqual(matched);
  });

  it("falls back to the first project on the primary environment", () => {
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
    ).toEqual(first);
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
    expect(canStartForkUpdateFromInventory(inventory({ incomingCommitCount: 2 }))).toBe(true);
    expect(canStartForkUpdateFromInventory(inventory())).toBe(false);
  });

  it("describes an in-flight session and labels the rebuild button", () => {
    const session = {
      phase: "replaying",
      failure: null,
      inventory: inventory({ incomingCommitCount: 3 }),
    } as ForkUpdateSession;
    expect(describeForkUpdateSession(session)).toBe("Replaying retained features");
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
