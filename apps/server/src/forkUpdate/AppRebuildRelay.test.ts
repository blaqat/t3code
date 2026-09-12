import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as AppRebuildRelay from "./AppRebuildRelay.ts";

const makeRelay = Effect.service(AppRebuildRelay.AppRebuildRelay).pipe(
  Effect.provide(AppRebuildRelay.layer),
);

const request = {
  requestId: "request-1",
  action: "build" as const,
  repoRoot: "/forks/t3code",
};

const builtState = {
  status: "built" as const,
  repoRoot: "/forks/t3code",
  artifactPath: "/tmp/T3.app.zip",
  message: "Build complete",
  logTail: ["done"],
  startedAt: "2026-09-11T12:00:00.000Z",
  completedAt: "2026-09-11T12:01:00.000Z",
};

it.effect("keeps requests local when no desktop executor is listening", () =>
  Effect.gen(function* () {
    const relay = yield* makeRelay;
    const result = yield* relay.request(request);

    expect(result.accepted).toBe(false);
    expect(result.desktopConnected).toBe(false);
    expect(result.activeRequestId).toBe(null);
    expect(result.state.status).toBe("idle");
  }),
);

it.effect("accepts a request, reports executor state, and exposes presence", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const relay = yield* makeRelay;
      const requests = yield* relay.listen;
      const requestFiber = yield* Stream.runHead(requests).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;

      expect((yield* relay.getState).desktopConnected).toBe(true);
      const accepted = yield* relay.request(request);
      const received = yield* Fiber.join(requestFiber);

      expect(accepted.accepted).toBe(true);
      expect(accepted.activeRequestId).toBe(request.requestId);
      expect(Option.getOrNull(received)).toEqual(request);

      yield* relay.reportState({
        role: "desktop",
        requestId: request.requestId,
        state: builtState,
      });
      expect((yield* relay.getState).state).toEqual(builtState);
    }),
  ),
);

it.effect("delivers a request published before the executor subscribes", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const relay = yield* makeRelay;
      const requests = yield* relay.listen;
      const accepted = yield* relay.request(request);
      const received = yield* Stream.runHead(requests);

      expect(accepted.accepted).toBe(true);
      expect(Option.getOrNull(received)).toEqual(request);
    }),
  ),
);

it.effect("rejects a second request until the executor reports", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const relay = yield* makeRelay;
      const requests = yield* relay.listen;
      const collected = yield* Stream.take(requests, 2).pipe(Stream.runCollect, Effect.forkScoped);
      yield* Effect.yieldNow;

      expect((yield* relay.request(request)).accepted).toBe(true);
      expect(
        (yield* relay.request({
          requestId: "request-2",
          action: "build",
          repoRoot: "/forks/other",
        })).accepted,
      ).toBe(false);
      expect((yield* relay.getState).activeRequestId).toBe(request.requestId);
      expect((yield* relay.getState).desktopConnected).toBe(true);

      yield* relay.reportState({
        role: "desktop",
        requestId: request.requestId,
        state: builtState,
      });

      const install = {
        requestId: "request-3",
        action: "install" as const,
        repoRoot: null,
      };
      expect((yield* relay.request(install)).accepted).toBe(true);
      expect((yield* relay.getState).activeRequestId).toBe(install.requestId);
      expect([...(yield* Fiber.join(collected))]).toEqual([request, install]);
    }),
  ),
);

it.effect("ignores stale executor reports and clears presence on disconnect", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const relay = yield* makeRelay;
      const requests = yield* relay.listen;
      const requestFiber = yield* Stream.runHead(requests).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      yield* relay.request(request);
      yield* Fiber.join(requestFiber);

      yield* relay.reportState({
        role: "desktop",
        requestId: request.requestId,
        state: builtState,
      });

      yield* relay.reportState({
        role: "desktop",
        requestId: "request-from-another-client",
        state: { ...builtState, status: "error", message: "stale" },
      });
      expect((yield* relay.getState).state).toEqual(builtState);
      expect((yield* relay.getState).desktopConnected).toBe(false);
    }),
  ),
);
