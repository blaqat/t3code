import { DesktopInstalledFontSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { listInstalledFonts } from "../../fonts/installedFonts.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getInstalledFonts = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_INSTALLED_FONTS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopInstalledFontSchema),
  handler: Effect.fn("desktop.ipc.fonts.getInstalledFonts")(function* () {
    // listInstalledFonts already swallows discovery failures into [].
    return yield* Effect.promise(() => listInstalledFonts());
  }),
});
