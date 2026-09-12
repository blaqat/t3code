import { StackActions } from "@react-navigation/native";

export type SubagentSheetRouteParams = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly nested?: true;
  readonly parentThreadId: string;
  readonly parentThreadTitle: string;
};

type ThreadRouteParams = {
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly parentThreadId?: string;
};

type SubagentSheetNavigation = {
  readonly dispatch: (action: ReturnType<typeof StackActions.push>) => void;
  readonly getState: () =>
    | {
        readonly index: number;
        readonly routes: ReadonlyArray<{
          readonly name: string;
          readonly params?: object;
        }>;
      }
    | undefined;
};

/**
 * Ensures the parent thread is underneath the sheet when a child is opened
 * from Home, while avoiding a duplicate parent when the caller is already in
 * that thread (including another nested sheet).
 */
export function openSubagentSheet(
  navigation: SubagentSheetNavigation,
  params: SubagentSheetRouteParams,
) {
  const state = navigation.getState();
  const currentRoute = state?.routes[state.index];
  const currentParams = currentRoute?.params as ThreadRouteParams | undefined;
  const parentIsCurrent =
    currentParams?.environmentId === params.environmentId &&
    ((currentRoute?.name === "Thread" && currentParams.threadId === params.parentThreadId) ||
      (currentRoute?.name === "SubagentSheet" &&
        (currentParams.threadId === params.parentThreadId ||
          currentParams.parentThreadId === params.parentThreadId)));

  if (!parentIsCurrent) {
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: params.environmentId,
        threadId: params.parentThreadId,
      }),
    );
  }
  navigation.dispatch(StackActions.push("SubagentSheet", params));
}
