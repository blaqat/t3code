import type { ThreadFeedActivity } from "../../lib/threadActivity";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

export type V2LifecycleRowKind = "subagent" | "divider" | "skip";

export function v2LifecycleRowKind(
  type: OrchestrationV2TurnItem["type"],
): V2LifecycleRowKind | null {
  switch (type) {
    case "subagent":
      return "subagent";
    case "run_interrupt_request":
      return "skip";
    case "run_interrupt_result":
    case "compaction":
    case "handoff":
    case "fork":
    case "thread_created":
      return "divider";
    default:
      return null;
  }
}

export function isV2LifecycleActivity(activity: ThreadFeedActivity): boolean {
  return v2LifecycleRowKind(activity.projectedItem.item.type) !== null;
}
