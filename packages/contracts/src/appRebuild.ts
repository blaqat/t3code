import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ForkUpdateSessionId } from "./forkUpdate.ts";
import { AppRebuildArtifactStateSchema } from "./ipc.ts";

/**
 * Threads that exist to get the app rebuilt — resolving an update collision,
 * finishing a replay by hand, or an ad-hoc "rebuild my fork" request — are
 * marked with a typed tag rather than inferred from their text or tracked in
 * browser storage. The tag is what grants updater threads their rebuild
 * instructions. Ordinary threads in a fork checkout can still offer the button
 * from the project's workspace after the agent emits the completion marker.
 */

/**
 * The exact token a tagged thread must emit to offer a rebuild. It is matched
 * literally: no surrounding syntax, no arguments, no regex tolerance. Anything
 * looser turns incidental prose into a build trigger.
 */
export const APP_REBUILD_COMPLETION_MARKER = ":give-rebuild-option:";

export const AppRebuildThreadReason = Schema.Literals([
  "fork_update_collision",
  "fork_update_replay",
  "manual_rebuild",
]);
export type AppRebuildThreadReason = typeof AppRebuildThreadReason.Type;

export const AppRebuildThreadTag = Schema.Struct({
  type: Schema.Literal("app_rebuild"),
  reason: AppRebuildThreadReason,
  /** Checkout the rebuild applies to; the desktop builds from this path. */
  repoRoot: TrimmedNonEmptyString,
  /** Updater session that spawned the thread, or null for manual rebuilds. */
  forkUpdateSessionId: Schema.NullOr(ForkUpdateSessionId),
});
export type AppRebuildThreadTag = typeof AppRebuildThreadTag.Type;

/**
 * Union so future tag kinds get their own instructions and renderers without
 * another storage-shaped workaround. New members must stay decodable by older
 * clients, so tags are carried in a lenient array (see `OrchestrationV2AppThread`).
 */
export const OrchestrationV2ThreadTag = Schema.Union([AppRebuildThreadTag]);
export type OrchestrationV2ThreadTag = typeof OrchestrationV2ThreadTag.Type;

export function findAppRebuildTag(
  tags: ReadonlyArray<OrchestrationV2ThreadTag> | undefined,
): AppRebuildThreadTag | undefined {
  return tags?.find((tag): tag is AppRebuildThreadTag => tag.type === "app_rebuild");
}

/**
 * Tagged updater threads win. Ordinary threads in a T3 Code fork checkout fall
 * back to that project's workspace so AGENTS.md can offer the same button.
 */
export function resolveAppRebuildTag(
  tags: ReadonlyArray<OrchestrationV2ThreadTag> | undefined,
  repoRoot: string | null | undefined,
): AppRebuildThreadTag | undefined {
  const tagged = findAppRebuildTag(tags);
  if (tagged !== undefined) return tagged;
  const trimmed = repoRoot?.trim() ?? "";
  if (trimmed.length === 0) return undefined;
  return {
    type: "app_rebuild",
    reason: "manual_rebuild",
    repoRoot: trimmed,
    forkUpdateSessionId: null,
  };
}

export function isAppRebuildThread(
  tags: ReadonlyArray<OrchestrationV2ThreadTag> | undefined,
): boolean {
  return findAppRebuildTag(tags) !== undefined;
}

export const AppRebuildActionSchema = Schema.Literals(["build", "install", "relaunch"]);
export type AppRebuildAction = typeof AppRebuildActionSchema.Type;

export const AppRebuildRelayStateSchema = Schema.Struct({
  state: AppRebuildArtifactStateSchema,
  desktopConnected: Schema.Boolean,
  activeRequestId: Schema.NullOr(TrimmedNonEmptyString),
});
export type AppRebuildRelayState = typeof AppRebuildRelayStateSchema.Type;

export const AppRebuildRelayRequestResultSchema = Schema.Struct({
  ...AppRebuildRelayStateSchema.fields,
  accepted: Schema.Boolean,
});
export type AppRebuildRelayRequestResult = typeof AppRebuildRelayRequestResultSchema.Type;

export const AppRebuildRelaySubscribeInputSchema = Schema.Struct({
  role: Schema.Literals(["client", "desktop"]),
});
export type AppRebuildRelaySubscribeInput = typeof AppRebuildRelaySubscribeInputSchema.Type;

export const AppRebuildRelayRequestSchema = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  action: AppRebuildActionSchema,
  repoRoot: Schema.NullOr(TrimmedNonEmptyString),
});
export type AppRebuildRelayRequest = typeof AppRebuildRelayRequestSchema.Type;

export const AppRebuildRelayReportStateInputSchema = Schema.Struct({
  role: Schema.Literal("desktop"),
  requestId: Schema.NullOr(TrimmedNonEmptyString),
  state: AppRebuildArtifactStateSchema,
});
export type AppRebuildRelayReportStateInput = typeof AppRebuildRelayReportStateInputSchema.Type;
