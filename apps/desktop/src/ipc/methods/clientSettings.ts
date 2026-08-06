import { ClientSettingsSchema, DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopKeepAwake from "../../power/DesktopKeepAwake.ts";
import * as ForkUpdater from "../../updates/ForkUpdater.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

function normalizeForkUpdateUpstreamBranch(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH;
}

export const getClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_CLIENT_SETTINGS_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(ClientSettingsSchema),
  handler: Effect.fn("desktop.ipc.clientSettings.get")(function* () {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    return Option.getOrNull(yield* clientSettings.get);
  }),
});

export const setClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_CLIENT_SETTINGS_CHANNEL,
  payload: ClientSettingsSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.clientSettings.set")(function* (settings) {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    const previous = yield* clientSettings.get;
    yield* clientSettings.set(settings);

    const previousKeepAwake = Option.getOrNull(previous)?.keepAwake ?? false;
    if (previousKeepAwake !== settings.keepAwake) {
      const keepAwake = yield* DesktopKeepAwake.DesktopKeepAwake;
      yield* keepAwake.setEnabled(settings.keepAwake);
    }

    const previousRoot = Option.getOrNull(previous)?.forkUpdateRepoRoot ?? undefined;
    const nextRoot = settings.forkUpdateRepoRoot ?? undefined;
    const previousUpstreamBranch = normalizeForkUpdateUpstreamBranch(
      Option.getOrNull(previous)?.forkUpdateUpstreamBranch,
    );
    const nextUpstreamBranch = normalizeForkUpdateUpstreamBranch(settings.forkUpdateUpstreamBranch);
    if (previousRoot !== nextRoot) {
      const forkUpdater = yield* ForkUpdater.ForkUpdater;
      yield* forkUpdater.refreshRepoRoot;
      return;
    }
    if (previousUpstreamBranch !== nextUpstreamBranch) {
      const forkUpdater = yield* ForkUpdater.ForkUpdater;
      yield* forkUpdater.check("settings-change");
    }
  }),
});
