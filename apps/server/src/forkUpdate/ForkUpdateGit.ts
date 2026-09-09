import { GitCommandError, type GitCommitSha } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { parseCommitRecords, parseConflictedPaths, type ForkCommit } from "./ForkUpdateAnalysis.ts";

/**
 * The updater's whole git vocabulary, narrowed to the operations it actually
 * performs. A dedicated port keeps the analysis testable with a stub and makes
 * the blast radius of the updater obvious: it reads history, and it writes only
 * inside a scratch worktree it created.
 */

/** Separator between `git log` records; `\n` and `\0` both occur inside one. */
const RECORD_SEPARATOR = "\u0001";
const COMMIT_FORMAT = `${RECORD_SEPARATOR}%H%x00%s`;

export interface ForkUpdateGitShape {
  readonly fetch: (input: {
    readonly cwd: string;
    readonly remote: string;
    readonly branch: string;
  }) => Effect.Effect<void, GitCommandError>;
  readonly resolveCommit: (input: {
    readonly cwd: string;
    readonly rev: string;
  }) => Effect.Effect<GitCommitSha, GitCommandError>;
  readonly isAncestor: (input: {
    readonly cwd: string;
    readonly ancestor: string;
    readonly descendant: string;
  }) => Effect.Effect<boolean, GitCommandError>;
  /** Commits reachable from `include` but not `exclude`, oldest first. */
  readonly listCommits: (input: {
    readonly cwd: string;
    readonly exclude: string;
    readonly include: string;
  }) => Effect.Effect<ReadonlyArray<ForkCommit>, GitCommandError>;
  readonly addWorktree: (input: {
    readonly cwd: string;
    readonly path: string;
    readonly branch: string;
    readonly startPoint: string;
  }) => Effect.Effect<void, GitCommandError>;
  readonly removeWorktree: (input: {
    readonly cwd: string;
    readonly path: string;
  }) => Effect.Effect<void, GitCommandError>;
  /** Cherry-picks one commit; resolves to the conflicted paths when it stops. */
  readonly cherryPick: (input: {
    readonly cwd: string;
    readonly sha: string;
  }) => Effect.Effect<ForkUpdateGitApplyResult, GitCommandError>;
  readonly abortCherryPick: (input: {
    readonly cwd: string;
  }) => Effect.Effect<void, GitCommandError>;
  readonly applyPatch: (input: {
    readonly cwd: string;
    readonly patchPath: string;
  }) => Effect.Effect<ForkUpdateGitApplyResult, GitCommandError>;
  readonly hasUncommittedChanges: (input: {
    readonly cwd: string;
  }) => Effect.Effect<boolean, GitCommandError>;
  readonly currentBranch: (input: {
    readonly cwd: string;
  }) => Effect.Effect<string | null, GitCommandError>;
  /** Names a commit so a destructive finalize stays recoverable. */
  readonly createBranch: (input: {
    readonly cwd: string;
    readonly branch: string;
    readonly startPoint: string;
  }) => Effect.Effect<void, GitCommandError>;
  readonly resetHard: (input: {
    readonly cwd: string;
    readonly rev: string;
  }) => Effect.Effect<void, GitCommandError>;
  readonly commitFiles: (input: {
    readonly cwd: string;
    readonly paths: ReadonlyArray<string>;
    readonly message: string;
  }) => Effect.Effect<void, GitCommandError>;
}

export interface ForkUpdateGitApplyResult {
  readonly applied: boolean;
  readonly conflictedPaths: ReadonlyArray<string>;
  readonly detail: string;
}

export class ForkUpdateGit extends Context.Service<ForkUpdateGit, ForkUpdateGitShape>()(
  "t3/forkUpdate/ForkUpdateGit",
) {}

export const layer: Layer.Layer<ForkUpdateGit, never, GitVcsDriver.GitVcsDriver> = Layer.effect(
  ForkUpdateGit,
  Effect.gen(function* () {
    const git = yield* GitVcsDriver.GitVcsDriver;

    const stdoutOf = (operation: string, cwd: string, args: ReadonlyArray<string>) =>
      git.execute({ operation, cwd, args }).pipe(Effect.map((result) => result.stdout.trim()));

    const conflictedPaths = (cwd: string) =>
      git
        .execute({
          operation: "ForkUpdateGit.conflicts",
          cwd,
          args: ["diff", "--name-only", "--diff-filter=U"],
          allowNonZeroExit: true,
        })
        .pipe(Effect.map((result) => parseConflictedPaths(result.stdout)));

    return ForkUpdateGit.of({
      fetch: ({ cwd, remote, branch }) =>
        git
          .execute({
            operation: "ForkUpdateGit.fetch",
            cwd,
            args: ["fetch", "--no-tags", remote, branch],
            // Fetching a large upstream over a slow link routinely exceeds the
            // default; failing here would strand the flow before it starts.
            timeoutMs: 10 * 60 * 1000,
          })
          .pipe(Effect.asVoid),

      resolveCommit: ({ cwd, rev }) =>
        stdoutOf("ForkUpdateGit.revParse", cwd, ["rev-parse", "--verify", `${rev}^{commit}`]).pipe(
          Effect.map((sha) => sha as GitCommitSha),
        ),

      isAncestor: ({ cwd, ancestor, descendant }) =>
        git
          .execute({
            operation: "ForkUpdateGit.isAncestor",
            cwd,
            args: ["merge-base", "--is-ancestor", ancestor, descendant],
            allowNonZeroExit: true,
          })
          .pipe(Effect.map((result) => result.exitCode === 0)),

      listCommits: ({ cwd, exclude, include }) =>
        git
          .execute({
            operation: "ForkUpdateGit.listCommits",
            cwd,
            args: [
              "log",
              "--reverse",
              "--no-merges",
              `--format=${COMMIT_FORMAT}`,
              "--name-only",
              `${exclude}..${include}`,
            ],
            // Full-history reads on a long-lived fork produce megabytes of
            // path names; truncating would silently under-report ownership.
            maxOutputBytes: 64 * 1024 * 1024,
            timeoutMs: 5 * 60 * 1000,
          })
          .pipe(Effect.map((result) => parseCommitRecords(result.stdout))),

      addWorktree: ({ cwd, path, branch, startPoint }) =>
        git
          .execute({
            operation: "ForkUpdateGit.addWorktree",
            cwd,
            args: ["worktree", "add", "-b", branch, path, startPoint],
            timeoutMs: 10 * 60 * 1000,
          })
          .pipe(Effect.asVoid),

      removeWorktree: ({ cwd, path }) =>
        git
          .execute({
            operation: "ForkUpdateGit.removeWorktree",
            cwd,
            args: ["worktree", "remove", "--force", path],
            allowNonZeroExit: true,
          })
          .pipe(Effect.asVoid),

      cherryPick: ({ cwd, sha }) =>
        Effect.gen(function* () {
          const result = yield* git.execute({
            operation: "ForkUpdateGit.cherryPick",
            cwd,
            // -x records the origin so the replayed history stays traceable to
            // the fork commit it came from.
            args: ["cherry-pick", "-x", "--allow-empty", "--keep-redundant-commits", sha],
            allowNonZeroExit: true,
            timeoutMs: 5 * 60 * 1000,
          });
          if (result.exitCode === 0) {
            return { applied: true, conflictedPaths: [], detail: "" };
          }
          const paths = yield* conflictedPaths(cwd);
          return {
            applied: false,
            conflictedPaths: paths,
            detail: result.stderr.trim().length === 0 ? result.stdout.trim() : result.stderr.trim(),
          };
        }),

      abortCherryPick: ({ cwd }) =>
        git
          .execute({
            operation: "ForkUpdateGit.abortCherryPick",
            cwd,
            args: ["cherry-pick", "--abort"],
            allowNonZeroExit: true,
          })
          .pipe(Effect.asVoid),

      applyPatch: ({ cwd, patchPath }) =>
        Effect.gen(function* () {
          const result = yield* git.execute({
            operation: "ForkUpdateGit.applyPatch",
            cwd,
            args: ["apply", "--3way", "--index", patchPath],
            allowNonZeroExit: true,
            timeoutMs: 5 * 60 * 1000,
          });
          if (result.exitCode === 0) {
            return { applied: true, conflictedPaths: [], detail: "" };
          }
          const paths = yield* conflictedPaths(cwd);
          return {
            applied: false,
            conflictedPaths: paths,
            detail: result.stderr.trim().length === 0 ? result.stdout.trim() : result.stderr.trim(),
          };
        }),

      hasUncommittedChanges: ({ cwd }) =>
        stdoutOf("ForkUpdateGit.status", cwd, ["status", "--porcelain"]).pipe(
          Effect.map((stdout) => stdout.length > 0),
        ),

      currentBranch: ({ cwd }) =>
        git
          .execute({
            operation: "ForkUpdateGit.currentBranch",
            cwd,
            args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
            allowNonZeroExit: true,
          })
          .pipe(
            // Detached HEAD exits non-zero; that is a state, not a failure.
            Effect.map((result) => {
              const branch = result.stdout.trim();
              return result.exitCode === 0 && branch.length > 0 ? branch : null;
            }),
          ),

      createBranch: ({ cwd, branch, startPoint }) =>
        git
          .execute({
            operation: "ForkUpdateGit.createBranch",
            cwd,
            args: ["branch", "--force", branch, startPoint],
          })
          .pipe(Effect.asVoid),

      resetHard: ({ cwd, rev }) =>
        git
          .execute({
            operation: "ForkUpdateGit.resetHard",
            cwd,
            args: ["reset", "--hard", rev],
            timeoutMs: 5 * 60 * 1000,
          })
          .pipe(Effect.asVoid),

      commitFiles: ({ cwd, paths, message }) =>
        Effect.gen(function* () {
          if (paths.length === 0) return;
          yield* git
            .execute({
              operation: "ForkUpdateGit.add",
              cwd,
              args: ["add", "--", ...paths],
            })
            .pipe(Effect.asVoid);
          const result = yield* git.execute({
            operation: "ForkUpdateGit.commit",
            cwd,
            args: ["commit", "-m", message, "--", ...paths],
            allowNonZeroExit: true,
          });
          if (result.exitCode === 0) return;
          const detail = `${result.stdout}\n${result.stderr}`.toLowerCase();
          if (detail.includes("nothing to commit")) return;
          return yield* Effect.fail(
            new GitCommandError({
              operation: "ForkUpdateGit.commit",
              command: "git commit",
              cwd,
              exitCode: result.exitCode,
              detail:
                result.stderr.trim().length === 0 ? result.stdout.trim() : result.stderr.trim(),
            }),
          );
        }),
    });
  }),
);
