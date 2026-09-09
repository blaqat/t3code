import { type ClientSettings } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import * as DesktopObservability from "../app/DesktopObservability.ts";
import * as ElectronPowerSaveBlocker from "../electron/ElectronPowerSaveBlocker.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";

const KEEP_AWAKE_BLOCKER_TYPE = "prevent-app-suspension" as const;

export class DesktopKeepAwake extends Context.Service<
  DesktopKeepAwake,
  {
    readonly setEnabled: (enabled: boolean) => Effect.Effect<void>;
    readonly configure: Effect.Effect<void>;
  }
>()("@t3tools/desktop/power/DesktopKeepAwake") {}

const { logInfo: logKeepAwakeInfo } =
  DesktopObservability.makeComponentLogger("desktop-keep-awake");

const make = Effect.gen(function* () {
  const powerSaveBlocker = yield* ElectronPowerSaveBlocker.ElectronPowerSaveBlocker;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const blockerIdRef = yield* Ref.make<Option.Option<number>>(Option.none());

  const stopBlocker = Effect.gen(function* () {
    const current = yield* Ref.getAndSet(blockerIdRef, Option.none());
    if (Option.isNone(current)) return;
    const started = yield* powerSaveBlocker.isStarted(current.value);
    if (started) {
      yield* powerSaveBlocker.stop(current.value);
    }
  }).pipe(Effect.withSpan("desktop.keepAwake.stop"));

  const setEnabled = Effect.fn("desktop.keepAwake.setEnabled")(function* (enabled: boolean) {
    if (!enabled) {
      const wasEnabled = Option.isSome(yield* Ref.get(blockerIdRef));
      yield* stopBlocker;
      if (wasEnabled) {
        yield* logKeepAwakeInfo("keep-awake disabled");
      }
      return;
    }

    const current = yield* Ref.get(blockerIdRef);
    if (Option.isSome(current) && (yield* powerSaveBlocker.isStarted(current.value))) {
      return;
    }

    // Previous id may be stale if the OS released it; clear before starting.
    yield* stopBlocker;
    const id = yield* powerSaveBlocker.start(KEEP_AWAKE_BLOCKER_TYPE);
    yield* Ref.set(blockerIdRef, Option.some(id));
    yield* logKeepAwakeInfo("keep-awake enabled", { blockerId: id });
  });

  yield* Effect.addFinalizer(() => stopBlocker.pipe(Effect.ignore));

  return DesktopKeepAwake.of({
    setEnabled,
    configure: Effect.gen(function* () {
      const settings = yield* clientSettings.get.pipe(
        Effect.catch(() => Effect.succeed(Option.none<ClientSettings>())),
      );
      const enabled = Option.match(settings, {
        onNone: () => false,
        onSome: (value) => value.keepAwake,
      });
      yield* setEnabled(enabled);
    }).pipe(Effect.withSpan("desktop.keepAwake.configure")),
  });
});

export const layer = Layer.effect(DesktopKeepAwake, make);
