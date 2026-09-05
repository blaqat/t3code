import { findAppRebuildTag, type OrchestrationV2AppThread } from "@t3tools/contracts";

import { buildAppRebuildInstructions } from "../provider/AppRebuildInstructions.ts";

/**
 * Thread-scoped instructions that every provider has to receive, regardless of
 * whether it exposes a system prompt, developer instructions, or nothing but a
 * user turn. The orchestrator derives them once from the thread's typed tags
 * and hands them to the adapter on the turn input; each adapter then places
 * them in whatever native channel it has.
 *
 * Routing them through the turn input rather than session options is what keeps
 * them correct when a tag is applied to a thread that already has a live
 * provider session.
 */

export interface ProviderAdapterV2ThreadInstruction {
  /** Stable identity so an adapter can dedupe across turns. */
  readonly id: string;
  readonly text: string;
}

export function threadInstructionsForThread(
  thread: OrchestrationV2AppThread,
): ReadonlyArray<ProviderAdapterV2ThreadInstruction> {
  const appRebuild = findAppRebuildTag(thread.tags);
  return appRebuild === undefined
    ? []
    : [{ id: "app-rebuild", text: buildAppRebuildInstructions(appRebuild) }];
}

/** Joined text for adapters with a system or developer-instruction channel. */
export function threadInstructionsBlock(
  instructions: ReadonlyArray<ProviderAdapterV2ThreadInstruction> | undefined,
): string | undefined {
  if (instructions === undefined || instructions.length === 0) return undefined;
  return instructions.map((instruction) => instruction.text).join("\n\n");
}

/**
 * Appends the instructions to a prompt for adapters whose only per-turn channel
 * is the user message. The block trails the prompt so the user's own words stay
 * at the top of the turn, matching how runtime context is already attached.
 */
export function withThreadInstructions(
  prompt: string,
  instructions: ReadonlyArray<ProviderAdapterV2ThreadInstruction> | undefined,
): string {
  const block = threadInstructionsBlock(instructions);
  if (block === undefined) return prompt;
  return prompt.length === 0 ? block : `${prompt}\n\n${block}`;
}
