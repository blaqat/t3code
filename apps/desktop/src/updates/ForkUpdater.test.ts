import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ForkUpdateState } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/unstable/process/ChildProcess";
import * as ChildProcessSpawner from "effect/unstable/process/ChildProcessSpawner";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as ForkUpdater from "./ForkUpdater.ts";

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(
      ChildProcess.make("git", [...args], { cwd, stdin: "ignore" }),
    );
    const [stdout, exitCode] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode.pipe(Effect.map(Number)),
      ],
      { concurrency: "unbounded" },
    );
    return { stdout, exitCode } as const;
  }).pipe(Effect.scoped);

const gitOrDie = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const result = yield* git(cwd, args);
    if (result.exitCode !== 0) {
      return yield* Effect.die(
        new Error(`git ${args.join(" ")} failed with exit code ${result.exitCode} in ${cwd}`),
      );
    }
    return result.stdout;
  });

interface ForkFixture {
  readonly baseDir: string;
  readonly workDir: string;
  readonly upstreamWorkDir: string;
}

const makeForkFixture = Effect.acquireRelease(
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fileSystem.makeTempDirectory({ prefix: "t3-fork-updater-" });
    const bareDir = path.join(baseDir, "upstream.git");
    yield* gitOrDie(baseDir, ["init", "--bare", "-b", "main", bareDir]);

    const workDir = path.join(baseDir, "work");
    yield* gitOrDie(baseDir, ["clone", bareDir, workDir]);
    yield* gitOrDie(workDir, ["config", "user.email", "fork-updater@example.com"]);
    yield* gitOrDie(workDir, ["config", "user.name", "Fork Updater Test"]);
    yield* gitOrDie(workDir, ["remote", "rename", "origin", "upstream"]);
    yield* fileSystem.writeFileString(path.join(workDir, "app.txt"), "base\n");
    yield* gitOrDie(workDir, ["add", "app.txt"]);
    yield* gitOrDie(workDir, ["commit", "-m", "base"]);
    yield* gitOrDie(workDir, ["push", "upstream", "main"]);

    const upstreamWorkDir = path.join(baseDir, "upstream-work");
    yield* gitOrDie(baseDir, ["clone", bareDir, upstreamWorkDir]);
    yield* gitOrDie(upstreamWorkDir, ["config", "user.email", "fork-updater@example.com"]);
    yield* gitOrDie(upstreamWorkDir, ["config", "user.name", "Fork Updater Test"]);

    return { baseDir, workDir, upstreamWorkDir } satisfies ForkFixture;
  }),
  (fixture) =>
    Effect.flatMap(FileSystem.FileSystem, (fileSystem) =>
      fileSystem.remove(fixture.baseDir, { recursive: true }).pipe(Effect.ignore),
    ),
);

const commitUpstreamChange = Effect.fn("commitUpstreamChange")(function* (
  fixture: ForkFixture,
  file: string,
  content: string,
  message: string,
  branch = "main",
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const current = (yield* gitOrDie(fixture.upstreamWorkDir, [
    "rev-parse",
    "--abbrev-ref",
    "HEAD",
  ])).trim();
  if (current !== branch) {
    const hasBranch = yield* git(fixture.upstreamWorkDir, [
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${branch}`,
    ]);
    if (hasBranch.exitCode === 0) {
      yield* gitOrDie(fixture.upstreamWorkDir, ["checkout", branch]);
    } else {
      yield* gitOrDie(fixture.upstreamWorkDir, ["checkout", "-b", branch]);
    }
  }
  yield* fileSystem.writeFileString(path.join(fixture.upstreamWorkDir, file), content);
  yield* gitOrDie(fixture.upstreamWorkDir, ["add", file]);
  yield* gitOrDie(fixture.upstreamWorkDir, ["commit", "-m", message]);
  yield* gitOrDie(fixture.upstreamWorkDir, ["push", "-u", "origin", branch]);
});

const commitLocalChange = Effect.fn("commitLocalChange")(function* (
  fixture: ForkFixture,
  file: string,
  content: string,
  message: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.writeFileString(path.join(fixture.workDir, file), content);
  yield* gitOrDie(fixture.workDir, ["add", file]);
  yield* gitOrDie(fixture.workDir, ["commit", "-m", message]);
});

function makeHarness(options: {
  readonly repoRoot?: string | undefined;
  readonly clientSettings?: ClientSettings | undefined;
}) {
  const sentStates: ForkUpdateState[] = [];
  let quitCount = 0;

  const windowLayer = Layer.succeed(ElectronWindow.ElectronWindow, {
    create: () => Effect.die("unexpected BrowserWindow creation"),
    main: Effect.succeed(Option.none()),
    currentMainOrFirst: Effect.succeed(Option.none()),
    focusedMainOrFirst: Effect.succeed(Option.none()),
    setMain: () => Effect.void,
    clearMain: () => Effect.void,
    reveal: () => Effect.void,
    sendAll: (_channel, state) =>
      Effect.sync(() => {
        sentStates.push(state as ForkUpdateState);
      }),
    destroyAll: Effect.void,
    syncAllAppearance: () => Effect.void,
  } satisfies ElectronWindow.ElectronWindow["Service"]);

  const appLayer = Layer.succeed(ElectronApp.ElectronApp, {
    metadata: Effect.die("unexpected metadata read"),
    name: Effect.succeed("T3 Code"),
    whenReady: Effect.void,
    quit: Effect.sync(() => {
      quitCount += 1;
    }),
    exit: () => Effect.void,
    relaunch: () => Effect.void,
    setPath: () => Effect.void,
    setName: () => Effect.void,
    setAboutPanelOptions: () => Effect.void,
    setAppUserModelId: () => Effect.void,
    requestSingleInstanceLock: Effect.succeed(true),
    getAppMetrics: Effect.succeed([]),
    isDefaultProtocolClient: () => Effect.succeed(false),
    setAsDefaultProtocolClient: () => Effect.succeed(true),
    setDesktopName: () => Effect.void,
    setDockIcon: () => Effect.void,
    appendCommandLineSwitch: () => Effect.void,
    onBeforeQuitForUpdate: () => Effect.void,
    on: () => Effect.void,
  } satisfies ElectronApp.ElectronApp["Service"]);

  const configLayer = DesktopConfig.layerTest(
    options.repoRoot === undefined ? {} : { T3CODE_REPO_ROOT: options.repoRoot },
  );

  const environmentLayer = DesktopEnvironment.layer({
    dirname: "/repo/apps/desktop/src",
    homeDirectory: "/tmp",
    platform: "darwin",
    processArch: "x64",
    appVersion: "1.2.3",
    appPath: "/repo",
    isPackaged: false,
    resourcesPath: "/missing/resources",
    runningUnderArm64Translation: false,
  }).pipe(Layer.provide(configLayer));

  const layer = ForkUpdater.layer.pipe(
    Layer.provideMerge(windowLayer),
    Layer.provideMerge(appLayer),
    Layer.provideMerge(configLayer),
    Layer.provideMerge(environmentLayer),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      DesktopClientSettings.layerTest(
        options.clientSettings === undefined ? Option.none() : Option.some(options.clientSettings),
      ),
    ),
  );

  return {
    layer,
    sentStates,
    quitCount: () => quitCount,
  };
}

describe("ForkUpdater", () => {
  it.effect("detects how far the checkout is behind upstream/main", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        yield* commitUpstreamChange(fixture, "app.txt", "change 1\n", "upstream 1");
        yield* commitUpstreamChange(fixture, "other.txt", "other\n", "upstream 2");

        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.check("test");
          assert.equal(state.status, "behind");
          assert.equal(state.behindCount, 2);
          assert.equal(state.branch, "main");
          assert.isDefined(state.upstreamTip);
          assert.equal(state.upstreamTip!.length, 40);
          assert.include(state.commitSummary ?? "", "upstream 1");
          assert.include(state.commitSummary ?? "", "upstream 2");
          assert.deepEqual(harness.sentStates.at(-1), state);
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("runs startup and recurring poll checks on the test clock", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        yield* commitUpstreamChange(fixture, "app.txt", "change 1\n", "upstream 1");

        const harness = makeHarness({ repoRoot: fixture.workDir });
        // Git fetch/rev-list is real async; TestClock only advances Effect.sleep.
        const waitForBehindCount = (behindCount: number) =>
          Effect.gen(function* () {
            for (let attempt = 0; attempt < 100; attempt++) {
              const last = harness.sentStates.at(-1);
              if (last?.status === "behind" && last.behindCount === behindCount) {
                return last;
              }
              yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)));
            }
            return yield* Effect.die(new Error(`timed out waiting for behindCount=${behindCount}`));
          });

        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          assert.equal(harness.sentStates.length, 0);

          yield* TestClock.adjust(Duration.seconds(10));
          yield* waitForBehindCount(1);

          yield* commitUpstreamChange(fixture, "other.txt", "other\n", "upstream 2");
          yield* TestClock.adjust(Duration.minutes(4));
          yield* waitForBehindCount(2);
        }).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("poll checks skip while awaiting-close", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const binDir = path.join(fixture.workDir, "node_modules", ".bin");
        yield* fileSystem.makeDirectory(binDir, { recursive: true });
        const localVp = path.join(binDir, "vp");
        yield* fileSystem.writeFileString(
          localVp,
          `#!/bin/sh\nprintf 'stub-vp %s\\n' "$*" >&2\nexit 0\n`,
        );
        yield* Effect.promise(() =>
          import("node:fs/promises").then((fs) => fs.chmod(localVp, 0o755)),
        );
        yield* commitUpstreamChange(fixture, "app.txt", "change 1\n", "upstream 1");

        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const rebuilt = yield* forkUpdater.rebuild;
          assert.equal(rebuilt.status, "awaiting-close");
          const statesBeforePoll = harness.sentStates.length;

          yield* TestClock.adjust(Duration.minutes(4));
          assert.equal(harness.sentStates.length, statesBeforePoll);
          assert.equal((yield* forkUpdater.getState).status, "awaiting-close");
        }).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("publishes idle when the checkout is up to date", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;

        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.check("test");
          assert.equal(state.status, "idle");
          assert.equal(state.behindCount, 0);
          assert.isUndefined(state.upstreamTip);
          assert.isUndefined(state.commitSummary);
          assert.deepEqual(harness.sentStates.at(-1), state);
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("aborts a conflicting merge and reports conflicted files", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        yield* commitUpstreamChange(fixture, "app.txt", "upstream change\n", "upstream change");
        yield* commitLocalChange(fixture, "app.txt", "local change\n", "local change");

        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const behind = yield* forkUpdater.check("test");
          assert.equal(behind.status, "behind");
          assert.equal(behind.behindCount, 1);

          const state = yield* forkUpdater.start;
          assert.equal(state.status, "error");
          assert.deepEqual(state.conflictedFiles, ["app.txt"]);
          assert.include(state.error ?? "", "app.txt");
        }).pipe(Effect.provide(harness.layer));

        const mergeHead = yield* git(fixture.workDir, [
          "rev-parse",
          "-q",
          "--verify",
          "MERGE_HEAD",
        ]);
        assert.notEqual(mergeHead.exitCode, 0);
        const status = yield* gitOrDie(fixture.workDir, ["status", "--porcelain"]);
        assert.equal(status.trim(), "");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("uses forkUpdateRepoRoot client setting when env override is absent", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        yield* commitUpstreamChange(fixture, "app.txt", "change 1\n", "upstream 1");

        const harness = makeHarness({
          clientSettings: {
            ...DEFAULT_CLIENT_SETTINGS,
            forkUpdateRepoRoot: fixture.workDir,
          },
        });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.check("test");
          assert.equal(state.status, "behind");
          assert.equal(state.behindCount, 1);
          assert.isDefined(state.repoRoot);
          assert.notEqual(state.repoRoot!.length, 0);
          const validated = yield* forkUpdater.validateRepoRoot(fixture.workDir);
          assert.equal(state.repoRoot, validated.resolvedRoot);
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("checks and merges the configured forkUpdateUpstreamBranch", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        yield* commitUpstreamChange(
          fixture,
          "feature.txt",
          "feature\n",
          "feature commit",
          "feature/try-me",
        );

        const harness = makeHarness({
          repoRoot: fixture.workDir,
          clientSettings: {
            ...DEFAULT_CLIENT_SETTINGS,
            forkUpdateUpstreamBranch: "feature/try-me",
          },
        });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.check("test");
          assert.equal(state.status, "behind");
          assert.equal(state.behindCount, 1);
          assert.include(state.commitSummary ?? "", "feature commit");
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("prefers T3CODE_REPO_ROOT env over forkUpdateRepoRoot client setting", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        const fileSystem = yield* FileSystem.FileSystem;
        const otherDir = yield* fileSystem.makeTempDirectory({ prefix: "t3-fork-updater-other-" });
        yield* commitUpstreamChange(fixture, "app.txt", "change 1\n", "upstream 1");

        const harness = makeHarness({
          repoRoot: fixture.workDir,
          clientSettings: {
            ...DEFAULT_CLIENT_SETTINGS,
            forkUpdateRepoRoot: otherDir,
          },
        });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.check("test");
          assert.equal(state.status, "behind");
          assert.equal(state.behindCount, 1);
          const validated = yield* forkUpdater.validateRepoRoot(fixture.workDir);
          assert.equal(state.repoRoot, validated.resolvedRoot);
          assert.deepEqual(harness.sentStates.at(-1)?.repoRoot, validated.resolvedRoot);
        }).pipe(Effect.provide(harness.layer));

        yield* fileSystem.remove(otherDir, { recursive: true }).pipe(Effect.ignore);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("exposes the resolved checkout root on getState after configure", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;

        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.getState;
          assert.equal(state.status, "idle");
          const validated = yield* forkUpdater.validateRepoRoot(fixture.workDir);
          assert.equal(state.repoRoot, validated.resolvedRoot);
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("validates configured git repository paths", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        const fileSystem = yield* FileSystem.FileSystem;
        const missingDir = yield* fileSystem.makeTempDirectory({
          prefix: "t3-fork-updater-missing-",
        });
        yield* fileSystem.remove(missingDir, { recursive: true });

        const harness = makeHarness({});
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          const valid = yield* forkUpdater.validateRepoRoot(fixture.workDir);
          assert.isTrue(valid.valid);
          assert.isDefined(valid.resolvedRoot);
          assert.notEqual(valid.resolvedRoot!.length, 0);

          const missing = yield* forkUpdater.validateRepoRoot(missingDir);
          assert.isFalse(missing.valid);
          assert.include(missing.error ?? "", "does not exist");

          const nonGitDir = yield* fileSystem.makeTempDirectory({
            prefix: "t3-fork-updater-nogit-",
          });
          const invalid = yield* forkUpdater.validateRepoRoot(nonGitDir);
          assert.isFalse(invalid.valid);
          assert.include(invalid.error ?? "", "Git repository");

          yield* fileSystem.remove(nonGitDir, { recursive: true }).pipe(Effect.ignore);
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("stays idle outside a git checkout", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const nonGitDir = yield* fileSystem.makeTempDirectory({ prefix: "t3-fork-updater-nogit-" });

        const harness = makeHarness({ repoRoot: nonGitDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const state = yield* forkUpdater.check("test");
          assert.equal(state.status, "idle");
          assert.equal(harness.sentStates.length, 0);

          const started = yield* forkUpdater.start;
          assert.equal(started.status, "idle");
          assert.equal(harness.quitCount(), 0);

          const rebuilt = yield* forkUpdater.rebuild;
          assert.equal(rebuilt.status, "error");
          assert.include(rebuilt.error ?? "", "repo root");
          assert.equal(harness.sentStates.at(-1)?.status, "error");
          assert.equal(harness.quitCount(), 0);
        }).pipe(Effect.provide(harness.layer));

        yield* fileSystem.remove(nonGitDir, { recursive: true }).pipe(Effect.ignore);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("rebuilds via checkout-local node_modules/.bin/vp", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const binDir = path.join(fixture.workDir, "node_modules", ".bin");
        yield* fileSystem.makeDirectory(binDir, { recursive: true });
        const localVp = path.join(binDir, "vp");
        // Minimal shim: succeed for the rebuild spawn without running a real build.
        yield* fileSystem.writeFileString(
          localVp,
          `#!/bin/sh\nprintf 'stub-vp %s\\n' "$*" >&2\nexit 0\n`,
        );
        yield* Effect.promise(() =>
          import("node:fs/promises").then((fs) => fs.chmod(localVp, 0o755)),
        );

        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          const rebuilt = yield* forkUpdater.rebuild;
          assert.equal(rebuilt.status, "awaiting-close");
          assert.equal(harness.sentStates.at(-1)?.status, "awaiting-close");

          // A later behind-check must not clear the sticky relaunch state.
          const checked = yield* forkUpdater.check("test-after-rebuild");
          assert.equal(checked.status, "awaiting-close");
          assert.equal(harness.sentStates.at(-1)?.status, "awaiting-close");
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reports a clear error when vp is missing from the checkout and PATH", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeForkFixture;
        const harness = makeHarness({ repoRoot: fixture.workDir });
        yield* Effect.gen(function* () {
          const forkUpdater = yield* ForkUpdater.ForkUpdater;
          yield* forkUpdater.configure;

          // Ensure PATH cannot accidentally resolve a global vp during the test.
          const previousPath = process.env.PATH;
          process.env.PATH = "/usr/bin:/bin";
          try {
            const rebuilt = yield* forkUpdater.rebuild;
            assert.equal(rebuilt.status, "error");
            assert.include(rebuilt.error ?? "", "Could not find `vp`");
            assert.include(rebuilt.error ?? "", "node_modules/.bin");
          } finally {
            if (previousPath === undefined) {
              delete process.env.PATH;
            } else {
              process.env.PATH = previousPath;
            }
          }
        }).pipe(Effect.provide(harness.layer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});
