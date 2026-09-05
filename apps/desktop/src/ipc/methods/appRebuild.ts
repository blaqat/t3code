import {
  AppRebuildActionResultSchema,
  AppRebuildArtifactStateSchema,
  AppRebuildBuildRequestSchema,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopAppRebuild from "../../app/DesktopAppRebuild.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getAppRebuildState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APP_REBUILD_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: AppRebuildArtifactStateSchema,
  handler: Effect.fn("desktop.ipc.appRebuild.getState")(function* () {
    const rebuild = yield* DesktopAppRebuild.DesktopAppRebuild;
    return yield* rebuild.getState;
  }),
});

export const buildAppRebuild = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APP_REBUILD_BUILD_CHANNEL,
  payload: AppRebuildBuildRequestSchema,
  result: AppRebuildActionResultSchema,
  handler: Effect.fn("desktop.ipc.appRebuild.build")(function* (request) {
    const rebuild = yield* DesktopAppRebuild.DesktopAppRebuild;
    return yield* rebuild.build(request);
  }),
});

export const installAppRebuild = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APP_REBUILD_INSTALL_CHANNEL,
  payload: Schema.Void,
  result: AppRebuildActionResultSchema,
  handler: Effect.fn("desktop.ipc.appRebuild.install")(function* () {
    const rebuild = yield* DesktopAppRebuild.DesktopAppRebuild;
    return yield* rebuild.install;
  }),
});

export const relaunchAppRebuild = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APP_REBUILD_RELAUNCH_CHANNEL,
  payload: Schema.Void,
  result: AppRebuildActionResultSchema,
  handler: Effect.fn("desktop.ipc.appRebuild.relaunch")(function* () {
    const rebuild = yield* DesktopAppRebuild.DesktopAppRebuild;
    return yield* rebuild.relaunch;
  }),
});
