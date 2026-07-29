import {
  ForkUpdateDefaultsSchema,
  ForkUpdateRepoRootValidationResultSchema,
  ForkUpdateStateSchema,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ForkUpdater from "../../updates/ForkUpdater.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getForkUpdateState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: ForkUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.getState")(function* () {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.getState;
  }),
});

export const checkForkUpdate = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_CHECK_CHANNEL,
  payload: Schema.Void,
  result: ForkUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.check")(function* () {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.check("web-ui");
  }),
});

export const startForkUpdate = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_START_CHANNEL,
  payload: Schema.Void,
  result: ForkUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.start")(function* () {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.start;
  }),
});

export const rebuildForkUpdate = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_REBUILD_CHANNEL,
  payload: Schema.Void,
  result: ForkUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.rebuild")(function* () {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.rebuild;
  }),
});

export const finalizeForkUpdate = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_FINALIZE_CHANNEL,
  payload: Schema.Void,
  result: ForkUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.finalize")(function* () {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.finalize;
  }),
});

export const getForkUpdateDefaults = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_GET_DEFAULTS_CHANNEL,
  payload: Schema.Void,
  result: ForkUpdateDefaultsSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.getDefaults")(function* () {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.getDefaults;
  }),
});

export const validateForkUpdateRepoRoot = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FORK_UPDATE_VALIDATE_REPO_ROOT_CHANNEL,
  payload: Schema.String,
  result: ForkUpdateRepoRootValidationResultSchema,
  handler: Effect.fn("desktop.ipc.forkUpdate.validateRepoRoot")(function* (path) {
    const forkUpdater = yield* ForkUpdater.ForkUpdater;
    return yield* forkUpdater.validateRepoRoot(path);
  }),
});
