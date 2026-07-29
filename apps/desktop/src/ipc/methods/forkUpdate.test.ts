import { assert, describe, it } from "@effect/vitest";
import type { ForkUpdateState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ForkUpdater from "../../updates/ForkUpdater.ts";
import { getForkUpdateDefaults } from "./forkUpdate.ts";

const idleState: ForkUpdateState = {
  status: "idle",
  behindCount: 0,
  branch: "",
};

const makeForkUpdaterLayer = (embeddedRepoRoot: string | null) =>
  Layer.succeed(
    ForkUpdater.ForkUpdater,
    ForkUpdater.ForkUpdater.of({
      getState: Effect.succeed(idleState),
      emitState: Effect.void,
      check: () => Effect.succeed(idleState),
      start: Effect.succeed(idleState),
      rebuild: Effect.succeed(idleState),
      finalize: Effect.succeed(idleState),
      refreshRepoRoot: Effect.succeed(idleState),
      validateRepoRoot: () => Effect.succeed({ valid: true }),
      // Mirrors packaged getDefaults (FileSystem.readFileString) — async work that
      // would throw AsyncFiberError under Effect.runSync / sendSync.
      getDefaults: Effect.promise(() => Promise.resolve({ embeddedRepoRoot })),
      configure: Effect.void,
    }),
  );

describe("getForkUpdateDefaults", () => {
  it.effect("resolves async embedded defaults through the invoke handler", () =>
    Effect.gen(function* () {
      const result = yield* getForkUpdateDefaults.handler(undefined);
      assert.deepEqual(result, { embeddedRepoRoot: "/Users/me/t3code" });
    }).pipe(Effect.provide(makeForkUpdaterLayer("/Users/me/t3code"))),
  );

  it("rejects Effect.runSync when defaults resolution is async", () => {
    assert.throws(() => {
      Effect.runSync(
        getForkUpdateDefaults
          .handler(undefined)
          .pipe(Effect.provide(makeForkUpdaterLayer("/Users/me/t3code"))),
      );
    }, /asynchronous Effect was executed with Effect\.runSync/u);
  });
});
