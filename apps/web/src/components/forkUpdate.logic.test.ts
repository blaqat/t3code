import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentId } from "@t3tools/contracts";

import {
  formatForkUpdateProgressCaption,
  FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE,
  getForkUpdateBehindPopoverSubtitle,
  getForkUpdateBehindPopoverTitle,
  getForkUpdateBuildCompleteToast,
  getForkUpdateMergeFixUnavailableReason,
  getForkUpdatePillLabel,
  getForkUpdatePillTone,
  getForkUpdatePillTooltip,
  getForkUpdateProgress,
  getForkUpdateRebuildButtonLabel,
  getForkUpdateRebuildSettledFailureToast,
  isForkUpdateClassicMergeConflict,
  isForkUpdateDirtyTreeMergeRefusal,
  isForkUpdateInProgress,
  isForkUpdateMergeFixable,
  resolveForkUpdateMergeFixProject,
  resolveForkUpdateUpstreamRef,
} from "./forkUpdate.logic";

const ENV_A = "env-a" as EnvironmentId;
const ENV_B = "env-b" as EnvironmentId;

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

  it("treats classic conflicts and dirty-tree refusals as merge-fixable", () => {
    expect(
      isForkUpdateClassicMergeConflict({
        status: "error",
        conflictedFiles: ["app.txt"],
      }),
    ).toBe(true);
    expect(
      isForkUpdateMergeFixable({
        status: "error",
        conflictedFiles: ["app.txt"],
      }),
    ).toBe(true);
    expect(
      isForkUpdateMergeFixable({
        status: "error",
        error: [
          "Merging upstream/main failed.",
          "",
          "error: Your local changes to the following files would be overwritten by merge:",
          "\tapp.txt",
          "Please commit your changes or stash them before you merge.",
        ].join("\n"),
      }),
    ).toBe(true);
    expect(
      isForkUpdateDirtyTreeMergeRefusal({
        status: "error",
        error:
          "Merging upstream/main failed.\n\nerror: Your local changes would be overwritten by merge",
      }),
    ).toBe(true);
    expect(
      isForkUpdateMergeFixable({
        status: "error",
        error: "Merging upstream/feature/try-me produced conflicts in 1 file(s): app.txt",
      }),
    ).toBe(true);
    expect(
      isForkUpdateMergeFixable({
        status: "error",
        error: "Desktop app build failed (exit code 1).",
      }),
    ).toBe(false);
    expect(
      isForkUpdateMergeFixable({
        status: "error",
        error: "Failed to fetch upstream.",
      }),
    ).toBe(false);
  });

  it("resolves merge-fix projects by exact checkout root only", () => {
    const projects = [
      {
        id: "other",
        environmentId: ENV_A,
        workspaceRoot: "/work/other",
      },
      {
        id: "fork",
        environmentId: ENV_A,
        workspaceRoot: "/work/t3code/",
      },
      {
        id: "remote",
        environmentId: ENV_B,
        workspaceRoot: "/work/t3code",
      },
    ];

    expect(
      resolveForkUpdateMergeFixProject({
        projects,
        environmentId: ENV_A,
        serverCwd: "/tmp/server",
        forkUpdateRepoRoot: "/work/t3code",
      })?.id,
    ).toBe("fork");

    expect(
      resolveForkUpdateMergeFixProject({
        projects,
        environmentId: ENV_A,
        serverCwd: "/work/other",
        forkUpdateRepoRoot: undefined,
      })?.id,
    ).toBe("other");

    // Unrelated roots must not fall back to the first project.
    expect(
      resolveForkUpdateMergeFixProject({
        projects,
        environmentId: ENV_A,
        serverCwd: "/tmp/unrelated",
        forkUpdateRepoRoot: undefined,
      }),
    ).toBeNull();

    // No roots and no environment still must not pick an arbitrary project.
    expect(
      resolveForkUpdateMergeFixProject({
        projects,
        environmentId: null,
        serverCwd: undefined,
        forkUpdateRepoRoot: undefined,
      }),
    ).toBeNull();

    // Prefer the primary environment over a same-path remote project.
    expect(
      resolveForkUpdateMergeFixProject({
        projects,
        environmentId: ENV_A,
        serverCwd: undefined,
        forkUpdateRepoRoot: "/work/t3code",
      })?.id,
    ).toBe("fork");

    // Never select a project from another environment when the primary has no match.
    expect(
      resolveForkUpdateMergeFixProject({
        projects: [
          {
            id: "remote-only",
            environmentId: ENV_B,
            workspaceRoot: "/work/t3code",
          },
        ],
        environmentId: ENV_A,
        serverCwd: undefined,
        forkUpdateRepoRoot: "/work/t3code",
      }),
    ).toBeNull();

    expect(
      resolveForkUpdateMergeFixProject({
        projects: [],
        environmentId: ENV_A,
        serverCwd: "/work/t3code",
        forkUpdateRepoRoot: "/work/t3code",
      }),
    ).toBeNull();
  });

  it("explains why the merge-fix CTA cannot open a task", () => {
    expect(
      getForkUpdateMergeFixUnavailableReason({
        environmentId: ENV_A,
        project: {
          id: "fork",
          environmentId: ENV_A,
          workspaceRoot: "/work/t3code",
        },
      }),
    ).toBeNull();
    expect(
      getForkUpdateMergeFixUnavailableReason({
        environmentId: null,
        project: null,
      }),
    ).toContain("environment");
    expect(
      getForkUpdateMergeFixUnavailableReason({
        environmentId: ENV_A,
        project: null,
      }),
    ).toContain("project");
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
    expect(getForkUpdateProgress("merging", "Merging upstream/feature/try-me", true)).toEqual({
      currentStep: 2,
      totalSteps: 3,
      stepLabel: "Merging upstream/feature/try-me",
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
    ).toBe("Relaunch");
    expect(
      getForkUpdatePillTooltip({
        status: "behind",
        behindCount: 3,
        branch: "feat/local-branch",
      }),
    ).toBe(
      "Merge 3 upstream commits and build an update. Click the info button to preview changes.",
    );
    expect(
      getForkUpdatePillTooltip({
        status: "awaiting-close",
        behindCount: 0,
        branch: "main",
      }),
    ).toContain("relaunch");
    expect(
      getForkUpdateRebuildButtonLabel({
        status: "awaiting-close",
        behindCount: 0,
        branch: "main",
      }),
    ).toBe("Relaunch");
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
    expect(getForkUpdateBuildCompleteToast()).toEqual({
      title: "Build complete",
      description: "Click Relaunch to install and relaunch T3 Code.",
    });
    expect(FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE).toContain("relaunch");
  });

  it("formats behind-state popover title and subtitle", () => {
    expect(
      getForkUpdateBehindPopoverTitle({
        status: "behind",
        behindCount: 1,
        branch: "main",
      }),
    ).toBe("Upstream update (1 commit)");
    expect(
      getForkUpdateBehindPopoverSubtitle({
        status: "behind",
        behindCount: 3,
        branch: "feat/local-branch",
      }),
    ).toBe("Your branch: feat/local-branch");
    expect(
      getForkUpdateBehindPopoverSubtitle({
        status: "behind",
        behindCount: 3,
        branch: "",
      }),
    ).toContain("Merge upstream/main");
    expect(
      getForkUpdateBehindPopoverSubtitle(
        {
          status: "behind",
          behindCount: 3,
          branch: "",
        },
        "feature/try-me",
      ),
    ).toContain("Merge upstream/feature/try-me");
  });

  it("resolves the upstream ref from the configured branch", () => {
    expect(resolveForkUpdateUpstreamRef(undefined)).toBe("upstream/main");
    expect(resolveForkUpdateUpstreamRef("")).toBe("upstream/main");
    expect(resolveForkUpdateUpstreamRef("  feature/try-me  ")).toBe("upstream/feature/try-me");
  });

  it("describes Settings Rebuild settled failures for toasts", () => {
    expect(
      getForkUpdateRebuildSettledFailureToast({
        status: "error",
        behindCount: 0,
        branch: "main",
        error: "Desktop app build failed (exit code -1).",
      }),
    ).toEqual({
      title: "Rebuild failed",
      description: "Desktop app build failed (exit code -1).",
    });
    expect(
      getForkUpdateRebuildSettledFailureToast({
        status: "idle",
        behindCount: 0,
        branch: "",
      }),
    ).toEqual({
      title: "Could not start rebuild",
      description:
        "No fork checkout is configured. Set the repo root in Settings → General, then try again.",
    });
    expect(
      getForkUpdateRebuildSettledFailureToast({
        status: "awaiting-close",
        behindCount: 0,
        branch: "main",
      }),
    ).toBeNull();
    expect(
      getForkUpdateRebuildSettledFailureToast({
        status: "building",
        behindCount: 0,
        branch: "main",
        stageLabel: "Building desktop app",
      }),
    ).toBeNull();
  });
});
