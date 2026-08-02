import { DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH, type ForkUpdateState } from "@t3tools/contracts";
import { mergePathValues, resolveCommandPath, resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/unstable/process/ChildProcess";
import * as ChildProcessSpawner from "effect/unstable/process/ChildProcessSpawner";

import * as DesktopObservability from "../app/DesktopObservability.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as IpcChannels from "../ipc/channels.ts";

const INITIAL_CHECK_DELAY = "10 seconds";
const AUTO_CHECK_POLL_INTERVAL = "4 minutes";
const BUILD_OUTPUT_TAIL_LENGTH = 2_048;
const UPSTREAM_COMMIT_SUMMARY_TAIL_LENGTH = 2_048;
const UPSTREAM_LOG_MAX_COMMITS = 30;
const INSTALLED_APP_PATH = "/Applications/T3Code.app";
const RELEASE_ZIP_PATTERN = /^T3-Code-.+-.+\.zip$/u;

interface ProcessResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

interface RunProcessInput {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd?: string | undefined;
  readonly env?: Record<string, string | undefined> | undefined;
  readonly extendEnv?: boolean | undefined;
  readonly shell?: boolean | undefined;
  readonly tailLimit?: number | undefined;
}

export class ForkUpdater extends Context.Service<
  ForkUpdater,
  {
    readonly getState: Effect.Effect<ForkUpdateState>;
    readonly emitState: Effect.Effect<void>;
    readonly check: (reason: string) => Effect.Effect<ForkUpdateState>;
    readonly start: Effect.Effect<ForkUpdateState>;
    readonly rebuild: Effect.Effect<ForkUpdateState>;
    readonly finalize: Effect.Effect<ForkUpdateState>;
    readonly refreshRepoRoot: Effect.Effect<ForkUpdateState>;
    readonly validateRepoRoot: (
      path: string,
    ) => Effect.Effect<{ valid: boolean; resolvedRoot?: string; error?: string }>;
    readonly getDefaults: Effect.Effect<{ embeddedRepoRoot: string | null }>;
    readonly configure: Effect.Effect<void, never, Scope.Scope>;
  }
>()("@t3tools/desktop/updates/ForkUpdater") {}

const {
  logInfo: logForkUpdaterInfo,
  logWarning: logForkUpdaterWarning,
  logError: logForkUpdaterError,
} = DesktopObservability.makeComponentLogger("fork-updater");

function appendOutputTail(acc: string, chunk: string, limit: number): string {
  const next = acc + chunk;
  return next.length > limit ? next.slice(-limit) : next;
}

const collectOutput = <E>(stream: Stream.Stream<Uint8Array, E>, limit: number) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => appendOutputTail(acc, chunk, limit),
    ),
  );

function outputTail(result: ProcessResult): string {
  return [result.stderr.trim(), result.stdout.trim()]
    .filter((section) => section.length > 0)
    .join("\n")
    .slice(-BUILD_OUTPUT_TAIL_LENGTH);
}

// Never fails: spawn errors surface as exitCode -1 with the cause in stderr.
const runProcess = (input: RunProcessInput) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const limit = input.tailLimit ?? Number.POSITIVE_INFINITY;
    return yield* Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(input.command, [...input.args], {
          ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
          ...(input.env === undefined ? {} : { env: input.env }),
          ...(input.extendEnv === undefined ? {} : { extendEnv: input.extendEnv }),
          shell: input.shell ?? false,
          stdin: "ignore",
        }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          collectOutput(child.stdout, limit),
          collectOutput(child.stderr, limit),
          child.exitCode.pipe(Effect.map(Number)),
        ],
        { concurrency: "unbounded" },
      );
      return { stdout, stderr, exitCode } as const;
    }).pipe(
      Effect.scoped,
      Effect.catch((error) =>
        Effect.succeed({
          stdout: "",
          stderr: error instanceof Error ? error.message : String(error),
          exitCode: -1,
        } as const),
      ),
    );
  }).pipe(Effect.withSpan("desktop.forkUpdater.runProcess"));

const AppPackageForkUpdateMetadata = Schema.Struct({
  t3codeRepoRoot: Schema.optional(Schema.String),
});
const decodeAppPackageForkUpdateMetadata = Schema.decodeEffect(
  Schema.fromJsonString(AppPackageForkUpdateMetadata),
);

export const make = Effect.gen(function* () {
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const fileSystem = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const run = (input: RunProcessInput) =>
    runProcess(input).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
  const runGit = (
    repoRoot: string,
    args: ReadonlyArray<string>,
    options?: { readonly tailLimit?: number | undefined },
  ) =>
    run({
      command: "git",
      args,
      cwd: repoRoot,
      ...(options?.tailLimit === undefined ? {} : { tailLimit: options.tailLimit }),
    });

  const probeGitRepoRoot = (cwd: string) =>
    run({ command: "git", args: ["rev-parse", "--show-toplevel"], cwd }).pipe(
      Effect.map((probe) =>
        probe.exitCode === 0 && probe.stdout.trim().length > 0
          ? Option.some(probe.stdout.trim())
          : Option.none<string>(),
      ),
    );

  const resolveEmbeddedRepoRoot = Effect.gen(function* () {
    if (!environment.isPackaged) {
      return Option.none<string>();
    }
    const packageJsonPath = environment.path.join(environment.appRoot, "package.json");
    const raw = yield* fileSystem.readFileString(packageJsonPath).pipe(Effect.option);
    return yield* Option.match(raw, {
      onNone: () => Effect.succeed(Option.none<string>()),
      onSome: (value) =>
        decodeAppPackageForkUpdateMetadata(value).pipe(
          Effect.map((parsed) => {
            const root = parsed.t3codeRepoRoot?.trim();
            return root !== undefined && root.length > 0
              ? Option.some(root)
              : Option.none<string>();
          }),
          Effect.orElseSucceed(() => Option.none<string>()),
        ),
    });
  }).pipe(Effect.withSpan("desktop.forkUpdater.resolveEmbeddedRepoRoot"));

  const resolveRepoRoot = Effect.gen(function* () {
    const configuredRoot = yield* Config.string("T3CODE_REPO_ROOT").pipe(Config.option);
    if (Option.isSome(configuredRoot) && configuredRoot.value.trim().length > 0) {
      return yield* probeGitRepoRoot(configuredRoot.value.trim());
    }

    const settings = yield* clientSettings.get;
    const userRoot = Option.flatMap(settings, (value) => {
      const root = value.forkUpdateRepoRoot?.trim();
      return root !== undefined && root.length > 0 ? Option.some(root) : Option.none<string>();
    });
    if (Option.isSome(userRoot)) {
      const probed = yield* probeGitRepoRoot(userRoot.value);
      if (Option.isSome(probed)) {
        return probed;
      }
    }

    const embeddedRoot = yield* resolveEmbeddedRepoRoot;
    if (Option.isSome(embeddedRoot)) {
      const probed = yield* probeGitRepoRoot(embeddedRoot.value);
      if (Option.isSome(probed)) {
        return probed;
      }
    }

    return yield* probeGitRepoRoot(process.cwd());
  }).pipe(Effect.withSpan("desktop.forkUpdater.resolveRepoRoot"));

  const resolveUpstreamBranch = Effect.gen(function* () {
    const settings = yield* clientSettings.get;
    const configured = Option.flatMap(settings, (value) => {
      const branch = value.forkUpdateUpstreamBranch.trim();
      return branch.length > 0 ? Option.some(branch) : Option.none<string>();
    });
    return Option.getOrElse(configured, () => DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH);
  }).pipe(Effect.withSpan("desktop.forkUpdater.resolveUpstreamBranch"));

  const upstreamRefFor = (upstreamBranch: string) => `upstream/${upstreamBranch}`;

  const INITIAL_STATE: ForkUpdateState = {
    status: "idle",
    behindCount: 0,
    branch: "",
  };

  const repoRootRef = yield* Ref.make<Option.Option<string>>(Option.none());
  const stateRef = yield* Ref.make<ForkUpdateState>(INITIAL_STATE);

  const emitState = Ref.get(stateRef).pipe(
    Effect.flatMap((state) => electronWindow.sendAll(IpcChannels.FORK_UPDATE_STATE_CHANNEL, state)),
  );

  const withRepoRoot = (
    state: ForkUpdateState,
    repoRoot: Option.Option<string>,
  ): ForkUpdateState => {
    if (Option.isNone(repoRoot)) {
      const { repoRoot: _removed, ...rest } = state;
      return rest;
    }
    return { ...state, repoRoot: repoRoot.value };
  };

  const setState = (state: ForkUpdateState): Effect.Effect<void> =>
    Ref.get(repoRootRef).pipe(
      Effect.flatMap((repoRoot) => Ref.set(stateRef, withRepoRoot(state, repoRoot))),
      Effect.andThen(emitState),
    );

  const currentBranch = (repoRoot: string, fallback: string) =>
    Effect.map(runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]), (result) =>
      result.exitCode === 0 && result.stdout.trim().length > 0 ? result.stdout.trim() : fallback,
    );

  const NO_REPO_ROOT_REBUILD_ERROR =
    "No fork checkout is configured. Set the repo root in Settings → General, then try Rebuild again.";

  const BUILD_SCRIPT_ARGS = ["run", "dist:desktop:artifact"] as const;

  // Packaged Electron rarely has `vp` on PATH. Prefer the checkout-local shim and
  // always put node_modules/.bin first so nested `vp` calls from the artifact
  // script keep working.
  const resolveDesktopBuildSpawn = Effect.fn("desktop.forkUpdater.resolveBuildSpawn")(function* (
    repoRoot: string,
  ) {
    const binDir = environment.path.join(repoRoot, "node_modules", ".bin");
    const localCandidates =
      environment.platform === "win32"
        ? [
            environment.path.join(binDir, "vp.cmd"),
            environment.path.join(binDir, "vp.exe"),
            environment.path.join(binDir, "vp"),
          ]
        : [environment.path.join(binDir, "vp")];

    let resolvedCommand = Option.none<string>();
    for (const candidate of localCandidates) {
      const exists = yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false));
      if (exists) {
        resolvedCommand = Option.some(candidate);
        break;
      }
    }

    if (Option.isNone(resolvedCommand)) {
      resolvedCommand = yield* resolveCommandPath("vp").pipe(Effect.option);
    }

    if (Option.isNone(resolvedCommand)) {
      return Option.none<{
        command: string;
        args: string[];
        shell: boolean;
        path: string;
      }>();
    }

    const command = resolvedCommand.value;
    const pathWithLocalBin =
      mergePathValues(binDir, process.env.PATH ?? process.env.Path, environment.platform) ?? binDir;
    const spawn = yield* resolveSpawnCommand(command, [...BUILD_SCRIPT_ARGS], {
      env: { ...process.env, PATH: pathWithLocalBin },
    }).pipe(
      Effect.orElseSucceed(() => ({
        command,
        args: [...BUILD_SCRIPT_ARGS],
        shell: false,
      })),
    );
    return Option.some({
      command: spawn.command,
      args: spawn.args,
      shell: spawn.shell,
      path: pathWithLocalBin,
    });
  });

  const runDesktopArtifactBuild = Effect.fn("desktop.forkUpdater.build")(function* (
    repoRoot: string,
    branch: string,
  ) {
    yield* setState({
      status: "building",
      behindCount: 0,
      branch,
      stageLabel: "Building desktop app",
    });
    // Let the renderer paint Building… before a fast spawn failure collapses to error.
    yield* Effect.yieldNow;

    const buildSpawn = yield* resolveDesktopBuildSpawn(repoRoot);
    if (Option.isNone(buildSpawn)) {
      const binDir = environment.path.join(repoRoot, "node_modules", ".bin");
      const error =
        `Could not find \`vp\` in ${binDir} or on PATH.\n` +
        `Run \`vp i\` in the fork checkout so node_modules/.bin/vp exists, then try Rebuild again.`;
      yield* setState({ status: "error", behindCount: 0, branch, error });
      yield* logForkUpdaterError("fork update build failed; vp not found", { repoRoot, binDir });
      return yield* Ref.get(stateRef);
    }

    yield* logForkUpdaterInfo("fork update build starting", {
      command: buildSpawn.value.command,
      repoRoot,
    });
    // The desktop artifact build routinely takes 15+ minutes; no timeout is
    // applied and output is collected as a bounded tail.
    const build = yield* run({
      command: buildSpawn.value.command,
      args: buildSpawn.value.args,
      cwd: repoRoot,
      env: {
        T3CODE_DESKTOP_TARGET: "zip",
        PATH: buildSpawn.value.path,
      },
      extendEnv: true,
      shell: buildSpawn.value.shell,
      tailLimit: 8_192,
    });
    if (build.exitCode !== 0) {
      const tail = outputTail(build);
      yield* setState({
        status: "error",
        behindCount: 0,
        branch,
        error:
          tail.length > 0
            ? `Desktop app build failed (exit code ${build.exitCode}).\n\n${tail}`
            : `Desktop app build failed (exit code ${build.exitCode}).`,
      });
      yield* logForkUpdaterError("fork update build failed", {
        exitCode: build.exitCode,
        command: buildSpawn.value.command,
        ...(tail.length > 0 ? { output: tail } : {}),
      });
      return yield* Ref.get(stateRef);
    }

    yield* setState({ status: "awaiting-close", behindCount: 0, branch });
    yield* logForkUpdaterInfo("fork update build completed; awaiting close");
    return yield* Ref.get(stateRef);
  });

  const checkForForkUpdate = Effect.fn("desktop.forkUpdater.check")(function* (reason: string) {
    yield* Effect.annotateCurrentSpan({ reason });
    const repoRoot = yield* Ref.get(repoRootRef);
    if (Option.isNone(repoRoot)) {
      return yield* Ref.get(stateRef);
    }

    const state = yield* Ref.get(stateRef);
    // Keep awaiting-close sticky until the user finalizes (install + relaunch).
    // A post-build check used to overwrite it to idle/behind and snap Settings
    // back to "Rebuild" with no green Relaunch affordance.
    if (
      state.status === "merging" ||
      state.status === "building" ||
      state.status === "awaiting-close"
    ) {
      yield* logForkUpdaterInfo("skipping fork update check while update is active", {
        reason,
        status: state.status,
      });
      return state;
    }

    const fetch = yield* runGit(repoRoot.value, ["fetch", "upstream"]);
    if (fetch.exitCode !== 0) {
      yield* logForkUpdaterWarning("fork update check could not fetch upstream", {
        reason,
        exitCode: fetch.exitCode,
      });
      return state;
    }

    const upstreamBranch = yield* resolveUpstreamBranch;
    const upstreamRef = upstreamRefFor(upstreamBranch);
    const branch = yield* currentBranch(repoRoot.value, state.branch);
    const behind = yield* runGit(repoRoot.value, ["rev-list", "--count", `HEAD..${upstreamRef}`]);
    if (behind.exitCode !== 0) {
      yield* logForkUpdaterWarning("fork update check could not count upstream commits", {
        reason,
        upstreamRef,
        exitCode: behind.exitCode,
      });
      return state;
    }

    const behindCount = Number.parseInt(behind.stdout.trim(), 10);
    const count = Number.isFinite(behindCount) && behindCount > 0 ? behindCount : 0;
    if (count > 0) {
      const [upstreamTip, commitLog] = yield* Effect.all(
        [
          runGit(repoRoot.value, ["rev-parse", upstreamRef]),
          runGit(
            repoRoot.value,
            [
              "log",
              `HEAD..${upstreamRef}`,
              `--format=%h %s`,
              `-n`,
              String(UPSTREAM_LOG_MAX_COMMITS),
            ],
            { tailLimit: UPSTREAM_COMMIT_SUMMARY_TAIL_LENGTH },
          ),
        ],
        { concurrency: "unbounded" },
      );
      const upstreamTipSha =
        upstreamTip.exitCode === 0 && upstreamTip.stdout.trim().length > 0
          ? upstreamTip.stdout.trim()
          : undefined;
      const commitSummary =
        commitLog.exitCode === 0 && commitLog.stdout.trim().length > 0
          ? commitLog.stdout.trim()
          : undefined;
      yield* setState({
        status: "behind",
        behindCount: count,
        branch,
        ...(upstreamTipSha === undefined ? {} : { upstreamTip: upstreamTipSha }),
        ...(commitSummary === undefined ? {} : { commitSummary }),
      });
    } else {
      yield* setState({ status: "idle", behindCount: 0, branch });
    }
    yield* logForkUpdaterInfo("fork update check completed", {
      reason,
      behindCount: count,
      upstreamRef,
    });
    return yield* Ref.get(stateRef);
  });

  const startForkUpdate = Effect.gen(function* () {
    const repoRoot = yield* Ref.get(repoRootRef);
    if (Option.isNone(repoRoot)) {
      return yield* Ref.get(stateRef);
    }
    const root = repoRoot.value;

    const state = yield* Ref.get(stateRef);
    if (state.status !== "behind" && state.status !== "error") {
      return state;
    }

    const branch = state.branch.length > 0 ? state.branch : yield* currentBranch(root, "");
    const behindCount = state.behindCount;
    const upstreamBranch = yield* resolveUpstreamBranch;
    const upstreamRef = upstreamRefFor(upstreamBranch);

    yield* setState({
      status: "merging",
      behindCount,
      branch,
      stageLabel: "Fetching upstream",
    });
    const fetch = yield* runGit(root, ["fetch", "upstream"]);
    if (fetch.exitCode !== 0) {
      yield* setState({
        status: "error",
        behindCount,
        branch,
        error: `Failed to fetch upstream.\n\n${outputTail(fetch)}`.trim(),
      });
      return yield* Ref.get(stateRef);
    }

    yield* setState({
      status: "merging",
      behindCount,
      branch,
      stageLabel: `Merging ${upstreamRef}`,
    });
    const merge = yield* runGit(root, ["merge", upstreamRef, "--no-edit"]);
    if (merge.exitCode !== 0) {
      // Capture conflict details before aborting; the working tree goes back
      // to a clean state so the running dev checkout is never left mid-merge.
      const conflicts = yield* runGit(root, ["diff", "--name-only", "--diff-filter=U"]);
      const conflictedFiles = conflicts.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const diffStat = yield* runGit(root, ["diff", "--stat"]);
      const stat = diffStat.stdout.trim().length > 0 ? diffStat.stdout.trim() : outputTail(merge);
      yield* runGit(root, ["merge", "--abort"]);

      const summary =
        conflictedFiles.length > 0
          ? `Merging ${upstreamRef} produced conflicts in ${conflictedFiles.length} file(s): ${conflictedFiles.join(", ")}`
          : `Merging ${upstreamRef} failed.`;
      yield* setState({
        status: "error",
        behindCount,
        branch,
        error: stat.length > 0 ? `${summary}\n\n${stat}` : summary,
        ...(conflictedFiles.length > 0 ? { conflictedFiles } : {}),
      });
      yield* logForkUpdaterWarning("fork update merge failed and was aborted", {
        upstreamRef,
        conflictedFiles: conflictedFiles.length,
      });
      return yield* Ref.get(stateRef);
    }

    return yield* runDesktopArtifactBuild(root, branch);
  }).pipe(Effect.withSpan("desktop.forkUpdater.start"));

  const rebuildForkUpdate = Effect.gen(function* () {
    const repoRoot = yield* Ref.get(repoRootRef);
    if (Option.isNone(repoRoot)) {
      yield* setState({
        status: "error",
        behindCount: 0,
        branch: "",
        error: NO_REPO_ROOT_REBUILD_ERROR,
      });
      yield* logForkUpdaterWarning("fork update rebuild skipped; no repo root");
      return yield* Ref.get(stateRef);
    }
    const root = repoRoot.value;

    const state = yield* Ref.get(stateRef);
    if (state.status === "merging" || state.status === "building") {
      return state;
    }

    const branch = state.branch.length > 0 ? state.branch : yield* currentBranch(root, "");
    yield* logForkUpdaterInfo("fork update rebuild started", { branch, repoRoot: root });
    return yield* runDesktopArtifactBuild(root, branch);
  }).pipe(Effect.withSpan("desktop.forkUpdater.rebuild"));

  const findNewestReleaseZip = Effect.fn("desktop.forkUpdater.findNewestReleaseZip")(function* (
    repoRoot: string,
  ) {
    const releaseDir = `${repoRoot}/release`;
    const entries = yield* fileSystem
      .readDirectory(releaseDir)
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
    let newest: { name: string; mtimeMs: number } | undefined;
    for (const entry of entries) {
      if (!RELEASE_ZIP_PATTERN.test(entry)) continue;
      const stat = yield* fileSystem
        .stat(`${releaseDir}/${entry}`)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (!stat || stat.type !== "File") continue;
      const mtimeMs = Option.match(stat.mtime, {
        onNone: () => 0,
        onSome: (mtime) => mtime.getTime(),
      });
      if (newest === undefined || mtimeMs >= newest.mtimeMs) {
        newest = { name: entry, mtimeMs };
      }
    }
    return newest === undefined
      ? Option.none<string>()
      : Option.some(`${releaseDir}/${newest.name}`);
  });

  const scheduleInstallAndRelaunch = Effect.fn("desktop.forkUpdater.scheduleInstallAndRelaunch")(
    function* (stagedAppPath: string) {
      // Do not replace the live /Applications bundle under a running process —
      // that races the embedded backend and surfaces Internal Server Error on
      // GET /. Quit cleanly first; a detached helper waits for this PID, swaps
      // the bundle, then opens the new app via Launch Services.
      const tempDir = yield* fileSystem.makeTempDirectory({
        prefix: "t3code-fork-update-relaunch-",
      });
      const scriptPath = `${tempDir}/install-and-relaunch.sh`;
      const script = [
        "#!/bin/sh",
        "set -eu",
        'pid="$1"',
        'staged="$2"',
        `dest="${INSTALLED_APP_PATH}"`,
        'backup="$dest.previous"',
        'while kill -0 "$pid" 2>/dev/null; do',
        "  sleep 0.2",
        "done",
        "sleep 0.5",
        'if [ -e "$dest" ]; then',
        '  rm -rf "$backup"',
        '  mv "$dest" "$backup"',
        "fi",
        'mv "$staged" "$dest"',
        'open "$dest"',
        'rm -rf "$backup" || true',
        "",
      ].join("\n");
      yield* fileSystem.writeFileString(scriptPath, script);

      yield* spawner
        .spawn(
          ChildProcess.make("/bin/sh", [scriptPath, String(process.pid), stagedAppPath], {
            detached: true,
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
          }),
        )
        .pipe(
          Effect.flatMap((handle) => handle.unref),
          Effect.asVoid,
          Effect.scoped,
        );
    },
  );

  const finalizeForkUpdate = Effect.gen(function* () {
    const repoRoot = yield* Ref.get(repoRootRef);
    if (Option.isNone(repoRoot)) {
      return yield* Ref.get(stateRef);
    }

    const state = yield* Ref.get(stateRef);
    if (state.status !== "awaiting-close") {
      return state;
    }

    const failFinalize = (error: string) =>
      setState({ ...state, status: "error", error }).pipe(
        Effect.andThen(Ref.get(stateRef)),
        Effect.tap(() => logForkUpdaterError("fork update finalize failed", { error })),
      );

    const zipPath = yield* findNewestReleaseZip(repoRoot.value);
    if (Option.isNone(zipPath)) {
      return yield* failFinalize("Built desktop artifact was not found in release/.");
    }

    yield* setState({ ...state, stageLabel: "Installing" });

    const tempDir = yield* fileSystem.makeTempDirectory({ prefix: "t3code-fork-update-" });
    const ditto = yield* run({
      command: "ditto",
      args: ["-x", "-k", zipPath.value, tempDir],
    });
    const extracted =
      ditto.exitCode === 0
        ? true
        : (yield* run({
            command: "unzip",
            args: ["-q", zipPath.value, "-d", tempDir],
          })).exitCode === 0;
    if (!extracted) {
      return yield* failFinalize(`Failed to extract ${zipPath.value}.`);
    }

    const extractedEntries = yield* fileSystem.readDirectory(tempDir);
    const appBundle = extractedEntries.find((entry) => entry.endsWith(".app"));
    if (appBundle === undefined) {
      return yield* failFinalize(`No .app bundle found inside ${zipPath.value}.`);
    }

    const stagedAppPath = `${tempDir}/${appBundle}`;
    const stagedExists = yield* fileSystem
      .exists(stagedAppPath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!stagedExists) {
      return yield* failFinalize(`Staged app bundle missing at ${stagedAppPath}.`);
    }

    yield* scheduleInstallAndRelaunch(stagedAppPath);
    yield* logForkUpdaterInfo("fork update install scheduled; quitting to relaunch", {
      stagedAppPath,
      destination: INSTALLED_APP_PATH,
    });
    yield* electronApp.quit;
    return yield* Ref.get(stateRef);
  }).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        const message = error instanceof Error ? error.message : String(error);
        yield* setState({
          ...state,
          status: "error",
          error: `Failed to install the built app.\n\n${message}`,
        });
        yield* logForkUpdaterError("fork update finalize failed unexpectedly", {
          error: message,
        });
        return yield* Ref.get(stateRef);
      }),
    ),
    Effect.withSpan("desktop.forkUpdater.finalize"),
  );

  const refreshRepoRoot = Effect.gen(function* () {
    const repoRoot = yield* resolveRepoRoot.pipe(Effect.orElseSucceed(() => Option.none<string>()));
    yield* Ref.set(repoRootRef, repoRoot);
    if (Option.isNone(repoRoot)) {
      yield* setState(INITIAL_STATE);
      yield* logForkUpdaterInfo("fork update repo root cleared; fork updates disabled");
      return yield* Ref.get(stateRef);
    }
    yield* logForkUpdaterInfo("fork update repo root refreshed", { repoRoot: repoRoot.value });
    return yield* checkForForkUpdate("settings-change");
  }).pipe(Effect.withSpan("desktop.forkUpdater.refreshRepoRoot"));

  const validateRepoRoot = (path: string) =>
    Effect.gen(function* () {
      const trimmed = path.trim();
      if (trimmed.length === 0) {
        return { valid: true as const };
      }
      const exists = yield* fileSystem.exists(trimmed).pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        return {
          valid: false as const,
          error: "Path does not exist.",
        };
      }
      const resolvedRoot = yield* probeGitRepoRoot(trimmed);
      if (Option.isNone(resolvedRoot)) {
        return {
          valid: false as const,
          error: "Path is not inside a Git repository.",
        };
      }
      return {
        valid: true as const,
        resolvedRoot: resolvedRoot.value,
      };
    }).pipe(Effect.withSpan("desktop.forkUpdater.validateRepoRoot"));

  const getDefaults = Effect.gen(function* () {
    const embeddedRoot = yield* resolveEmbeddedRepoRoot;
    return {
      embeddedRepoRoot: Option.getOrNull(embeddedRoot),
    };
  }).pipe(Effect.withSpan("desktop.forkUpdater.getDefaults"));

  return ForkUpdater.of({
    getState: Ref.get(repoRootRef).pipe(
      Effect.flatMap((repoRoot) =>
        Ref.get(stateRef).pipe(Effect.map((state) => withRepoRoot(state, repoRoot))),
      ),
    ),
    emitState,
    check: checkForForkUpdate,
    start: startForkUpdate,
    rebuild: rebuildForkUpdate,
    finalize: finalizeForkUpdate,
    refreshRepoRoot,
    validateRepoRoot,
    getDefaults,
    configure: Effect.gen(function* () {
      // Resolve the checkout lazily at startup: outside a git checkout
      // (packaged app) the updater stays idle until a repo root is configured.
      const repoRoot = yield* resolveRepoRoot.pipe(
        Effect.orElseSucceed(() => Option.none<string>()),
      );
      yield* Ref.set(repoRootRef, repoRoot);
      if (Option.isNone(repoRoot)) {
        yield* logForkUpdaterInfo("not inside a git checkout; fork updates disabled");
        return;
      }
      yield* logForkUpdaterInfo("fork update tracking enabled", { repoRoot: repoRoot.value });

      yield* Effect.sleep(INITIAL_CHECK_DELAY).pipe(
        Effect.andThen(checkForForkUpdate("startup")),
        Effect.catchCause((cause) => {
          if (Cause.hasInterruptsOnly(cause)) {
            return Effect.void;
          }
          return logForkUpdaterError("fork update startup check failed", {
            error: Cause.pretty(cause),
          });
        }),
        Effect.forkScoped,
      );

      // Match DesktopUpdates: after configure, poll forever on the same 4-minute
      // cadence. checkForForkUpdate no-ops while merging/building/awaiting-close.
      yield* Effect.sleep(AUTO_CHECK_POLL_INTERVAL).pipe(
        Effect.andThen(checkForForkUpdate("poll")),
        Effect.forever,
        Effect.catchCause((cause) => {
          if (Cause.hasInterruptsOnly(cause)) {
            return Effect.void;
          }
          return logForkUpdaterError("fork update poll check failed", {
            error: Cause.pretty(cause),
          });
        }),
        Effect.forkScoped,
      );
    }).pipe(Effect.withSpan("desktop.forkUpdater.configure")),
  });
});

export const layer = Layer.effect(ForkUpdater, make);
