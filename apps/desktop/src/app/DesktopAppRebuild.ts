import type {
  AppRebuildActionResult,
  AppRebuildArtifactState,
  AppRebuildArtifactStatus,
  AppRebuildBuildRequest,
} from "@t3tools/contracts";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process";
import * as NodeOS from "node:os";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLifecycle from "./DesktopLifecycle.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";

/**
 * The repo script that produces an electron-builder installer/app image.
 * Desktop does not invent a second packaging path.
 */
const BUILD_SCRIPT = "dist:desktop:artifact";
const RELEASE_DIRECTORY = "release";
const LOG_TAIL_LIMIT = 80;
const PROCESS_TERMINATE_GRACE = Duration.seconds(15);

const { logInfo, logWarning, logError } = makeComponentLogger("desktop-app-rebuild");

const currentIsoTimestamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));

export class DesktopAppRebuild extends Context.Service<
  DesktopAppRebuild,
  {
    readonly getState: Effect.Effect<AppRebuildArtifactState>;
    readonly build: (request: AppRebuildBuildRequest) => Effect.Effect<AppRebuildActionResult>;
    readonly install: Effect.Effect<AppRebuildActionResult>;
    readonly relaunch: Effect.Effect<
      AppRebuildActionResult,
      never,
      DesktopLifecycle.DesktopLifecycle | DesktopLifecycle.DesktopLifecycleRuntimeServices
    >;
  }
>()("@t3tools/desktop/app/DesktopAppRebuild") {}

function idleState(): AppRebuildArtifactState {
  return {
    status: "idle",
    repoRoot: null,
    artifactPath: null,
    message: null,
    logTail: [],
    startedAt: null,
    completedAt: null,
  };
}

function result(accepted: boolean, state: AppRebuildArtifactState): AppRebuildActionResult {
  return { accepted, state };
}

function isBusyStatus(status: AppRebuildArtifactStatus): boolean {
  return status === "building" || status === "installing";
}

function preferredArtifactExtensions(platform: NodeJS.Platform): ReadonlyArray<string> {
  if (platform === "darwin") return [".zip", ".dmg"];
  if (platform === "win32") return [".exe"];
  return [".AppImage"];
}

function isSidecarArtifactName(name: string): boolean {
  return (
    name.endsWith(".yml") ||
    name.endsWith(".yaml") ||
    name.endsWith(".blockmap") ||
    name.endsWith(".json")
  );
}

export function pickBuiltArtifact(
  files: ReadonlyArray<{ readonly name: string; readonly mtimeMillis: number }>,
  platform: NodeJS.Platform,
): string | null {
  // release/ keeps every prior zip. `.find()` on the directory listing used
  // to return T3-Code-0.0.28-arm64.zip and install that over a working 0.0.38.
  const candidates = files.filter((file) => !isSidecarArtifactName(file.name));
  const newest = (matches: ReadonlyArray<(typeof candidates)[number]>) =>
    matches.reduce((best, file) => (file.mtimeMillis > best.mtimeMillis ? file : best));
  for (const extension of preferredArtifactExtensions(platform)) {
    const matches = candidates.filter((file) => file.name.endsWith(extension));
    if (matches[0] !== undefined) return newest(matches).name;
  }
  return candidates[0] === undefined ? null : newest(candidates).name;
}

export function resolveRunningAppBundlePath(execPath: string, path: Path.Path): string | null {
  let current = execPath;
  for (let depth = 0; depth < 6; depth += 1) {
    if (current.endsWith(".app")) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * Sibling names used while replacing a running macOS .app. The backup must be
 * unique: a leftover `App.app.prev` from a previous attempt makes
 * `rename(App.app, App.app.prev)` fail, and the installer used to treat that
 * as a hard failure even after the new bundle was already staged at `.next`.
 */
export function resolveMacAppSwapPaths(
  targetApp: string,
  nowMillis: number,
): { readonly nextApp: string; readonly prevApp: string } {
  return {
    nextApp: `${targetApp}.next`,
    prevApp: `${targetApp}.prev.${nowMillis}`,
  };
}

const make = Effect.gen(function* () {
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;

  const stateRef = yield* Ref.make<AppRebuildArtifactState>(idleState());
  const actionMutex = yield* Semaphore.make(1);

  const emitState = Ref.get(stateRef).pipe(
    Effect.flatMap((state) => electronWindow.sendAll(IpcChannels.APP_REBUILD_STATE_CHANNEL, state)),
  );

  const setState = (state: AppRebuildArtifactState): Effect.Effect<AppRebuildArtifactState> =>
    Ref.set(stateRef, state).pipe(Effect.andThen(emitState), Effect.as(state));

  const updateState = (
    f: (state: AppRebuildArtifactState) => AppRebuildArtifactState,
  ): Effect.Effect<AppRebuildArtifactState> =>
    Ref.get(stateRef).pipe(Effect.flatMap((state) => setState(f(state))));

  const appendLog = (line: string): Effect.Effect<void> =>
    updateState((state) => {
      const next = [...state.logTail, line].slice(-LOG_TAIL_LIMIT);
      return { ...state, logTail: next };
    }).pipe(Effect.asVoid);

  const runLoggedCommand = (input: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly cwd: string;
    readonly shell?: boolean;
  }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make(input.command, input.args, {
            cwd: input.cwd,
            extendEnv: true,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
            shell: input.shell ?? false,
            killSignal: "SIGTERM",
            forceKillAfter: PROCESS_TERMINATE_GRACE,
          }),
        );
        const drain = (stream: (typeof handle)["stdout"]) =>
          stream.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) => {
              const trimmed = line.trimEnd();
              return trimmed.length === 0 ? Effect.void : appendLog(trimmed);
            }),
          );
        const [, , exitCode] = yield* Effect.all(
          [drain(handle.stdout), drain(handle.stderr), handle.exitCode],
          { concurrency: "unbounded" },
        );
        return Number(exitCode);
      }),
    ).pipe(
      Effect.catchCause((cause) =>
        appendLog(`Command failed: ${String(cause)}`).pipe(Effect.as(1)),
      ),
    );

  const findAppBundle = (root: string) =>
    Effect.gen(function* () {
      const entries = yield* fileSystem.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
      const direct = entries.find((entry) => entry.endsWith(".app"));
      if (direct !== undefined) return path.join(root, direct);
      for (const entry of entries) {
        const child = path.join(root, entry);
        const stat = yield* fileSystem.stat(child).pipe(Effect.orElseSucceed(() => null));
        if (stat?.type !== "Directory") continue;
        const nested = yield* fileSystem.readDirectory(child).pipe(Effect.orElseSucceed(() => []));
        const match = nested.find((name) => name.endsWith(".app"));
        if (match !== undefined) return path.join(child, match);
      }
      return null;
    });

  const extractMacApp = (artifactPath: string) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const staging = path.join(NodeOS.tmpdir(), `t3-app-rebuild-${now}`);
      yield* fileSystem.makeDirectory(staging, { recursive: true });
      if (artifactPath.endsWith(".zip")) {
        const exitCode = yield* runLoggedCommand({
          command: "ditto",
          args: ["-xk", artifactPath, staging],
          cwd: staging,
        });
        if (exitCode !== 0) return null;
        return yield* findAppBundle(staging);
      }
      if (artifactPath.endsWith(".dmg")) {
        const mountPoint = path.join(staging, "dmg");
        yield* fileSystem.makeDirectory(mountPoint, { recursive: true });
        const attachCode = yield* runLoggedCommand({
          command: "hdiutil",
          args: ["attach", "-nobrowse", "-readonly", "-mountpoint", mountPoint, artifactPath],
          cwd: staging,
        });
        if (attachCode !== 0) return null;
        const bundle = yield* findAppBundle(mountPoint);
        yield* runLoggedCommand({
          command: "hdiutil",
          args: ["detach", mountPoint, "-quiet"],
          cwd: staging,
        }).pipe(Effect.orElseSucceed(() => 1));
        return bundle;
      }
      return null;
    });

  const swapMacApp = (sourceApp: string, targetApp: string) =>
    Effect.gen(function* () {
      const parent = path.dirname(targetApp);
      const now = yield* Clock.currentTimeMillis;
      const { nextApp, prevApp } = resolveMacAppSwapPaths(targetApp, now);
      const removeTree = (bundle: string) =>
        runLoggedCommand({
          command: "rm",
          args: ["-rf", bundle],
          cwd: parent,
        });
      const moveBundle = (from: string, to: string) =>
        runLoggedCommand({
          command: "mv",
          args: [from, to],
          cwd: parent,
        });
      const clearCode = yield* removeTree(nextApp);
      if (clearCode !== 0) {
        yield* appendLog(`Could not clear the staged app at ${nextApp}.`);
        return false;
      }
      const copyCode = yield* runLoggedCommand({
        command: "ditto",
        args: [sourceApp, nextApp],
        cwd: parent,
      });
      if (copyCode !== 0) {
        yield* appendLog(`Could not stage the new app at ${nextApp}.`);
        return false;
      }
      const moveCurrent = yield* moveBundle(targetApp, prevApp);
      if (moveCurrent !== 0) {
        yield* appendLog(`Could not move the running app aside (${targetApp} -> ${prevApp}).`);
        return false;
      }
      const moveNext = yield* moveBundle(nextApp, targetApp);
      if (moveNext !== 0) {
        yield* appendLog(`Could not promote the staged app (${nextApp} -> ${targetApp}).`);
        const restored = yield* moveBundle(prevApp, targetApp);
        if (restored !== 0) {
          yield* appendLog(`Could not restore the running app from ${prevApp}.`);
        }
        return false;
      }
      // The process may still have files open in the backup. Leave it if rm fails.
      yield* removeTree(prevApp);
      return true;
    });

  const installLinuxAppImage = (artifactPath: string) =>
    Effect.gen(function* () {
      const current = Option.getOrUndefined(environment.appImagePath) ?? process.env.APPIMAGE;
      if (current === undefined || current.trim().length === 0) return false;
      yield* fileSystem.copyFile(artifactPath, current);
      yield* fileSystem.chmod(current, 0o755).pipe(Effect.ignore);
      return true;
    });

  const installWindowsPackage = (artifactPath: string) =>
    Effect.gen(function* () {
      const installDir = path.dirname(process.execPath);
      const spawned = yield* resolveSpawnCommand(artifactPath, ["/S", `/D=${installDir}`]);
      const exitCode = yield* runLoggedCommand({
        command: spawned.command,
        args: spawned.args,
        cwd: installDir,
        shell: spawned.shell,
      });
      return exitCode === 0;
    });

  const locateArtifact = (repoRoot: string) =>
    Effect.gen(function* () {
      const releaseDir = path.join(repoRoot, RELEASE_DIRECTORY);
      const exists = yield* fileSystem.exists(releaseDir).pipe(Effect.orElseSucceed(() => false));
      if (!exists) return null;
      const entries = yield* fileSystem
        .readDirectory(releaseDir)
        .pipe(Effect.orElseSucceed(() => []));
      const files: Array<{ name: string; mtimeMillis: number }> = [];
      for (const name of entries) {
        if (isSidecarArtifactName(name)) continue;
        const info = yield* fileSystem
          .stat(path.join(releaseDir, name))
          .pipe(Effect.orElseSucceed(() => null));
        if (info === null || info.type !== "File") continue;
        files.push({
          name,
          mtimeMillis: Option.match(info.mtime, {
            onNone: () => 0,
            onSome: (date) => date.getTime(),
          }),
        });
      }
      const name = pickBuiltArtifact(files, environment.platform);
      return name === null ? null : path.join(releaseDir, name);
    });

  const validateRepoRoot = (repoRoot: string) =>
    Effect.gen(function* () {
      const exists = yield* fileSystem.exists(repoRoot).pipe(Effect.orElseSucceed(() => false));
      if (!exists) return "Checkout does not exist.";
      const stat = yield* fileSystem.stat(repoRoot).pipe(Effect.orElseSucceed(() => null));
      if (stat?.type !== "Directory") return "Checkout is not a directory.";
      return null;
    });

  const build = (request: AppRebuildBuildRequest) =>
    Effect.gen(function* () {
      const admitted = yield* actionMutex.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* Ref.get(stateRef);
          if (isBusyStatus(current.status)) return false;
          const startedAt = yield* currentIsoTimestamp;
          yield* setState({
            status: "building",
            repoRoot: request.repoRoot,
            artifactPath: null,
            message: `Running pnpm ${BUILD_SCRIPT}`,
            logTail: [],
            startedAt,
            completedAt: null,
          });
          return true;
        }),
      );
      if (!admitted) {
        return result(false, yield* Ref.get(stateRef));
      }

      const invalid = yield* validateRepoRoot(request.repoRoot);
      if (invalid !== null) {
        const completedAt = yield* currentIsoTimestamp;
        const state = yield* updateState((current) => ({
          ...current,
          status: "error",
          message: invalid,
          completedAt,
        }));
        return result(true, state);
      }

      yield* logInfo("starting desktop artifact build", { repoRoot: request.repoRoot });
      const spawned = yield* resolveSpawnCommand("pnpm", [BUILD_SCRIPT]);
      const exitCode = yield* runLoggedCommand({
        command: spawned.command,
        args: spawned.args,
        cwd: request.repoRoot,
        shell: spawned.shell,
      }).pipe(
        Effect.catchCause((cause) =>
          appendLog(`Build process failed to start: ${String(cause)}`).pipe(Effect.as(1)),
        ),
      );

      const completedAt = yield* currentIsoTimestamp;
      if (exitCode !== 0) {
        const state = yield* updateState((current) => ({
          ...current,
          status: "error",
          message: `Desktop artifact build exited ${exitCode}.`,
          completedAt,
        }));
        yield* logWarning("desktop artifact build failed", {
          exitCode,
          repoRoot: request.repoRoot,
        });
        return result(true, state);
      }

      const artifactPath = yield* locateArtifact(request.repoRoot);
      if (artifactPath === null) {
        const state = yield* updateState((current) => ({
          ...current,
          status: "error",
          message: `Build finished but no artifact was found in ${RELEASE_DIRECTORY}/.`,
          completedAt,
        }));
        return result(true, state);
      }

      const state = yield* updateState((current) => ({
        ...current,
        status: "built",
        artifactPath,
        message: "Desktop artifact is ready to install.",
        completedAt,
      }));
      yield* logInfo("desktop artifact build finished", { artifactPath });
      return result(true, state);
    });

  const install = Effect.gen(function* () {
    const admitted = yield* actionMutex.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(stateRef);
        if (isBusyStatus(current.status)) return false;
        if (current.artifactPath === null) return false;
        if (current.status !== "built" && current.status !== "awaiting-relaunch") return false;
        yield* setState({
          ...current,
          status: "installing",
          message: "Installing the built artifact.",
        });
        return true;
      }),
    );
    if (!admitted) {
      return result(false, yield* Ref.get(stateRef));
    }

    const current = yield* Ref.get(stateRef);
    const artifactPath = current.artifactPath;
    if (artifactPath === null) {
      return result(false, current);
    }

    if (!environment.isPackaged) {
      const completedAt = yield* currentIsoTimestamp;
      const state = yield* updateState((state) => ({
        ...state,
        status: "error",
        message: "Install requires a packaged desktop build. The artifact is on disk.",
        completedAt,
      }));
      return result(true, state);
    }

    const installed = yield* Effect.gen(function* () {
      if (environment.platform === "darwin") {
        const targetApp = resolveRunningAppBundlePath(process.execPath, path);
        if (targetApp === null) return false;
        const sourceApp = yield* extractMacApp(artifactPath);
        if (sourceApp === null) return false;
        return yield* swapMacApp(sourceApp, targetApp);
      }
      if (environment.platform === "linux") {
        return yield* installLinuxAppImage(artifactPath);
      }
      if (environment.platform === "win32") {
        return yield* installWindowsPackage(artifactPath);
      }
      return false;
    }).pipe(
      Effect.catchCause((cause) =>
        logError("desktop artifact install failed", { cause }).pipe(Effect.as(false)),
      ),
    );

    const completedAt = yield* currentIsoTimestamp;
    if (!installed) {
      const state = yield* updateState((state) => ({
        ...state,
        status: "error",
        message: "The built artifact could not be installed over the running app.",
        completedAt,
      }));
      return result(true, state);
    }

    const state = yield* updateState((state) => ({
      ...state,
      status: "awaiting-relaunch",
      message: "Install finished. Relaunch to start the new build.",
      completedAt,
    }));
    yield* logInfo("desktop artifact installed", { artifactPath });
    return result(true, state);
  });

  const relaunch: Effect.Effect<
    AppRebuildActionResult,
    never,
    DesktopLifecycle.DesktopLifecycle | DesktopLifecycle.DesktopLifecycleRuntimeServices
  > = Effect.gen(function* () {
    const current = yield* Ref.get(stateRef);
    if (isBusyStatus(current.status)) {
      return result(false, current);
    }
    const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
    yield* lifecycle.relaunch("app-rebuild");
    return result(true, yield* Ref.get(stateRef));
  });

  return DesktopAppRebuild.of({
    getState: Ref.get(stateRef),
    build,
    install,
    relaunch,
  });
});

export const layer = Layer.effect(DesktopAppRebuild, make);
