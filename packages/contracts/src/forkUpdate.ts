import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

/**
 * The fork updater rebuilds this fork on top of a newer upstream by replaying
 * the fork's own feature commits into a scratch worktree. Nothing in the live
 * checkout is mutated until the user explicitly finalizes, so a failed or
 * abandoned update always leaves a working app behind.
 */

/** Path of the checked-in manifest, relative to the workspace root. */
export const FORK_FEATURE_MANIFEST_PATH = "fork-features.json";

export const ForkFeatureId = TrimmedNonEmptyString.pipe(Schema.brand("ForkFeatureId"));
export type ForkFeatureId = typeof ForkFeatureId.Type;

export const ForkUpdateSessionId = TrimmedNonEmptyString.pipe(Schema.brand("ForkUpdateSessionId"));
export type ForkUpdateSessionId = typeof ForkUpdateSessionId.Type;

/** Full 40-character object name; short shas are ambiguous across rewrites. */
export const GitCommitSha = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{40}$/, { title: "GitCommitSha" }),
);
export type GitCommitSha = typeof GitCommitSha.Type;

/**
 * Only `stable` features are inventoried for replay and asked about when
 * upstream overlaps them. The manifest lists product features only.
 * `experimental` and `abandoned` mark a listed feature that should not
 * replay. Unlisted fork-only paths are left behind on purpose.
 */
export const ForkFeatureStability = Schema.Literals(["stable", "experimental", "abandoned"]);
export type ForkFeatureStability = typeof ForkFeatureStability.Type;

/**
 * How the feature's changes are reproduced on a new upstream base.
 *
 * `derived` is the normal case and the reason the manifest stays short: the
 * feature declares the paths it owns and the updater asks git which commits in
 * `baseline..HEAD` touched them. Hand-listing hundreds of shas would rot on the
 * first rebase, whereas path ownership survives one.
 *
 * `commits` pins an explicit list when derived ownership would pull in the
 * wrong history. Shared files may be listed on every feature that changes
 * them; replay cherry-picks each commit once. `patch` exists for features
 * whose history was squashed away and can only be reapplied as a diff.
 */
export const ForkFeatureSource = Schema.Union([
  Schema.Struct({ type: Schema.Literal("derived") }),
  Schema.Struct({
    type: Schema.Literal("commits"),
    commits: Schema.Array(
      Schema.Struct({
        sha: GitCommitSha,
        subject: TrimmedNonEmptyString,
      }),
    ).check(Schema.isNonEmpty()),
  }),
  Schema.Struct({
    type: Schema.Literal("patch"),
    /** Repo-relative path to a `git apply`-compatible patch. */
    path: TrimmedNonEmptyString,
  }),
]);
export type ForkFeatureSource = typeof ForkFeatureSource.Type;

export const ForkFeature = Schema.Struct({
  id: ForkFeatureId,
  title: TrimmedNonEmptyString,
  summary: TrimmedNonEmptyString,
  stability: ForkFeatureStability,
  /**
   * Repo-relative path prefixes the feature owns. Drift detection treats a
   * changed file as claimed when any prefix matches, and collision detection
   * compares these against upstream's own changes. A file two features both
   * change should be listed on both; longest prefix still wins over a shorter
   * claim. Stable features must claim a product surface (a file or a feature
   * directory), not a whole app or package tree. Unlisted paths are not
   * replayed and are not drift.
   */
  paths: Schema.Array(TrimmedNonEmptyString).check(Schema.isNonEmpty()),
  source: ForkFeatureSource,
  /** Features that must replay first; used to order the replay steps. */
  dependsOn: Schema.Array(ForkFeatureId),
});
export type ForkFeature = typeof ForkFeature.Type;

export const ForkFeatureManifest = Schema.Struct({
  version: PositiveInt,
  upstream: Schema.Struct({
    remote: TrimmedNonEmptyString,
    branch: TrimmedNonEmptyString,
  }),
  /**
   * Upstream commit the fork last rebuilt from. Every fork-owned commit is
   * derived as "reachable from HEAD but not from this commit", which is what
   * makes the manifest checkable against git instead of hand-maintained.
   */
  baseline: Schema.Struct({
    upstreamCommit: GitCommitSha,
    recordedAt: TrimmedNonEmptyString,
  }),
  features: Schema.Array(ForkFeature),
});
export type ForkFeatureManifest = typeof ForkFeatureManifest.Type;

/**
 * Every way the checked-in manifest can disagree with what git actually
 * contains. Each entry names the fix, because the updater refuses to replay
 * against a manifest it cannot trust.
 */
export const ForkManifestDriftEntry = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("undeclared_commit"),
    sha: GitCommitSha,
    subject: TrimmedNonEmptyString,
    paths: Schema.Array(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: Schema.Literal("missing_commit"),
    featureId: ForkFeatureId,
    sha: GitCommitSha,
  }),
  Schema.Struct({
    type: Schema.Literal("unowned_path"),
    path: TrimmedNonEmptyString,
  }),
  /** Retained for older inventories; co-ownership is no longer drift. */
  Schema.Struct({
    type: Schema.Literal("path_owned_twice"),
    path: TrimmedNonEmptyString,
    featureIds: Schema.Array(ForkFeatureId),
  }),
  Schema.Struct({
    type: Schema.Literal("stale_baseline"),
    baselineCommit: GitCommitSha,
    detail: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("unknown_dependency"),
    featureId: ForkFeatureId,
    dependsOn: ForkFeatureId,
  }),
  Schema.Struct({
    type: Schema.Literal("dependency_cycle"),
    featureIds: Schema.Array(ForkFeatureId),
  }),
  Schema.Struct({
    type: Schema.Literal("missing_patch"),
    featureId: ForkFeatureId,
    path: TrimmedNonEmptyString,
  }),
  /** A retained feature claims paths that no fork commit ever touched. */
  Schema.Struct({
    type: Schema.Literal("empty_feature"),
    featureId: ForkFeatureId,
  }),
  /**
   * A retained feature claims a whole app/package/docs tree. Those buckets
   * exist for path accounting; marking them stable makes every upstream edit
   * under that tree look like a product-feature collision.
   */
  Schema.Struct({
    type: Schema.Literal("broad_stable_claim"),
    featureId: ForkFeatureId,
    path: TrimmedNonEmptyString,
  }),
]);
export type ForkManifestDriftEntry = typeof ForkManifestDriftEntry.Type;

export const ForkManifestDrift = Schema.Struct({
  entries: Schema.Array(ForkManifestDriftEntry),
  /** False when any entry would make replay produce a different fork. */
  replayable: Schema.Boolean,
});
export type ForkManifestDrift = typeof ForkManifestDrift.Type;

export const ForkFeatureInventoryEntry = Schema.Struct({
  featureId: ForkFeatureId,
  title: TrimmedNonEmptyString,
  stability: ForkFeatureStability,
  retained: Schema.Boolean,
  commitCount: NonNegativeInt,
  paths: Schema.Array(TrimmedNonEmptyString),
});
export type ForkFeatureInventoryEntry = typeof ForkFeatureInventoryEntry.Type;

export const ForkUpdateInventory = Schema.Struct({
  baselineCommit: GitCommitSha,
  upstreamCommit: GitCommitSha,
  /** Upstream commits this update would bring in. */
  incomingCommitCount: NonNegativeInt,
  features: Schema.Array(ForkFeatureInventoryEntry),
  drift: ForkManifestDrift,
});
export type ForkUpdateInventory = typeof ForkUpdateInventory.Type;

/**
 * Upstream touched something a retained feature owns. `analogous` means
 * upstream shipped its own version of the feature (the fork copy may now be
 * redundant); `overlapping` means upstream edited files the feature also
 * edits and the replay will probably conflict.
 */
export const ForkUpdateCollisionKind = Schema.Literals(["analogous", "overlapping"]);
export type ForkUpdateCollisionKind = typeof ForkUpdateCollisionKind.Type;

export const ForkUpdateCollision = Schema.Struct({
  featureId: ForkFeatureId,
  kind: ForkUpdateCollisionKind,
  paths: Schema.Array(TrimmedNonEmptyString),
  upstreamCommits: Schema.Array(
    Schema.Struct({ sha: GitCommitSha, subject: TrimmedNonEmptyString }),
  ),
  /** Human-readable reason surfaced verbatim in the update thread. */
  detail: TrimmedNonEmptyString,
});
export type ForkUpdateCollision = typeof ForkUpdateCollision.Type;

/**
 * The user's answer for one collision. `replay` keeps the fork version,
 * `drop` accepts upstream's, `assist` hands the conflict to the agent in the
 * update thread.
 */
export const ForkUpdateCollisionResolution = Schema.Literals(["replay", "drop", "assist"]);
export type ForkUpdateCollisionResolution = typeof ForkUpdateCollisionResolution.Type;

export const ForkUpdateCollisionDecision = Schema.Struct({
  featureId: ForkFeatureId,
  resolution: ForkUpdateCollisionResolution,
  note: Schema.optional(TrimmedNonEmptyString),
});
export type ForkUpdateCollisionDecision = typeof ForkUpdateCollisionDecision.Type;

export const ForkUpdateReplayStepStatus = Schema.Literals([
  "pending",
  "running",
  "applied",
  "skipped",
  "conflicted",
  "failed",
]);
export type ForkUpdateReplayStepStatus = typeof ForkUpdateReplayStepStatus.Type;

/**
 * One independently retryable unit of replay. Steps are ordered but each
 * carries everything needed to rerun it alone, so a conflict in the middle
 * does not force restarting the whole update.
 */
export const ForkUpdateReplayStep = Schema.Struct({
  ordinal: PositiveInt,
  featureId: ForkFeatureId,
  operation: Schema.Union([
    Schema.Struct({ type: Schema.Literal("cherry_pick"), sha: GitCommitSha }),
    Schema.Struct({ type: Schema.Literal("apply_patch"), path: TrimmedNonEmptyString }),
  ]),
  label: TrimmedNonEmptyString,
  status: ForkUpdateReplayStepStatus,
  conflictedPaths: Schema.Array(TrimmedNonEmptyString),
  detail: Schema.NullOr(TrimmedNonEmptyString),
});
export type ForkUpdateReplayStep = typeof ForkUpdateReplayStep.Type;

/**
 * Phases of the updater. `awaiting_decisions` and `awaiting_finalize` are the
 * two points where the flow parks on the user; every other phase is either
 * work in progress or terminal.
 */
export const ForkUpdatePhase = Schema.Literals([
  "idle",
  "fetching",
  "inventorying",
  "blocked_on_drift",
  "comparing",
  "awaiting_decisions",
  "preparing_worktree",
  "replaying",
  "blocked_on_conflict",
  "validating",
  "ready_to_finalize",
  "finalizing",
  "finalized",
  "failed",
  "cancelled",
]);
export type ForkUpdatePhase = typeof ForkUpdatePhase.Type;

/** Terminal phases never transition again; the session is kept for history. */
export const FORK_UPDATE_TERMINAL_PHASES = [
  "finalized",
  "failed",
  "cancelled",
] as const satisfies ReadonlyArray<ForkUpdatePhase>;

/**
 * A failure the user can act on. `remediation` is required: the updater never
 * reports a dead end it cannot suggest a next step for.
 */
export const ForkUpdateFailure = Schema.Struct({
  code: Schema.Literals([
    "fetch_failed",
    "manifest_missing",
    "manifest_invalid",
    "manifest_drift",
    "worktree_failed",
    "replay_failed",
    "validation_failed",
    "finalize_failed",
    "internal_error",
  ]),
  message: TrimmedNonEmptyString,
  remediation: TrimmedNonEmptyString,
  /** Steps whose conflicts caused this failure, when replay is at fault. */
  stepOrdinals: Schema.Array(PositiveInt),
});
export type ForkUpdateFailure = typeof ForkUpdateFailure.Type;

export const ForkUpdateValidationCheck = Schema.Struct({
  name: TrimmedNonEmptyString,
  command: TrimmedNonEmptyString,
  status: Schema.Literals(["pending", "running", "passed", "failed"]),
  detail: Schema.NullOr(TrimmedNonEmptyString),
});
export type ForkUpdateValidationCheck = typeof ForkUpdateValidationCheck.Type;

/**
 * The complete recoverable state of one update attempt. Persisted after every
 * transition so a server restart resumes rather than restarts, and so the
 * scratch worktree is never orphaned without a record of what it holds.
 */
export const ForkUpdateSession = Schema.Struct({
  id: ForkUpdateSessionId,
  projectId: ProjectId,
  repoRoot: TrimmedNonEmptyString,
  phase: ForkUpdatePhase,
  upstream: Schema.Struct({
    remote: TrimmedNonEmptyString,
    branch: TrimmedNonEmptyString,
  }),
  inventory: Schema.NullOr(ForkUpdateInventory),
  collisions: Schema.Array(ForkUpdateCollision),
  decisions: Schema.Array(ForkUpdateCollisionDecision),
  steps: Schema.Array(ForkUpdateReplayStep),
  checks: Schema.Array(ForkUpdateValidationCheck),
  /** Scratch worktree; null until `preparing_worktree` succeeds. */
  scratchWorktreePath: Schema.NullOr(TrimmedNonEmptyString),
  scratchBranch: Schema.NullOr(TrimmedNonEmptyString),
  /** Orchestration-v2 thread where collisions are discussed and resolved. */
  updateThreadId: Schema.NullOr(ThreadId),
  /**
   * Model the update thread was opened with. Null means the server should
   * fall back to the project default. Older sessions decode as null.
   */
  threadModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  failure: Schema.NullOr(ForkUpdateFailure),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type ForkUpdateSession = typeof ForkUpdateSession.Type;

export const ForkUpdateSessionJson = ForkUpdateSession.mapFields((fields) => ({
  ...fields,
  createdAt: Schema.DateTimeUtcFromString,
  updatedAt: Schema.DateTimeUtcFromString,
}));
export type ForkUpdateSessionJson = typeof ForkUpdateSessionJson.Type;

/**
 * RPC payloads. Analysis and orchestration live on the server; the client only
 * starts, answers, finalizes, and reads.
 */
export const ForkUpdateStartInput = Schema.Struct({
  projectId: ProjectId,
  /** Overrides the manifest's upstream when the user retargets a branch. */
  upstreamBranch: Schema.optional(TrimmedNonEmptyString),
  /** Thread model chosen in Settings (fast vs capable). */
  modelSelection: Schema.optional(ModelSelection),
});
export type ForkUpdateStartInput = typeof ForkUpdateStartInput.Type;

export const ForkUpdateSessionResult = Schema.Struct({
  session: ForkUpdateSession,
});
export type ForkUpdateSessionResult = typeof ForkUpdateSessionResult.Type;

export const ForkUpdateGetSessionInput = Schema.Struct({
  sessionId: Schema.optional(ForkUpdateSessionId),
  projectId: Schema.optional(ProjectId),
});
export type ForkUpdateGetSessionInput = typeof ForkUpdateGetSessionInput.Type;

export const ForkUpdateGetSessionResult = Schema.Struct({
  session: Schema.NullOr(ForkUpdateSession),
});
export type ForkUpdateGetSessionResult = typeof ForkUpdateGetSessionResult.Type;

export const ForkUpdateResolveCollisionsInput = Schema.Struct({
  sessionId: ForkUpdateSessionId,
  decisions: Schema.Array(ForkUpdateCollisionDecision).check(Schema.isNonEmpty()),
});
export type ForkUpdateResolveCollisionsInput = typeof ForkUpdateResolveCollisionsInput.Type;

export const ForkUpdateRetryStepInput = Schema.Struct({
  sessionId: ForkUpdateSessionId,
  stepOrdinal: PositiveInt,
});
export type ForkUpdateRetryStepInput = typeof ForkUpdateRetryStepInput.Type;

export const ForkUpdateFinalizeInput = Schema.Struct({
  sessionId: ForkUpdateSessionId,
  /**
   * Explicit acknowledgement that the live checkout may now be mutated. The
   * server refuses to finalize without it, which is the guarantee that no
   * earlier phase can touch the running app.
   */
  confirmMutateCheckout: Schema.Literal(true),
});
export type ForkUpdateFinalizeInput = typeof ForkUpdateFinalizeInput.Type;

export const ForkUpdateCancelInput = Schema.Struct({
  sessionId: ForkUpdateSessionId,
  /** Leave the scratch worktree in place for manual inspection. */
  keepScratchWorktree: Schema.optional(Schema.Boolean),
});
export type ForkUpdateCancelInput = typeof ForkUpdateCancelInput.Type;

export const ForkUpdateCheckManifestInput = Schema.Struct({
  projectId: ProjectId,
  /** Overrides the manifest's upstream when the user retargets a branch. */
  upstreamBranch: Schema.optional(TrimmedNonEmptyString),
  /**
   * Fetch the remote-tracking ref before inventorying. Off by default so a
   * status read stays local; Settings "Check for updates" turns it on.
   */
  fetch: Schema.optional(Schema.Boolean),
});
export type ForkUpdateCheckManifestInput = typeof ForkUpdateCheckManifestInput.Type;

export const ForkUpdateCheckManifestResult = Schema.Struct({
  inventory: ForkUpdateInventory,
  repoRoot: TrimmedNonEmptyString,
});
export type ForkUpdateCheckManifestResult = typeof ForkUpdateCheckManifestResult.Type;

export class ForkUpdateError extends Schema.TaggedError<ForkUpdateError>()("ForkUpdateError", {
  failure: ForkUpdateFailure,
}) {
  override get message(): string {
    return `${this.failure.message} ${this.failure.remediation}`;
  }
}
