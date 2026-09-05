import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ForkUpdateSessionId } from "./forkUpdate.ts";

/**
 * Threads that exist to get the app rebuilt — resolving an update collision,
 * finishing a replay by hand, or an ad-hoc "rebuild my fork" request — are
 * marked with a typed tag rather than inferred from their text or tracked in
 * browser storage. The tag is what grants a thread its rebuild instructions
 * and what lets the renderer turn the completion marker into a button.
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

export function isAppRebuildThread(
  tags: ReadonlyArray<OrchestrationV2ThreadTag> | undefined,
): boolean {
  return findAppRebuildTag(tags) !== undefined;
}
