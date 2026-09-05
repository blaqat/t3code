import type {
  AppRebuildArtifactState,
  EnvironmentId,
  ForkUpdateInventory,
  ForkUpdatePhase,
  ForkUpdateSession,
} from "@t3tools/contracts";
import { DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH } from "@t3tools/contracts/settings";

import { resolveAppRebuildCardAction } from "./chat/AppRebuildCard";

export function resolveForkUpdateUpstreamBranch(upstreamBranch: string | null | undefined): string {
  const trimmed = upstreamBranch?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH;
}

function normalizePathForCompare(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

export interface ForkUpdateProjectCandidate {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
}

/**
 * Prefer the project whose workspace is the server cwd (the running fork).
 * Fall back to the first project on the primary environment so Settings still
 * has a target when the cwd does not match a registered project exactly.
 */
export function resolveForkUpdateProject<T extends ForkUpdateProjectCandidate>(options: {
  readonly projects: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId | null;
  readonly serverCwd: string | null | undefined;
}): T | null {
  const { projects, environmentId, serverCwd } = options;
  if (projects.length === 0) return null;

  const searchPool =
    environmentId === null
      ? projects
      : projects.filter((project) => project.environmentId === environmentId);
  if (searchPool.length === 0) return null;

  const preferredRoot =
    typeof serverCwd === "string" && serverCwd.trim().length > 0
      ? normalizePathForCompare(serverCwd)
      : null;
  if (preferredRoot !== null) {
    const match = searchPool.find(
      (project) => normalizePathForCompare(project.workspaceRoot) === preferredRoot,
    );
    if (match) return match;
  }

  return searchPool[0] ?? null;
}

export function describeForkUpdateInventory(inventory: ForkUpdateInventory): string {
  if (!inventory.drift.replayable) {
    return "Manifest drift is blocking replay. Update fork-features.json, then check again.";
  }
  if (inventory.incomingCommitCount === 0) {
    return "Already up to date with the selected upstream branch.";
  }
  const count = inventory.incomingCommitCount;
  return `${count} upstream commit${count === 1 ? "" : "s"} available. Start an update to replay this fork.`;
}

const FORK_UPDATE_PHASE_LABELS: Record<ForkUpdatePhase, string> = {
  idle: "Waiting to start",
  fetching: "Fetching upstream",
  inventorying: "Inventorying retained features",
  blocked_on_drift: "Blocked on manifest drift",
  comparing: "Comparing with upstream",
  awaiting_decisions: "Waiting for collision decisions",
  preparing_worktree: "Preparing scratch worktree",
  replaying: "Replaying retained features",
  blocked_on_conflict: "Blocked on a replay conflict",
  validating: "Validating the replay",
  ready_to_finalize: "Ready to finalize",
  finalizing: "Finalizing the checkout",
  finalized: "Finalized",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function describeForkUpdateSession(session: ForkUpdateSession): string {
  const phase = FORK_UPDATE_PHASE_LABELS[session.phase];
  if (session.failure !== null) {
    return `${phase}. ${session.failure.message} ${session.failure.remediation}`;
  }
  const incoming = session.inventory?.incomingCommitCount;
  if (incoming !== undefined && incoming > 0 && session.phase === "awaiting_decisions") {
    return `${phase} for ${incoming} incoming commit${incoming === 1 ? "" : "s"}.`;
  }
  return phase;
}

export function canStartForkUpdateFromInventory(inventory: ForkUpdateInventory | null): boolean {
  return inventory !== null && inventory.drift.replayable && inventory.incomingCommitCount > 0;
}

export function getSettingsRebuildButtonLabel(state: AppRebuildArtifactState | null): string {
  const action = resolveAppRebuildCardAction(state);
  if (action === "install") return "Install";
  if (action === "relaunch") return "Relaunch";
  if (state?.status === "building") return "Building…";
  if (state?.status === "installing") return "Installing…";
  return "Rebuild";
}
