import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";

import * as ElectronPowerSaveBlocker from "../electron/ElectronPowerSaveBlocker.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopKeepAwake from "./DesktopKeepAwake.ts";

function makePowerSaveBlockerLayer(state: {
  readonly nextId: Ref.Ref<number>;
  readonly started: Ref.Ref<ReadonlySet<number>>;
  readonly starts: Ref.Ref<ReadonlyArray<string>>;
  readonly stops: Ref.Ref<ReadonlyArray<number>>;
}) {
  return Layer.succeed(
    ElectronPowerSaveBlocker.ElectronPowerSaveBlocker,
    ElectronPowerSaveBlocker.ElectronPowerSaveBlocker.of({
      start: (type) =>
        Effect.gen(function* () {
          const id = yield* Ref.updateAndGet(state.nextId, (value) => value + 1);
          yield* Ref.update(state.started, (ids) => new Set([...ids, id]));
          yield* Ref.update(state.starts, (types) => [...types, type]);
          return id;
        }),
      stop: (id) =>
        Effect.gen(function* () {
          const started = yield* Ref.get(state.started);
          if (!started.has(id)) return false;
          yield* Ref.update(state.started, (ids) => {
            const next = new Set(ids);
            next.delete(id);
            return next;
          });
          yield* Ref.update(state.stops, (ids) => [...ids, id]);
          return true;
        }),
      isStarted: (id) => Ref.get(state.started).pipe(Effect.map((ids) => ids.has(id))),
    }),
  );
}

function makeLayer(
  clientSettings: Option.Option<ClientSettings>,
  powerState: {
    readonly nextId: Ref.Ref<number>;
    readonly started: Ref.Ref<ReadonlySet<number>>;
    readonly starts: Ref.Ref<ReadonlyArray<string>>;
    readonly stops: Ref.Ref<ReadonlyArray<number>>;
  },
) {
  return DesktopKeepAwake.layer.pipe(
    Layer.provideMerge(makePowerSaveBlockerLayer(powerState)),
    Layer.provideMerge(DesktopClientSettings.layerTest(clientSettings)),
  );
}

describe("DesktopKeepAwake", () => {
  it.effect("configure starts a blocker when keepAwake is enabled", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const nextId = yield* Ref.make(0);
        const started = yield* Ref.make<ReadonlySet<number>>(new Set());
        const starts = yield* Ref.make<ReadonlyArray<string>>([]);
        const stops = yield* Ref.make<ReadonlyArray<number>>([]);

        yield* Effect.gen(function* () {
          const keepAwake = yield* DesktopKeepAwake.DesktopKeepAwake;
          yield* keepAwake.configure;
          assert.deepEqual(yield* Ref.get(starts), ["prevent-app-suspension"]);
          assert.equal((yield* Ref.get(started)).size, 1);
        }).pipe(
          Effect.provide(
            makeLayer(
              Option.some({
                ...DEFAULT_CLIENT_SETTINGS,
                keepAwake: true,
              }),
              { nextId, started, starts, stops },
            ),
          ),
        );
      }),
    ),
  );

  it.effect("configure leaves sleep alone when keepAwake is off", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const nextId = yield* Ref.make(0);
        const started = yield* Ref.make<ReadonlySet<number>>(new Set());
        const starts = yield* Ref.make<ReadonlyArray<string>>([]);
        const stops = yield* Ref.make<ReadonlyArray<number>>([]);

        yield* Effect.gen(function* () {
          const keepAwake = yield* DesktopKeepAwake.DesktopKeepAwake;
          yield* keepAwake.configure;
          assert.deepEqual(yield* Ref.get(starts), []);
          assert.equal((yield* Ref.get(started)).size, 0);
        }).pipe(
          Effect.provide(
            makeLayer(Option.some(DEFAULT_CLIENT_SETTINGS), { nextId, started, starts, stops }),
          ),
        );
      }),
    ),
  );

  it.effect("setEnabled is idempotent while enabled", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const nextId = yield* Ref.make(0);
        const started = yield* Ref.make<ReadonlySet<number>>(new Set());
        const starts = yield* Ref.make<ReadonlyArray<string>>([]);
        const stops = yield* Ref.make<ReadonlyArray<number>>([]);

        yield* Effect.gen(function* () {
          const keepAwake = yield* DesktopKeepAwake.DesktopKeepAwake;
          yield* keepAwake.setEnabled(true);
          yield* keepAwake.setEnabled(true);
          assert.deepEqual(yield* Ref.get(starts), ["prevent-app-suspension"]);
          assert.deepEqual(yield* Ref.get(stops), []);
          assert.equal((yield* Ref.get(started)).size, 1);
        }).pipe(Effect.provide(makeLayer(Option.none(), { nextId, started, starts, stops })));
      }),
    ),
  );

  it.effect("setEnabled(false) stops an active blocker", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const nextId = yield* Ref.make(0);
        const started = yield* Ref.make<ReadonlySet<number>>(new Set());
        const starts = yield* Ref.make<ReadonlyArray<string>>([]);
        const stops = yield* Ref.make<ReadonlyArray<number>>([]);

        yield* Effect.gen(function* () {
          const keepAwake = yield* DesktopKeepAwake.DesktopKeepAwake;
          yield* keepAwake.setEnabled(true);
          yield* keepAwake.setEnabled(false);
          assert.deepEqual(yield* Ref.get(starts), ["prevent-app-suspension"]);
          assert.deepEqual(yield* Ref.get(stops), [1]);
          assert.equal((yield* Ref.get(started)).size, 0);
        }).pipe(Effect.provide(makeLayer(Option.none(), { nextId, started, starts, stops })));
      }),
    ),
  );

  it.effect("scope close releases an active blocker", () =>
    Effect.gen(function* () {
      const nextId = yield* Ref.make(0);
      const started = yield* Ref.make<ReadonlySet<number>>(new Set());
      const starts = yield* Ref.make<ReadonlyArray<string>>([]);
      const stops = yield* Ref.make<ReadonlyArray<number>>([]);
      const scope = yield* Scope.make();

      const context = yield* Layer.buildWithScope(
        makeLayer(Option.none(), { nextId, started, starts, stops }),
        scope,
      );
      const keepAwake = Context.get(context, DesktopKeepAwake.DesktopKeepAwake);
      yield* keepAwake.setEnabled(true);
      assert.equal((yield* Ref.get(started)).size, 1);

      yield* Scope.close(scope, Exit.void);
      assert.deepEqual(yield* Ref.get(stops), [1]);
      assert.equal((yield* Ref.get(started)).size, 0);
    }),
  );
});
