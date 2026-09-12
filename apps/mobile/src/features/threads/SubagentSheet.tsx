import { ThreadRouteScreen, type ThreadRouteScreenProps } from "./ThreadRouteScreen";
export { openSubagentSheet, type SubagentSheetRouteParams } from "./subagentSheetNavigation";

/**
 * Route params for opening a child without making it a peer in the thread
 * stack. The parent route remains underneath this form sheet.
 *
 * Home and lineage callers can use:
 *
 * openSubagentSheet(navigation, {
 *   environmentId,
 *   threadId: childThreadId,
 *   nested: true,
 *   parentThreadId,
 *   parentThreadTitle,
 * });
 */
export function SubagentSheet(props: ThreadRouteScreenProps) {
  return <ThreadRouteScreen {...props} nestedRouteAlreadySheet />;
}
