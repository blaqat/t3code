import type { EnvironmentId, ForkUpdateState, ForkUpdateStatus } from "@t3tools/contracts";
import { DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH } from "@t3tools/contracts/settings";

export type ForkUpdatePillTone = "primary" | "success" | "error";

const MERGE_STAGE_FETCH = "Fetching upstream";
const MERGE_STAGE_MERGE_PREFIX = "Merging upstream/";

export function resolveForkUpdateUpstreamRef(upstreamBranch: string | null | undefined): string {
  const trimmed = upstreamBranch?.trim() ?? "";
  const branch = trimmed.length > 0 ? trimmed : DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH;
  return `upstream/${branch}`;
}

const DIRTY_TREE_MERGE_REFUSAL_RE =
  /would be overwritten by merge|commit your changes or stash them before you merge/i;

const UPSTREAM_MERGE_FAILURE_RE = /Merging upstream\/\S+ (failed|produced conflicts)/;

export function isForkUpdateInProgress(status: ForkUpdateStatus | null | undefined): boolean {
  return status === "merging" || status === "building";
}

export function getForkUpdatePillTone(
  status: ForkUpdateStatus,
  mergeConflict: boolean,
): ForkUpdatePillTone {
  if (mergeConflict || status === "error") return "error";
  if (status === "awaiting-close") return "success";
  return "primary";
}

/** Classic conflict: merge started and left unmerged paths (then aborted). */
export function isForkUpdateClassicMergeConflict(
  state: Pick<ForkUpdateState, "status" | "conflictedFiles"> | null | undefined,
): boolean {
  return state?.status === "error" && (state.conflictedFiles?.length ?? 0) > 0;
}

/**
 * Merge failure that an agent can help fix: classic conflicts, dirty-tree
 * refusal (no conflictedFiles), or other aborted merge of upstream/<branch>.
 * Excludes fetch/build failures.
 */
export function isForkUpdateMergeFixable(
  state: Pick<ForkUpdateState, "status" | "conflictedFiles" | "error"> | null | undefined,
): boolean {
  if (state?.status !== "error") return false;
  if (isForkUpdateClassicMergeConflict(state)) return true;
  const error = state.error ?? "";
  if (UPSTREAM_MERGE_FAILURE_RE.test(error)) return true;
  return DIRTY_TREE_MERGE_REFUSAL_RE.test(error);
}

export function isForkUpdateDirtyTreeMergeRefusal(
  state: Pick<ForkUpdateState, "status" | "conflictedFiles" | "error"> | null | undefined,
): boolean {
  if (state?.status !== "error") return false;
  if (isForkUpdateClassicMergeConflict(state)) return false;
  return DIRTY_TREE_MERGE_REFUSAL_RE.test(state.error ?? "");
}

function normalizePathForCompare(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

export interface ForkUpdateMergeFixProjectCandidate {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
}

/**
 * Prefer an exact workspaceRoot match for the updater's resolved checkout
 * (or, for older clients, the configured fork-update root / server cwd).
 * Only search the primary environment; never fall back to an arbitrary project.
 */
export function resolveForkUpdateMergeFixProject<
  T extends ForkUpdateMergeFixProjectCandidate,
>(options: {
  readonly projects: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId | null;
  readonly serverCwd: string | null | undefined;
  readonly forkUpdateRepoRoot: string | null | undefined;
}): T | null {
  const { projects, environmentId, serverCwd, forkUpdateRepoRoot } = options;
  if (projects.length === 0) return null;

  const preferredRoots = [forkUpdateRepoRoot, serverCwd]
    .filter((path): path is string => typeof path === "string" && path.trim().length > 0)
    .map((path) => normalizePathForCompare(path));
  if (preferredRoots.length === 0) return null;

  // Restrict to the primary environment when known. Do not fall back to other
  // environments — that is how merge-fix tasks previously opened the wrong project.
  const searchPool =
    environmentId === null
      ? projects
      : projects.filter((project) => project.environmentId === environmentId);
  if (searchPool.length === 0) return null;

  for (const root of preferredRoots) {
    const match = searchPool.find(
      (project) => normalizePathForCompare(project.workspaceRoot) === root,
    );
    if (match) return match;
  }

  return null;
}

export function getForkUpdateMergeFixUnavailableReason(options: {
  readonly environmentId: EnvironmentId | null;
  readonly project: ForkUpdateMergeFixProjectCandidate | null;
}): string | null {
  if (options.project !== null) return null;
  if (options.environmentId === null) {
    return "No connected environment is available to open a merge-fix task.";
  }
  return "No T3 Code project is available to open a merge-fix task.";
}

export interface ForkUpdateProgress {
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
}

export function getForkUpdateProgress(
  status: ForkUpdateStatus,
  stageLabel: string | undefined,
  includesMergePhase: boolean,
): ForkUpdateProgress | null {
  if (status !== "merging" && status !== "building") return null;

  const stepLabel =
    stageLabel ?? (status === "merging" ? "Merging upstream" : "Building desktop app");

  if (!includesMergePhase && status === "building") {
    return { currentStep: 1, totalSteps: 1, stepLabel };
  }

  const totalSteps = 3;
  if (status === "building") {
    return { currentStep: 3, totalSteps, stepLabel };
  }

  const mergeIndex = stepLabel.startsWith(MERGE_STAGE_FETCH)
    ? 0
    : stepLabel.startsWith(MERGE_STAGE_MERGE_PREFIX)
      ? 1
      : -1;
  const currentStep = mergeIndex >= 0 ? mergeIndex + 1 : 1;
  return { currentStep, totalSteps, stepLabel };
}

export function getForkUpdatePillLabel(state: ForkUpdateState): string {
  switch (state.status) {
    case "behind":
      return `Update available${state.behindCount > 0 ? ` (${state.behindCount})` : ""}`;
    case "awaiting-close":
      return "Relaunch";
    case "error":
      return "Update failed";
    default:
      return state.stageLabel ?? (state.status === "merging" ? "Merging…" : "Building…");
  }
}

export function getForkUpdatePillTooltip(state: ForkUpdateState): string {
  switch (state.status) {
    case "behind":
      return `Merge ${state.behindCount} upstream commit${state.behindCount === 1 ? "" : "s"} and build an update. Click the info button to preview changes.`;
    case "awaiting-close":
      return "Install the built update to /Applications/T3Code.app and relaunch";
    case "error":
      return "The fork update failed. Click to retry.";
    default:
      return getForkUpdatePillLabel(state);
  }
}

export const FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE =
  "Update built. Save your work, then confirm to install it to /Applications/T3Code.app and relaunch T3 Code.";

export function getForkUpdateRebuildButtonLabel(state: ForkUpdateState | null): string {
  if (state?.status === "awaiting-close") return "Relaunch";
  if (!state || !isForkUpdateInProgress(state.status)) return "Rebuild";
  return state.stageLabel ?? (state.status === "merging" ? "Merging…" : "Building…");
}

/** Toast payload when Settings Rebuild settles without success. Null for in-progress / success. */
export function getForkUpdateRebuildSettledFailureToast(
  state: ForkUpdateState,
): { title: string; description: string } | null {
  if (state.status === "error") {
    return {
      title: "Rebuild failed",
      description: state.error?.trim() || "An unexpected error occurred.",
    };
  }
  if (state.status === "idle" || state.status === "behind") {
    return {
      title: "Could not start rebuild",
      description:
        "No fork checkout is configured. Set the repo root in Settings → General, then try again.",
    };
  }
  return null;
}

/** Toast when rebuild/update build lands on awaiting-close (green Relaunch). */
export function getForkUpdateBuildCompleteToast(): { title: string; description: string } {
  return {
    title: "Build complete",
    description: "Click Relaunch to install and relaunch T3 Code.",
  };
}

export function formatForkUpdateProgressCaption(progress: ForkUpdateProgress): string {
  return `Step ${progress.currentStep} of ${progress.totalSteps}`;
}

export function getForkUpdateBehindPopoverTitle(state: ForkUpdateState): string {
  return `Upstream update (${state.behindCount} commit${state.behindCount === 1 ? "" : "s"})`;
}

export function getForkUpdateBehindPopoverSubtitle(
  state: ForkUpdateState,
  upstreamBranch?: string | null,
): string {
  if (state.branch.trim().length > 0) {
    return `Your branch: ${state.branch}`;
  }
  return `Merge ${resolveForkUpdateUpstreamRef(upstreamBranch)} and rebuild the desktop app`;
}
