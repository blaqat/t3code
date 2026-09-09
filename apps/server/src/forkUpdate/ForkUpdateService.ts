import {
  CommandId,
  ForkUpdateError,
  ForkUpdateSessionId,
  type ForkUpdateCollisionDecision,
  type ForkUpdateFailure,
  type ForkUpdateInventory,
  type ForkUpdateReplayStep,
  type ForkUpdateSession,
  type ModelSelection,
  type ForkUpdateValidationCheck,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ProjectService from "../project/ProjectService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { getAutoBootstrapThreadModelSelection } from "../serverRuntimeStartup.ts";
import { ForkFeatureManifestStore } from "./ForkFeatureManifestStore.ts";
import { pickForkUpdateTarget } from "./ForkUpdateTarget.ts";
import {
  buildFeatureInventory,
  buildForkUpdateThreadPrompt,
  detectManifestDrift,
  detectUpstreamCollisions,
  isRetained,
  planReplaySteps,
  unresolvedCollisions,
  type ForkUpdateGitReading,
} from "./ForkUpdateAnalysis.ts";
import {
  CLI_EXTERNAL_PACKAGES_RELATIVE_PATH,
  CLI_EXTERNAL_PACKAGES_TEST_RELATIVE_PATH,
  MIGRATIONS_REGISTRY_RELATIVE_PATH,
  checkCliRuntimeExternals,
  checkLiveMigrationSlots,
  liveInstallDatabasePath,
} from "./ForkUpdateValidation.ts";
import { ForkUpdateGit } from "./ForkUpdateGit.ts";
import { ForkUpdateSessionStore } from "./ForkUpdateSessionStore.ts";
import {
  isForkUpdateAwaitingUser,
  isTerminalForkUpdatePhase,
  nextForkUpdateAction,
  reduceForkUpdateSession,
  type ForkUpdateAction,
  type ForkUpdateEvent,
} from "./ForkUpdateStateMachine.ts";

const isForkUpdateError = Schema.is(ForkUpdateError);

/**
 * Drives one fork update from fetch to finalize.
 *
 * The shape is deliberately boring: every step of the flow is a pure decision
 * made in `ForkUpdateAnalysis`/`ForkUpdateStateMachine`, and this service only
 * performs the effects those decisions ask for and persists what came back.
 * That is what makes the flow resumable — a restart reloads the session and
 * asks `nextForkUpdateAction` what to do, rather than inspecting the
 * filesystem and guessing.
 *
 * The one invariant worth stating out loud: nothing outside `finalize` writes
 * to the live checkout. Replay happens in a scratch worktree, so an update
 * that fails halfway leaves a working app behind.
 */

const SCRATCH_WORKTREE_DIRECTORY = ".t3/fork-update";
const SCRATCH_BRANCH_PREFIX = "t3/fork-update";
const FINALIZE_BACKUP_BRANCH_PREFIX = "t3/fork-update-backup";

export interface ForkUpdateServiceShape {
  /** Manifest-vs-git check. Local by default; `fetch: true` refreshes upstream first. */
  readonly checkManifest: (input: {
    readonly projectId: ProjectId;
    readonly upstreamBranch?: string | undefined;
    readonly fetch?: boolean | undefined;
  }) => Effect.Effect<
    { readonly inventory: ForkUpdateInventory; readonly repoRoot: string },
    ForkUpdateError
  >;
  readonly start: (input: {
    readonly projectId: ProjectId;
    readonly upstreamBranch?: string | undefined;
    readonly modelSelection?: ModelSelection | undefined;
  }) => Effect.Effect<ForkUpdateSession, ForkUpdateError>;
  readonly getSession: (input: {
    readonly sessionId?: ForkUpdateSessionId | undefined;
    readonly projectId?: ProjectId | undefined;
  }) => Effect.Effect<ForkUpdateSession | null, ForkUpdateError>;
  readonly resolveCollisions: (input: {
    readonly sessionId: ForkUpdateSessionId;
    readonly decisions: ReadonlyArray<ForkUpdateCollisionDecision>;
  }) => Effect.Effect<ForkUpdateSession, ForkUpdateError>;
  readonly retryStep: (input: {
    readonly sessionId: ForkUpdateSessionId;
    readonly stepOrdinal: number;
  }) => Effect.Effect<ForkUpdateSession, ForkUpdateError>;
  readonly finalize: (input: {
    readonly sessionId: ForkUpdateSessionId;
  }) => Effect.Effect<ForkUpdateSession, ForkUpdateError>;
  readonly cancel: (input: {
    readonly sessionId: ForkUpdateSessionId;
    readonly keepScratchWorktree?: boolean | undefined;
  }) => Effect.Effect<ForkUpdateSession, ForkUpdateError>;
}

export class ForkUpdateService extends Context.Service<ForkUpdateService, ForkUpdateServiceShape>()(
  "t3/forkUpdate/ForkUpdateService",
) {}

function failure(
  code: ForkUpdateFailure["code"],
  message: string,
  remediation: string,
  stepOrdinals: ReadonlyArray<number> = [],
): ForkUpdateFailure {
  return { code, message, remediation, stepOrdinals };
}

const forkUpdateError = (
  code: ForkUpdateFailure["code"],
  message: string,
  remediation: string,
): ForkUpdateError => new ForkUpdateError({ failure: failure(code, message, remediation) });

/** Git failures are opaque to the user, so they arrive with a next step attached. */
function gitFailure(
  code: ForkUpdateFailure["code"],
  action: string,
  cause: unknown,
): ForkUpdateFailure {
  return failure(
    code,
    `${action} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    "Check the repository state and start the update again. Nothing in your checkout was modified.",
  );
}

export const layer: Layer.Layer<
  ForkUpdateService,
  never,
  | ForkFeatureManifestStore
  | ForkUpdateGit
  | ForkUpdateSessionStore
  | ProjectService.ProjectService
  | ThreadLaunchService.ThreadLaunchService
  | ThreadManagementService.ThreadManagementService
  | Crypto.Crypto
  | FileSystem.FileSystem
  | Path.Path
> = Layer.effect(
  ForkUpdateService,
  Effect.gen(function* () {
    const manifests = yield* ForkFeatureManifestStore;
    const git = yield* ForkUpdateGit;
    const store = yield* ForkUpdateSessionStore;
    const projects = yield* ProjectService.ProjectService;
    const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const crypto = yield* Crypto.Crypto;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    // UUIDs are effectful here; a failure would only mean "no entropy", which
    // is not a distinction the updater can act on.
    const newId = crypto.randomUUIDv4.pipe(Effect.orDie);

    // In-process authority for live sessions. SQLite is the recovery record;
    // this map is what concurrent RPCs read so two calls in the same tick
    // cannot both act on a stale phase.
    const sessions = yield* Ref.make<ReadonlyMap<ForkUpdateSessionId, ForkUpdateSession>>(
      new Map(),
    );
    const drivers = yield* Ref.make<ReadonlyMap<ForkUpdateSessionId, Fiber.Fiber<void>>>(new Map());

    const remember = (session: ForkUpdateSession): Effect.Effect<ForkUpdateSession> =>
      Ref.update(sessions, (current) => new Map(current).set(session.id, session)).pipe(
        Effect.andThen(store.save(session)),
        Effect.as(session),
      );

    const loadSession = (sessionId: ForkUpdateSessionId): Effect.Effect<ForkUpdateSession | null> =>
      Effect.gen(function* () {
        const cached = (yield* Ref.get(sessions)).get(sessionId);
        if (cached !== undefined) return cached;
        const persisted = yield* store.get(sessionId);
        if (persisted === null) return null;
        yield* Ref.update(sessions, (current) => new Map(current).set(sessionId, persisted));
        return persisted;
      });

    const requireSession = (sessionId: ForkUpdateSessionId) =>
      loadSession(sessionId).pipe(
        Effect.flatMap((session) =>
          session === null
            ? Effect.fail(
                forkUpdateError(
                  "internal_error",
                  `No fork update session ${sessionId}.`,
                  "Start a new update.",
                ),
              )
            : Effect.succeed(session),
        ),
      );

    /** Applies an event through the pure reducer and persists the result. */
    const apply = (
      session: ForkUpdateSession,
      event: ForkUpdateEvent,
    ): Effect.Effect<ForkUpdateSession> =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        return yield* remember(reduceForkUpdateSession(session, event, now));
      });

    const repoRootFor = (projectId: ProjectId) =>
      projects.getById(projectId).pipe(
        Effect.mapError(() =>
          forkUpdateError(
            "internal_error",
            `Could not read project ${projectId}.`,
            "Reopen the project and try again.",
          ),
        ),
        Effect.flatMap((project) =>
          Option.isNone(project)
            ? Effect.fail(
                forkUpdateError(
                  "internal_error",
                  `No project ${projectId}.`,
                  "Open the project you want to update and try again.",
                ),
              )
            : Effect.succeed(project.value.workspaceRoot),
        ),
      );

    /**
     * Settings is not bound to the open thread. Prefer the requested project
     * when it is a fork; otherwise the only registered checkout that has
     * `fork-features.json`. Several manifests is a real choice, not a guess.
     */
    const resolveTarget = (projectId: ProjectId) =>
      Effect.gen(function* () {
        const preferredRoot = yield* repoRootFor(projectId);
        const preferredHasManifest = yield* manifests.exists({ repoRoot: preferredRoot });
        const snapshot = yield* projects.snapshot.pipe(
          Effect.mapError(() =>
            forkUpdateError(
              "internal_error",
              "Could not list projects.",
              "Reopen the app and try again.",
            ),
          ),
        );
        const candidates = yield* Effect.forEach(
          snapshot.projects,
          (project) =>
            manifests.exists({ repoRoot: project.workspaceRoot }).pipe(
              Effect.map((hasManifest) => ({
                projectId: project.id,
                repoRoot: project.workspaceRoot,
                hasManifest,
              })),
            ),
          { concurrency: 8 },
        );
        const picked = pickForkUpdateTarget({
          preferred: {
            projectId,
            repoRoot: preferredRoot,
            hasManifest: preferredHasManifest,
          },
          candidates,
        });
        if (picked === "ambiguous") {
          const listed = candidates
            .filter((candidate) => candidate.hasManifest)
            .map((candidate) => candidate.repoRoot)
            .join(", ");
          return yield* Effect.fail(
            forkUpdateError(
              "manifest_missing",
              "Multiple T3 Code fork checkouts have fork-features.json.",
              `Open the project you want to update and check again. Found: ${listed}`,
            ),
          );
        }
        return picked;
      });

    /**
     * Everything the analysis needs, read in one place. `upstreamRef` is the
     * remote-tracking ref, so this is a pure read of what the last fetch
     * brought in — no network.
     */
    const readGit = (input: {
      readonly repoRoot: string;
      readonly remote: string;
      readonly branch: string;
      readonly baselineCommit: string;
      readonly existingPatchPaths: ReadonlyArray<string>;
    }) =>
      Effect.gen(function* () {
        const upstreamRef = `${input.remote}/${input.branch}`;
        const baselineCommit = yield* git.resolveCommit({
          cwd: input.repoRoot,
          rev: input.baselineCommit,
        });
        const upstreamCommit = yield* git.resolveCommit({ cwd: input.repoRoot, rev: upstreamRef });
        const baselineIsAncestorOfHead = yield* git.isAncestor({
          cwd: input.repoRoot,
          ancestor: baselineCommit,
          descendant: "HEAD",
        });
        // Fork-only commits are since the last recorded rebuild. Incoming
        // commits are whatever HEAD still lacks from upstream, so a finished
        // update that already sits on the new tip reads as up to date.
        const forkCommits = yield* git.listCommits({
          cwd: input.repoRoot,
          exclude: baselineCommit,
          include: "HEAD",
        });
        const upstreamCommits = yield* git.listCommits({
          cwd: input.repoRoot,
          exclude: "HEAD",
          include: upstreamCommit,
        });
        return {
          baselineCommit,
          upstreamCommit,
          baselineIsAncestorOfHead,
          forkCommits,
          upstreamCommits,
          existingPatchPaths: input.existingPatchPaths,
        } satisfies ForkUpdateGitReading;
      }).pipe(
        Effect.mapError((cause) =>
          isForkUpdateError(cause)
            ? cause
            : new ForkUpdateError({
                failure: gitFailure(
                  "fetch_failed",
                  `Reading history for ${input.remote}/${input.branch}`,
                  cause,
                ),
              }),
        ),
      );

    const inventoryFor = (input: { readonly repoRoot: string; readonly upstreamBranch?: string }) =>
      Effect.gen(function* () {
        const manifest = yield* manifests.load({ repoRoot: input.repoRoot });
        const existingPatchPaths = yield* manifests.existingPatchPaths({
          repoRoot: input.repoRoot,
          manifest,
        });
        const branch = input.upstreamBranch ?? manifest.upstream.branch;
        const reading = yield* readGit({
          repoRoot: input.repoRoot,
          remote: manifest.upstream.remote,
          branch,
          baselineCommit: manifest.baseline.upstreamCommit,
          existingPatchPaths,
        });
        const inventory: ForkUpdateInventory = {
          baselineCommit: reading.baselineCommit,
          upstreamCommit: reading.upstreamCommit,
          incomingCommitCount: reading.upstreamCommits.length,
          features: buildFeatureInventory(manifest, reading),
          drift: detectManifestDrift(manifest, reading),
        };
        return { manifest, reading, inventory, branch };
      });

    /* ------------------------------------------------------------------ *
     * Phase workers. Each one performs the effects for a single action and
     * folds the outcome back through the reducer.
     * ------------------------------------------------------------------ */

    const runFetch = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        const fetching = yield* apply(session, { type: "fetch.started" });
        const result = yield* Effect.result(
          git.fetch({
            cwd: fetching.repoRoot,
            remote: fetching.upstream.remote,
            branch: fetching.upstream.branch,
          }),
        );
        if (result._tag === "Failure") {
          return yield* apply(fetching, {
            type: "failed",
            failure: failure(
              "fetch_failed",
              `Could not fetch ${fetching.upstream.remote}/${fetching.upstream.branch}.`,
              "Check your network and that the upstream remote is configured, then start the update again.",
            ),
          });
        }
        return yield* apply(fetching, { type: "fetch.succeeded" });
      });

    const runInventory = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        const result = yield* Effect.result(
          inventoryFor({ repoRoot: session.repoRoot, upstreamBranch: session.upstream.branch }),
        );
        if (result._tag === "Failure") {
          return yield* apply(session, { type: "failed", failure: result.failure.failure });
        }
        return yield* apply(session, {
          type: "inventory.completed",
          inventory: result.success.inventory,
        });
      });

    /**
     * Compares against upstream and always opens the update thread. The first
     * message is the collision list (or "replay is starting"); the tag is what
     * gives the thread rebuild instructions and the rebuild button.
     */
    const runCompare = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        const result = yield* Effect.result(
          inventoryFor({ repoRoot: session.repoRoot, upstreamBranch: session.upstream.branch }),
        );
        if (result._tag === "Failure") {
          return yield* apply(session, { type: "failed", failure: result.failure.failure });
        }
        const { manifest, reading } = result.success;
        const collisions = detectUpstreamCollisions(manifest, reading);
        const updateThreadId = yield* openUpdateThread({ ...session, collisions });
        return yield* apply(session, { type: "collisions.detected", collisions, updateThreadId });
      });

    const isUpdateThreadOpen = (session: ForkUpdateSession, threadId: ThreadId) =>
      threads.getProjectThread({ projectId: session.projectId, threadId }).pipe(
        Effect.map(() => true),
        Effect.catch(() => Effect.succeed(false)),
      );

    const modelSelectionFor = (session: ForkUpdateSession) =>
      session.threadModelSelection !== null
        ? Effect.succeed(session.threadModelSelection)
        : projects.getById(session.projectId).pipe(
            Effect.map((project) =>
              Option.match(project, {
                onNone: () => getAutoBootstrapThreadModelSelection(),
                onSome: (found) =>
                  found.defaultModelSelection ?? getAutoBootstrapThreadModelSelection(),
              }),
            ),
            Effect.orElseSucceed(() => getAutoBootstrapThreadModelSelection()),
          );

    /**
     * Always opens a thread so Start Update has somewhere to go. The first
     * message is the collision list (or "replay is starting"); without it the
     * launcher still runs setup scripts and the user sees a blank Codex turn.
     */
    const openUpdateThread = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        if (
          session.updateThreadId !== null &&
          (yield* isUpdateThreadOpen(session, session.updateThreadId))
        ) {
          return session.updateThreadId;
        }
        const pending = unresolvedCollisions(session.collisions, session.decisions);
        const commandId = yield* newId;
        const modelSelection = yield* modelSelectionFor(session);
        const launched = yield* threadLaunch.launch({
          commandId: CommandId.make(commandId),
          projectId: session.projectId,
          title:
            pending.length === 0
              ? "Fork update"
              : `Fork update: ${pending.length} collision${pending.length === 1 ? "" : "s"}`,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: {
            text: buildForkUpdateThreadPrompt({
              repoRoot: session.repoRoot,
              remote: session.upstream.remote,
              branch: session.upstream.branch,
              incomingCommitCount: session.inventory?.incomingCommitCount ?? 0,
              collisions: pending,
            }),
            attachments: [],
          },
          createdBy: "system",
          creationSource: "server",
          tags: [
            {
              type: "app_rebuild",
              reason: pending.length === 0 ? "fork_update_replay" : "fork_update_collision",
              repoRoot: session.repoRoot,
              forkUpdateSessionId: session.id,
            },
          ],
        });
        return launched.threadId;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not open fork update thread", { cause }).pipe(
            Effect.as(session.updateThreadId),
          ),
        ),
      );

    const ensureUpdateThread = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        const updateThreadId = yield* openUpdateThread(session);
        if (updateThreadId === session.updateThreadId) return session;
        return yield* remember({ ...session, updateThreadId });
      });

    const scratchPathsFor = (session: ForkUpdateSession) => {
      const suffix = session.id.slice(0, 8);
      return {
        worktreePath: path.join(session.repoRoot, SCRATCH_WORKTREE_DIRECTORY, suffix),
        branch: `${SCRATCH_BRANCH_PREFIX}/${suffix}`,
      };
    };

    const runPrepareWorktree = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        const result = yield* Effect.result(
          inventoryFor({ repoRoot: session.repoRoot, upstreamBranch: session.upstream.branch }),
        );
        if (result._tag === "Failure") {
          return yield* apply(session, { type: "failed", failure: result.failure.failure });
        }
        const { manifest, reading } = result.success;
        const steps = planReplaySteps(manifest, reading, session.decisions);
        const { worktreePath, branch } = scratchPathsFor(session);

        const prepared = yield* Effect.result(
          Effect.gen(function* () {
            yield* fileSystem
              .makeDirectory(path.dirname(worktreePath), { recursive: true })
              .pipe(Effect.orElseSucceed(() => undefined));
            // A leftover worktree from an interrupted attempt would make
            // `worktree add` fail; removing it is safe because the scratch
            // path is owned entirely by this session.
            yield* git.removeWorktree({ cwd: session.repoRoot, path: worktreePath });
            yield* git.addWorktree({
              cwd: session.repoRoot,
              path: worktreePath,
              branch,
              // Replay starts from upstream, not from the fork: the whole
              // point is to rebuild the fork on top of a newer base.
              startPoint: reading.upstreamCommit,
            });
          }),
        );
        if (prepared._tag === "Failure") {
          return yield* apply(session, {
            type: "failed",
            failure: gitFailure(
              "worktree_failed",
              "Creating the scratch worktree",
              prepared.failure,
            ),
          });
        }
        return yield* apply(session, {
          type: "worktree.prepared",
          path: worktreePath,
          branch,
          steps,
        });
      });

    const runReplayStep = (session: ForkUpdateSession, step: ForkUpdateReplayStep) =>
      Effect.gen(function* () {
        const cwd = session.scratchWorktreePath;
        if (cwd === null) {
          return yield* apply(session, {
            type: "failed",
            failure: failure(
              "replay_failed",
              "The scratch worktree is missing.",
              "Start the update again; the live checkout was not modified.",
            ),
          });
        }

        const outcome = yield* Effect.result(
          step.operation.type === "cherry_pick"
            ? git.cherryPick({ cwd, sha: step.operation.sha })
            : git.applyPatch({ cwd, patchPath: path.join(session.repoRoot, step.operation.path) }),
        );

        if (outcome._tag === "Failure") {
          return yield* apply(session, {
            type: "replay.step.updated",
            step: {
              ...step,
              status: "failed",
              detail: `git could not run this step: ${String(outcome.failure)}`,
            },
          });
        }

        if (outcome.success.applied) {
          const applied = yield* apply(session, {
            type: "replay.step.updated",
            step: { ...step, status: "applied", conflictedPaths: [], detail: null },
          });
          const remaining = applied.steps.some((candidate) => candidate.status === "pending");
          return remaining ? applied : yield* apply(applied, { type: "replay.completed" });
        }

        // Leaving a half-applied cherry-pick in the index would break every
        // later step, so the working tree is restored before parking.
        if (step.operation.type === "cherry_pick") {
          yield* git.abortCherryPick({ cwd }).pipe(Effect.orElseSucceed(() => undefined));
        }
        return yield* apply(session, {
          type: "replay.step.updated",
          step: {
            ...step,
            status: "conflicted",
            conflictedPaths: outcome.success.conflictedPaths,
            detail:
              outcome.success.detail.length === 0
                ? "The change no longer applies to the new upstream base."
                : outcome.success.detail,
          },
        });
      });

    /**
     * The next inventory derives fork-only commits from baseline..HEAD. If we
     * apply the replayed branch without moving the baseline, Settings still
     * reports every incoming commit from the last rebuild.
     */
    const recordReplayBaseline = (session: ForkUpdateSession, cwd: string) =>
      Effect.gen(function* () {
        const upstreamCommit = session.inventory?.upstreamCommit;
        if (upstreamCommit === undefined) return;
        const fromScratch = yield* Effect.result(manifests.load({ repoRoot: cwd }));
        const current =
          fromScratch._tag === "Success"
            ? fromScratch.success
            : yield* manifests.load({ repoRoot: session.repoRoot });
        if (current.baseline.upstreamCommit === upstreamCommit) return;
        const now = yield* DateTime.now;
        yield* manifests.write({
          repoRoot: cwd,
          manifest: {
            ...current,
            baseline: {
              upstreamCommit,
              recordedAt: DateTime.formatIso(now),
            },
          },
        });
        yield* git.commitFiles({
          cwd,
          paths: ["fork-features.json"],
          message: "chore: record fork-update baseline after replay",
        });
      });

    /**
     * Validation is deliberately narrow: it verifies the replay produced what
     * the manifest promised, left a clean tree, and would not crash the live
     * install. Whether the result *builds* is still the rebuild thread's job
     * — that needs an install and a toolchain.
     */
    const readScratchFile = (cwd: string, relativePath: string) =>
      fileSystem
        .readFileString(path.join(cwd, relativePath))
        .pipe(Effect.orElseSucceed(() => null));

    const runValidate = (session: ForkUpdateSession) =>
      Effect.gen(function* () {
        const cwd = session.scratchWorktreePath;
        if (cwd === null) {
          return yield* apply(session, {
            type: "failed",
            failure: failure(
              "validation_failed",
              "The scratch worktree is missing.",
              "Start the update again; the live checkout was not modified.",
            ),
          });
        }

        const manifest = yield* Effect.result(manifests.load({ repoRoot: session.repoRoot }));
        const droppedFeatureIds = new Set(
          session.decisions
            .filter((decision) => decision.resolution === "drop")
            .map((decision) => decision.featureId),
        );
        const expectedFeatureIds =
          manifest._tag === "Success"
            ? manifest.success.features
                .filter((feature) => isRetained(feature) && !droppedFeatureIds.has(feature.id))
                .map((feature) => feature.id)
            : [];
        const appliedFeatureIds = new Set(
          session.steps.filter((step) => step.status === "applied").map((step) => step.featureId),
        );
        const missing = expectedFeatureIds.filter((id) => !appliedFeatureIds.has(id));

        const recorded = yield* Effect.result(recordReplayBaseline(session, cwd));
        if (recorded._tag === "Failure") {
          return yield* apply(session, {
            type: "failed",
            failure: gitFailure(
              "validation_failed",
              "Recording the new fork-update baseline",
              recorded.failure,
            ),
          });
        }

        const dirty = yield* git
          .hasUncommittedChanges({ cwd })
          .pipe(Effect.orElseSucceed(() => true));

        const registrySource = yield* readScratchFile(cwd, MIGRATIONS_REGISTRY_RELATIVE_PATH);
        const cliSource = yield* readScratchFile(cwd, CLI_EXTERNAL_PACKAGES_RELATIVE_PATH);
        const cliTestSource = yield* readScratchFile(cwd, CLI_EXTERNAL_PACKAGES_TEST_RELATIVE_PATH);
        const migrationSlots = checkLiveMigrationSlots({
          registrySource,
          databasePath: liveInstallDatabasePath(),
        });
        const cliExternals = checkCliRuntimeExternals({
          source: cliSource,
          testSource: cliTestSource,
        });

        const checks: ReadonlyArray<ForkUpdateValidationCheck> = [
          {
            name: "Retained features replayed",
            command: "fork-features.json",
            status: missing.length === 0 ? "passed" : "failed",
            detail: missing.length === 0 ? null : `No commit landed for: ${missing.join(", ")}.`,
          },
          {
            name: "Scratch worktree is clean",
            command: "git status --porcelain",
            status: dirty ? "failed" : "passed",
            detail: dirty ? "The replay left uncommitted changes behind." : null,
          },
          {
            name: "Live database migration ids",
            command: "effect_sql_migrations",
            status: migrationSlots.status,
            detail: migrationSlots.detail,
          },
          {
            name: "CLI runtime externals",
            command: CLI_EXTERNAL_PACKAGES_RELATIVE_PATH,
            status: cliExternals.status,
            detail: cliExternals.detail,
          },
        ];

        const validated = yield* apply(session, { type: "validation.updated", checks });
        return validated.phase === "validating"
          ? yield* apply(validated, { type: "validation.completed" })
          : validated;
      });

    /* ------------------------------------------------------------------ *
     * Driver. Advances a session until it needs the user or finishes.
     * ------------------------------------------------------------------ */

    const performAction = (
      session: ForkUpdateSession,
      action: ForkUpdateAction,
    ): Effect.Effect<ForkUpdateSession> => {
      switch (action.type) {
        case "fetch":
          return runFetch(session);
        case "inventory":
          return runInventory(session);
        case "compare":
          return runCompare(session);
        case "prepare_worktree":
          return runPrepareWorktree(session);
        case "replay_step":
          return runReplayStep(session, action.step);
        case "validate":
          return runValidate(session);
        case "await_user":
        case "none":
          return Effect.succeed(session);
      }
    };

    /**
     * Fetch / inventory / compare belong on the Start Update RPC so the client
     * gets a thread id (or a parked session) instead of navigating to null.
     * Replay stays on the background driver — it can take minutes.
     */
    const isVisibleToStart = (session: ForkUpdateSession): boolean => {
      if (isTerminalForkUpdatePhase(session.phase) || isForkUpdateAwaitingUser(session.phase)) {
        return true;
      }
      const action = nextForkUpdateAction(session);
      return (
        action.type === "prepare_worktree" ||
        action.type === "replay_step" ||
        action.type === "validate"
      );
    };

    const runUntilVisible = (start: ForkUpdateSession) =>
      Effect.gen(function* () {
        let session = start;
        for (let iteration = 0; iteration < 32; iteration += 1) {
          if (isVisibleToStart(session)) return session;
          const next = yield* performAction(session, nextForkUpdateAction(session));
          if (next === session) return session;
          session = next;
        }
        return session;
      });

    const shouldDriveInBackground = (session: ForkUpdateSession): boolean => {
      const action = nextForkUpdateAction(session);
      return (
        action.type === "prepare_worktree" ||
        action.type === "replay_step" ||
        action.type === "validate"
      );
    };

    const advance = (start: ForkUpdateSession): Effect.Effect<void> =>
      Effect.gen(function* () {
        let session = start;
        // Bounded so a reducer bug degrades into a stalled session rather than
        // a hot loop; the ceiling is well above the longest real replay.
        for (let iteration = 0; iteration < 10_000; iteration += 1) {
          const action = nextForkUpdateAction(session);
          if (action.type === "none" || action.type === "await_user") return;
          const next = yield* performAction(session, action);
          // No progress means the reducer refused the transition; stop rather
          // than spin.
          if (next === session) return;
          session = next;
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Fork update driver stopped", { sessionId: start.id, cause }).pipe(
            Effect.andThen(
              apply(start, {
                type: "failed",
                failure: failure(
                  "internal_error",
                  "The update stopped unexpectedly.",
                  "Start the update again. Your checkout was not modified.",
                ),
              }),
            ),
            Effect.asVoid,
          ),
        ),
      );

    /** Forks the driver, unless one is already running for this session. */
    const drive = (session: ForkUpdateSession): Effect.Effect<void> =>
      Effect.gen(function* () {
        const running = (yield* Ref.get(drivers)).get(session.id);
        // A live driver already owns this session; a second would race it
        // through the same steps.
        if (running !== undefined && running.pollUnsafe() === undefined) return;
        const fiber = yield* Effect.forkDetach(
          advance(session).pipe(
            Effect.ensuring(
              Ref.update(drivers, (current) => {
                const next = new Map(current);
                next.delete(session.id);
                return next;
              }),
            ),
          ),
        );
        yield* Ref.update(drivers, (current) => new Map(current).set(session.id, fiber));
      });

    const removeScratchWorktree = (session: ForkUpdateSession) =>
      session.scratchWorktreePath === null
        ? Effect.void
        : git
            .removeWorktree({ cwd: session.repoRoot, path: session.scratchWorktreePath })
            .pipe(Effect.orElseSucceed(() => undefined));

    return ForkUpdateService.of({
      checkManifest: ({ projectId, upstreamBranch, fetch: shouldFetch }) =>
        Effect.gen(function* () {
          const target = yield* resolveTarget(projectId);
          const repoRoot = target.repoRoot;
          if (shouldFetch === true) {
            const manifest = yield* manifests.load({ repoRoot });
            const branch = upstreamBranch ?? manifest.upstream.branch;
            const fetched = yield* Effect.result(
              git.fetch({
                cwd: repoRoot,
                remote: manifest.upstream.remote,
                branch,
              }),
            );
            if (fetched._tag === "Failure") {
              return yield* forkUpdateError(
                "fetch_failed",
                `Could not fetch ${manifest.upstream.remote}/${branch}.`,
                "Check your network and that the upstream remote is configured, then check again.",
              );
            }
          }
          return yield* inventoryFor({
            repoRoot,
            ...(upstreamBranch === undefined ? {} : { upstreamBranch }),
          }).pipe(Effect.map(({ inventory }) => ({ inventory, repoRoot })));
        }),

      start: ({ projectId, upstreamBranch, modelSelection }) =>
        Effect.gen(function* () {
          const target = yield* resolveTarget(projectId);
          const { projectId: resolvedProjectId, repoRoot } = target;

          // One update per project at a time. Two replays into two scratch
          // worktrees would both claim the same finalize, and the second would
          // silently undo the first.
          const finishStart = (session: ForkUpdateSession) =>
            Effect.gen(function* () {
              const visible = yield* runUntilVisible(session);
              const withThread =
                visible.updateThreadId === null &&
                !isTerminalForkUpdatePhase(visible.phase) &&
                visible.phase !== "blocked_on_drift"
                  ? yield* ensureUpdateThread(visible)
                  : visible;
              if (shouldDriveInBackground(withThread)) yield* drive(withThread);
              return withThread;
            });

          const withPreferredModel = (session: ForkUpdateSession) =>
            modelSelection === undefined
              ? Effect.succeed(session)
              : remember({ ...session, threadModelSelection: modelSelection });

          const active = yield* store.getActiveForProject(resolvedProjectId);
          if (active !== null) {
            const cached = yield* loadSession(active.id);
            const current = yield* withPreferredModel(cached ?? active);
            const retried =
              current.phase === "blocked_on_conflict" &&
              current.failure?.code === "validation_failed"
                ? yield* apply(current, { type: "validation.retry" })
                : current;
            // Recreate a deleted thread only after we already know the
            // collisions. Opening one during fetch would send the wrong prompt.
            const recovered =
              retried.updateThreadId !== null || isVisibleToStart(retried)
                ? yield* ensureUpdateThread(retried)
                : retried;
            return yield* finishStart(recovered);
          }

          const manifest = yield* manifests.load({ repoRoot });
          const now = yield* DateTime.now;
          const session: ForkUpdateSession = {
            id: ForkUpdateSessionId.make(yield* newId),
            projectId: resolvedProjectId,
            repoRoot,
            phase: "idle",
            upstream: {
              remote: manifest.upstream.remote,
              branch: upstreamBranch ?? manifest.upstream.branch,
            },
            inventory: null,
            collisions: [],
            decisions: [],
            steps: [],
            checks: [],
            scratchWorktreePath: null,
            scratchBranch: null,
            updateThreadId: null,
            threadModelSelection: modelSelection ?? null,
            failure: null,
            createdAt: now,
            updatedAt: now,
          };
          const stored = yield* remember(session);
          return yield* finishStart(stored);
        }),

      getSession: ({ sessionId, projectId }) =>
        Effect.gen(function* () {
          if (sessionId !== undefined) return yield* loadSession(sessionId);
          if (projectId === undefined) return null;
          const target = yield* resolveTarget(projectId);
          const latest = yield* store.getLatestForProject(target.projectId);
          return latest === null ? null : ((yield* loadSession(latest.id)) ?? latest);
        }),

      resolveCollisions: ({ sessionId, decisions }) =>
        Effect.gen(function* () {
          const session = yield* requireSession(sessionId);
          if (isTerminalForkUpdatePhase(session.phase)) return session;
          const resolved = yield* apply(session, { type: "collisions.resolved", decisions });
          yield* drive(resolved);
          return resolved;
        }),

      retryStep: ({ sessionId, stepOrdinal }) =>
        Effect.gen(function* () {
          const session = yield* requireSession(sessionId);
          const step = session.steps.find((candidate) => candidate.ordinal === stepOrdinal);
          if (step === undefined) {
            return yield* Effect.fail(
              forkUpdateError(
                "replay_failed",
                `Step ${stepOrdinal} is not part of this update.`,
                "Reload the update and retry a step it actually contains.",
              ),
            );
          }
          // Retrying re-queues the step and lets the driver re-derive the
          // phase, so a resolved conflict clears `blocked_on_conflict`
          // without a second code path deciding what "resolved" means.
          const requeued = yield* apply(session, {
            type: "replay.step.updated",
            step: { ...step, status: "pending", conflictedPaths: [], detail: null },
          });
          yield* drive(requeued);
          return requeued;
        }),

      /**
       * The only entry point that touches the live checkout, and it refuses
       * unless the replay validated and the working tree is clean. The old tip
       * is named on a backup branch first so "undo" is a checkout away.
       */
      finalize: ({ sessionId }) =>
        Effect.gen(function* () {
          const session = yield* requireSession(sessionId);
          if (session.phase !== "ready_to_finalize") {
            return yield* Effect.fail(
              forkUpdateError(
                "finalize_failed",
                `This update is ${session.phase.replaceAll("_", " ")}, not ready to finalize.`,
                "Finish or resolve the remaining steps first.",
              ),
            );
          }
          const scratchBranch = session.scratchBranch;
          if (scratchBranch === null) {
            return yield* Effect.fail(
              forkUpdateError(
                "finalize_failed",
                "The update has no replayed branch to finalize.",
                "Start the update again.",
              ),
            );
          }

          const dirty = yield* git
            .hasUncommittedChanges({ cwd: session.repoRoot })
            .pipe(Effect.orElseSucceed(() => true));
          if (dirty) {
            return yield* Effect.fail(
              forkUpdateError(
                "finalize_failed",
                "Your checkout has uncommitted changes.",
                "Commit or stash them, then finalize again. Nothing was modified.",
              ),
            );
          }

          const finalizing = yield* apply(session, { type: "finalize.started" });
          const backupBranch = `${FINALIZE_BACKUP_BRANCH_PREFIX}/${session.id.slice(0, 8)}`;
          const applied = yield* Effect.result(
            Effect.gen(function* () {
              yield* git.createBranch({
                cwd: session.repoRoot,
                branch: backupBranch,
                startPoint: "HEAD",
              });
              yield* git.resetHard({ cwd: session.repoRoot, rev: scratchBranch });
            }),
          );
          if (applied._tag === "Failure") {
            return yield* apply(finalizing, {
              type: "failed",
              failure: failure(
                "finalize_failed",
                `Could not move your checkout onto the replayed branch: ${String(applied.failure)}`,
                `Your previous state is on branch ${backupBranch}. Restore it with "git reset --hard ${backupBranch}".`,
              ),
            });
          }

          const finalized = yield* apply(finalizing, { type: "finalize.completed" });
          yield* removeScratchWorktree(finalized);
          return finalized;
        }),

      cancel: ({ sessionId, keepScratchWorktree }) =>
        Effect.gen(function* () {
          const session = yield* requireSession(sessionId);
          const running = (yield* Ref.get(drivers)).get(sessionId);
          if (running !== undefined) yield* Fiber.interrupt(running);
          if (keepScratchWorktree !== true) yield* removeScratchWorktree(session);
          return yield* apply(session, { type: "cancelled" });
        }),
    });
  }),
);
