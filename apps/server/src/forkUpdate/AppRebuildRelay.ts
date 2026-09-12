import type {
  AppRebuildArtifactState,
  AppRebuildRelayReportStateInput,
  AppRebuildRelayRequest,
  AppRebuildRelayRequestResult,
  AppRebuildRelayState,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

const idleState: AppRebuildArtifactState = {
  status: "idle",
  repoRoot: null,
  artifactPath: null,
  message: null,
  logTail: [],
  startedAt: null,
  completedAt: null,
};

function isExecutorBusy(status: AppRebuildArtifactState["status"]): boolean {
  return status === "building" || status === "installing";
}

/** Accepted but not yet acked: another client must not replace this reservation. */
function isPendingExecutorAck(current: AppRebuildRelayState): boolean {
  return current.activeRequestId !== null && current.state.status === "idle";
}

export interface AppRebuildRelayShape {
  readonly getState: Effect.Effect<AppRebuildRelayState>;
  readonly subscribeState: Effect.Effect<{
    readonly latest: AppRebuildRelayState;
    readonly changes: Stream.Stream<AppRebuildRelayState>;
  }>;
  readonly request: (
    request: AppRebuildRelayRequest,
  ) => Effect.Effect<AppRebuildRelayRequestResult>;
  readonly reportState: (input: AppRebuildRelayReportStateInput) => Effect.Effect<void>;
  readonly listen: Effect.Effect<Stream.Stream<AppRebuildRelayRequest>>;
}

export class AppRebuildRelay extends Context.Service<AppRebuildRelay, AppRebuildRelayShape>()(
  "t3/forkUpdate/AppRebuildRelay",
) {}

export const layer: Layer.Layer<AppRebuildRelay> = Layer.effect(
  AppRebuildRelay,
  Effect.gen(function* () {
    const state = yield* SubscriptionRef.make<AppRebuildRelayState>({
      state: idleState,
      desktopConnected: false,
      activeRequestId: null,
    });
    // Queue keeps a request until the executor takes it. PubSub would drop the
    // first publish when listen() has marked the desktop connected but the
    // stream subscriber is not attached yet.
    const requests = yield* Queue.unbounded<AppRebuildRelayRequest>();
    const desktopListeners = yield* Ref.make(0);

    const listen = Effect.gen(function* () {
      yield* Ref.update(desktopListeners, (count) => count + 1);
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        desktopConnected: true,
      }));
      return Stream.fromQueue(requests).pipe(
        Stream.ensuring(
          Effect.gen(function* () {
            const remaining = yield* Ref.modify(
              desktopListeners,
              (count) => [Math.max(0, count - 1), Math.max(0, count - 1)] as const,
            );
            if (remaining === 0) {
              yield* SubscriptionRef.update(state, (current) => ({
                ...current,
                desktopConnected: false,
                activeRequestId: current.state.status === "idle" ? null : current.activeRequestId,
              }));
            }
          }),
        ),
      );
    });

    const getState = SubscriptionRef.get(state);
    const subscribeState = Effect.gen(function* () {
      const latest = yield* getState;
      return { latest, changes: SubscriptionRef.changes(state) };
    });

    const request = Effect.fn("forkUpdate.appRebuild.request")(function* (
      input: AppRebuildRelayRequest,
    ) {
      const current = yield* getState;
      if (!current.desktopConnected) return { ...current, accepted: false };
      if (isExecutorBusy(current.state.status) || isPendingExecutorAck(current)) {
        return { ...current, accepted: false };
      }

      const next: AppRebuildRelayState = {
        ...current,
        activeRequestId: input.requestId,
        state:
          input.action === "build" && input.repoRoot !== null
            ? { ...current.state, repoRoot: input.repoRoot }
            : current.state,
      };
      yield* SubscriptionRef.set(state, next);
      yield* Queue.offer(requests, input);
      return { ...next, accepted: true };
    });

    const reportState = Effect.fn("forkUpdate.appRebuild.reportState")(function* (
      input: AppRebuildRelayReportStateInput,
    ) {
      const current = yield* getState;
      if (
        input.requestId !== null &&
        current.activeRequestId !== null &&
        input.requestId !== current.activeRequestId
      ) {
        return;
      }
      yield* SubscriptionRef.set(state, {
        ...current,
        state: input.state,
        activeRequestId: input.requestId === null ? current.activeRequestId : input.requestId,
      });
    });

    return { getState, subscribeState, request, reportState, listen };
  }),
);
