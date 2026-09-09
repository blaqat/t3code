import type {
  AppRebuildArtifactState,
  EnvironmentId,
  ForkManifestDriftEntry,
  ForkUpdateCollision,
  ForkUpdateInventory,
  ForkUpdatePhase,
  ForkUpdateSession,
} from "@t3tools/contracts";
import { FORK_UPDATE_TERMINAL_PHASES } from "@t3tools/contracts";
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
 * Settings is not bound to the open thread. Prefer a project whose workspace
 * is the server cwd. Packaged desktop cwd is the user's home, so that match
 * usually fails — do not fall through to the oldest project (that is how a
 * daisyjs checkout got inventoried). The RPC still needs some projectId; the
 * server then selects the checkout that actually has fork-features.json.
 */
export function resolveForkUpdateProject<T extends ForkUpdateProjectCandidate>(options: {
  readonly projects: ReadonlyArray<T>;
  readonly environmentId: EnvironmentId | null;
  readonly serverCwd: string | null | undefined;
}): { readonly matched: T | null; readonly hint: T | null } {
  const { projects, environmentId, serverCwd } = options;
  if (projects.length === 0) return { matched: null, hint: null };

  const searchPool =
    environmentId === null
      ? projects
      : projects.filter((project) => project.environmentId === environmentId);
  if (searchPool.length === 0) return { matched: null, hint: null };

  const preferredRoot =
    typeof serverCwd === "string" && serverCwd.trim().length > 0
      ? normalizePathForCompare(serverCwd)
      : null;
  const matched =
    preferredRoot === null
      ? null
      : (searchPool.find(
          (project) => normalizePathForCompare(project.workspaceRoot) === preferredRoot,
        ) ?? null);

  return { matched, hint: matched ?? searchPool[0] ?? null };
}

function describeDriftEntry(entry: ForkManifestDriftEntry): string {
  switch (entry.type) {
    case "unowned_path":
      return `unowned path ${entry.path}`;
    case "empty_feature":
      return `empty feature ${entry.featureId}`;
    case "path_owned_twice":
      return `${entry.path} owned by ${entry.featureIds.join(" and ")}`;
    case "undeclared_commit":
      return `undeclared commit ${entry.subject}`;
    case "missing_commit":
      return `missing commit ${entry.sha.slice(0, 12)} in ${entry.featureId}`;
    case "stale_baseline":
      return "stale baseline";
    case "unknown_dependency":
      return `${entry.featureId} depends on unknown ${entry.dependsOn}`;
    case "dependency_cycle":
      return "dependency cycle";
    case "missing_patch":
      return `missing patch ${entry.path}`;
    case "broad_stable_claim":
      return `${entry.featureId} claims whole-tree path ${entry.path}`;
  }
}

export function describeForkUpdateCheck(
  inventory: ForkUpdateInventory | null,
  session: ForkUpdateSession | null,
): string | null {
  if (isActiveForkUpdateSession(session)) {
    return describeForkUpdateSession(session);
  }
  if (inventory !== null) {
    return describeForkUpdateInventory(inventory);
  }
  if (session !== null) {
    return describeForkUpdateSession(session);
  }
  return null;
}

export function describeForkUpdateInventory(inventory: ForkUpdateInventory): string {
  if (!inventory.drift.replayable) {
    const details = inventory.drift.entries.map(describeDriftEntry);
    if (details.length === 0) {
      return "Manifest drift is blocking replay. Update fork-features.json, then check again.";
    }
    return `Manifest drift is blocking replay: ${details.join("; ")}. Update fork-features.json, then check again.`;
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
  awaiting_decisions: "Waiting for answers in the update thread",
  preparing_worktree: "Preparing scratch worktree",
  replaying: "Replaying retained features",
  blocked_on_conflict: "Blocked on a replay conflict",
  validating: "Validating the replay",
  ready_to_finalize: "Ready to apply the update to the live checkout",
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

export function isActiveForkUpdateSession(
  session: ForkUpdateSession | null,
): session is ForkUpdateSession {
  return (
    session !== null &&
    !(FORK_UPDATE_TERMINAL_PHASES as ReadonlyArray<ForkUpdatePhase>).includes(session.phase)
  );
}

/** A new replay only starts when nothing is already in flight for this checkout. */
export function canStartNewForkUpdate(
  inventory: ForkUpdateInventory | null,
  session: ForkUpdateSession | null,
): boolean {
  return canStartForkUpdateFromInventory(inventory) && !isActiveForkUpdateSession(session);
}

export function unresolvedForkUpdateCollisions(
  session: ForkUpdateSession | null,
): ReadonlyArray<ForkUpdateCollision> {
  if (session === null) return [];
  const answered = new Set(session.decisions.map((decision) => decision.featureId));
  return session.collisions.filter((collision) => !answered.has(collision.featureId));
}

export function getSettingsRebuildButtonLabel(state: AppRebuildArtifactState | null): string {
  const action = resolveAppRebuildCardAction(state);
  if (action === "install") return "Install";
  if (action === "relaunch") return "Relaunch";
  if (state?.status === "building") return "Building…";
  if (state?.status === "installing") return "Installing…";
  return "Rebuild";
}
