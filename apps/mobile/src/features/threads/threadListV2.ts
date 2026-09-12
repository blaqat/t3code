import {
  effectiveSnoozed,
  hasQueuedTurnStart,
  QUEUED_TURN_START_GRACE_MS,
  resolveSnoozePresets,
  snoozeWakeLabel,
} from "@t3tools/client-runtime/state/thread-settled";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import {
  sortActiveThreadsByOrderKey,
  resolveSettledThreadTimestamp,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId, ServerConfig, ThreadId } from "@t3tools/contracts";

import type { PendingNewTask } from "../../state/use-pending-new-tasks";

import {
  applyPendingThreadOrder,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";

export { snoozeWakeLabel };

/**
 * Provider drivers for a row's trailing icon stack, back to front. Instances
 * missing from the environment's config are skipped, and an unresolved
 * current provider yields nothing so the row never draws a stale stack.
 */
export function resolveThreadListV2ProviderDrivers(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
  providers: ServerConfig["providers"] | undefined,
): ReadonlyArray<string> {
  if (providers === undefined) return [];
  const stack = resolveThreadProviderStack(thread);
  const drivers = stack.flatMap((instanceId) => {
    const driver = providers.find((provider) => provider.instanceId === instanceId)?.driver;
    return driver === undefined ? [] : [driver];
  });
  const currentDriver = providers.find(
    (provider) => provider.instanceId === stack[stack.length - 1],
  )?.driver;
  return currentDriver === undefined ? [] : drivers;
}

/**
 * Thread List v2 model, ported from the web sidebar v2
 * (apps/web/src/components/Sidebar.logic.ts + SidebarV2.tsx).
 *
 * Six visual states. Color distinguishes approval, input, active work, and
 * failures. Ready is the unlabeled resting state; waiting (runtime status "idle") is the agent
 * parked on open background tasks, grey like working rather than a false Done.
 * The orchestrator v2 presentation bridge parks runtime at idle when the
 * post-settlement background roster is nonempty.
 */
export type ThreadListV2Status = "approval" | "input" | "working" | "waiting" | "failed" | "ready";
export type ThreadListV2SwipeAction = "archive" | "settle" | "unsettle" | "snooze" | "unsnooze";

export function resolveThreadListV2SnoozeMenuSelection(input: {
  readonly event: string;
  readonly displayedPresets: ReadonlyArray<SnoozePreset>;
  readonly now: Date;
}):
  | { readonly _tag: "selected"; readonly preset: SnoozePreset }
  | { readonly _tag: "expired" }
  | { readonly _tag: "not-snooze" } {
  if (!input.event.startsWith("snooze:")) return { _tag: "not-snooze" };

  const currentPreset = resolveSnoozePresets(input.now).find(
    (candidate) => input.event === `snooze:${candidate.id}`,
  );
  if (currentPreset) return { _tag: "selected", preset: currentPreset };

  const displayedPreset = input.displayedPresets.find(
    (candidate) => input.event === `snooze:${candidate.id}`,
  );
  if (displayedPreset && Date.parse(displayedPreset.snoozedUntil) > input.now.getTime()) {
    return { _tag: "selected", preset: displayedPreset };
  }
  return { _tag: "expired" };
}

export function resolveThreadListV2SwipeActions(input: {
  readonly variant: "card" | "slim";
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozable: boolean;
  /** Row is on the snoozed shelf. */
  readonly snoozed?: boolean;
}): {
  readonly primary: Exclude<ThreadListV2SwipeAction, "snooze">;
  readonly secondary: "snooze" | null;
} {
  if (input.snoozed === true) {
    return { primary: "unsnooze", secondary: null };
  }
  const primary = input.settlementSupported
    ? input.variant === "slim"
      ? "unsettle"
      : "settle"
    : "archive";
  return {
    primary,
    secondary: input.snoozeSupported && input.snoozable ? "snooze" : null,
  };
}

/**
 * The point at which a queued-turn snooze guard expires on its own. Rows arm
 * a one-shot timer for this boundary so Snooze appears without waiting for an
 * unrelated render. User-blocked threads return null because only fresh
 * server data can make them snoozable.
 */
export function resolveThreadListV2SnoozeGateExpiryMs(
  thread: Pick<
    EnvironmentThreadShell,
    "hasPendingApprovals" | "hasPendingUserInput" | "latestRun" | "latestUserMessageAt" | "runtime"
  >,
  options: { readonly now: string },
): number | null {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return null;
  if (!hasQueuedTurnStart(thread, options)) return null;
  const messageAtMs = Date.parse(thread.latestUserMessageAt ?? "");
  if (Number.isNaN(messageAtMs)) return null;
  return messageAtMs + QUEUED_TURN_START_GRACE_MS;
}

// Settled-tail paging: recent history is the common lookup; the deep tail
// stays behind an explicit Show more. Shared by the compact Home list and
// the iPad sidebar so both page identically.
export const THREAD_LIST_V2_SETTLED_INITIAL_COUNT = 10;
export const THREAD_LIST_V2_SETTLED_PAGE_COUNT = 25;

/**
 * The flat Thread List v2 is the default on every app variant; the Settings →
 * Legacy toggle opts a device back into the grouped legacy list. Preferences
 * persist as sparse patches, so `undefined` genuinely means "never chosen".
 *
 * `preferencesLoaded` guards the startup window: preferences load
 * asynchronously, and rendering one list before the stored choice arrives would
 * remount the whole thing a tick later. While loading, hold the default — that
 * is where every device without an explicit legacy opt-in lands anyway.
 */
export function resolveThreadListV2Enabled(input: {
  readonly legacyPreference: boolean | undefined;
  readonly preferencesLoaded: boolean;
}): boolean {
  if (!input.preferencesLoaded) {
    return true;
  }
  return input.legacyPreference !== true;
}

/**
 * Completed-but-not-yet-seen, mirroring the web sidebar's
 * hasUnseenCompletion. The visited watermark is server state
 * (thread.lastVisitedAt), so the marker agrees across web and mobile.
 * Never-visited threads count as read — a fresh environment must not light
 * up its whole history — and pre-tracking servers (field absent) never
 * report unread.
 */
export function threadHasUnseenCompletion(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "lastVisitedAt">,
): boolean {
  const completedAt = thread.latestRun?.completedAt;
  if (!completedAt) return false;
  const completedAtMs = Date.parse(completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return false;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

export function resolveThreadListV2Status(
  thread: Pick<EnvironmentThreadShell, "hasPendingApprovals" | "hasPendingUserInput" | "runtime">,
): ThreadListV2Status {
  if (thread.hasPendingApprovals) {
    return "approval";
  }
  if (thread.hasPendingUserInput) {
    return "input";
  }
  if (
    thread.runtime !== null &&
    ["preparing", "queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  ) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.runtime?.status === "failed") {
    return "failed";
  }
  return "ready";
}

/** Same rule as web `isSidebarSubagentThread`: nested work is not a sibling chat. */
export function isThreadListV2SubagentThread(
  thread: Pick<EnvironmentThreadShell, "lineage">,
): boolean {
  return thread.lineage.relationshipToParent === "subagent";
}

/**
 * Peer-list filter copied from web `filterSidebarV2VisibleThreads`.
 * Subagent shells stay reachable via search/parent grouping, never as Home
 * siblings. Forks are real conversations and remain visible.
 */
export function filterThreadListV2VisibleThreads<
  T extends Pick<EnvironmentThreadShell, "archivedAt" | "lineage" | "environmentId" | "projectId">,
>(threads: readonly T[], scopedProjectKeys: ReadonlySet<string> | null): T[] {
  return threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      !isThreadListV2SubagentThread(thread) &&
      (scopedProjectKeys === null ||
        scopedProjectKeys.has(`${thread.environmentId}:${thread.projectId}`)),
  );
}

export const THREAD_LIST_V2_NESTED = Symbol("threadListV2Nested");

const NESTED_CHILD_STATUS_RANK: Record<ThreadListV2Status, number> = {
  approval: 0,
  input: 1,
  working: 2,
  failed: 3,
  waiting: 4,
  ready: 5,
};

export interface ThreadListV2NestedGroup {
  readonly children: readonly EnvironmentThreadShell[];
  /** Expand when a child is working, failed, awaiting input, or selected. */
  readonly expandedByDefault: boolean;
  /** Search found a child; ignore a stored collapse override so the match is visible. */
  readonly revealedBySearch: boolean;
  readonly nestedCount: number;
  readonly workingCount: number;
  readonly failedCount: number;
  readonly awaitingInputCount: number;
  readonly subtitle: string | null;
  readonly selectedChildId: ThreadId | null;
}

export interface ThreadListV2NestedNavigationParams {
  readonly environmentId: string;
  readonly threadId: string;
  readonly nested: true;
  readonly parentThreadId: string;
}

type ThreadListV2NestedCarrier = EnvironmentThreadShell & {
  readonly [THREAD_LIST_V2_NESTED]?: ThreadListV2NestedGroup;
};

function threadListV2ThreadKey(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): string {
  return `${thread.environmentId}:${thread.id}`;
}

function nestedChildNeedsAttention(status: ThreadListV2Status): boolean {
  return (
    status === "working" ||
    status === "waiting" ||
    status === "failed" ||
    status === "input" ||
    status === "approval"
  );
}

export function formatThreadListV2NestedSubtitle(input: {
  readonly nestedCount: number;
  readonly workingCount: number;
  readonly failedCount: number;
  readonly awaitingInputCount: number;
}): string | null {
  if (input.nestedCount === 0) return null;
  const countLabel = input.nestedCount === 1 ? "1 nested" : `${input.nestedCount} nested`;
  if (input.awaitingInputCount > 0) {
    const awaiting =
      input.awaitingInputCount === 1
        ? "1 awaiting input"
        : `${input.awaitingInputCount} awaiting input`;
    return `${countLabel} · ${awaiting}`;
  }
  if (input.workingCount > 0) {
    const working = input.workingCount === 1 ? "1 working" : `${input.workingCount} working`;
    return `${countLabel} · ${working}`;
  }
  if (input.failedCount > 0) {
    const failed = input.failedCount === 1 ? "1 failed" : `${input.failedCount} failed`;
    return `${countLabel} · ${failed}`;
  }
  return countLabel;
}

export function sortThreadListV2NestedChildren<T extends EnvironmentThreadShell>(
  children: readonly T[],
): T[] {
  // .sort() on a copy, not .toSorted(): Hermes doesn't ship the ES2023 method.
  return [...children].sort((left, right) => {
    const byStatus =
      NESTED_CHILD_STATUS_RANK[resolveThreadListV2Status(left)] -
      NESTED_CHILD_STATUS_RANK[resolveThreadListV2Status(right)];
    if (byStatus !== 0) return byStatus;
    return (
      parseTimestampMs(right.createdAt) - parseTimestampMs(left.createdAt) ||
      left.id.localeCompare(right.id)
    );
  });
}

export function shouldExpandThreadListV2NestedChildren(input: {
  readonly children: readonly EnvironmentThreadShell[];
  readonly selectedThreadKey?: string | null;
}): boolean {
  const selectedThreadKey = input.selectedThreadKey ?? null;
  for (const child of input.children) {
    if (nestedChildNeedsAttention(resolveThreadListV2Status(child))) return true;
    if (selectedThreadKey !== null && threadListV2ThreadKey(child) === selectedThreadKey) {
      return true;
    }
  }
  return false;
}

export function buildThreadListV2NestedGroup(input: {
  readonly children: readonly EnvironmentThreadShell[];
  readonly selectedThreadKey?: string | null;
}): ThreadListV2NestedGroup | null {
  if (input.children.length === 0) return null;
  const children = sortThreadListV2NestedChildren(input.children);
  const selectedThreadKey = input.selectedThreadKey ?? null;
  let workingCount = 0;
  let failedCount = 0;
  let awaitingInputCount = 0;
  let selectedChildId: ThreadId | null = null;
  for (const child of children) {
    const status = resolveThreadListV2Status(child);
    if (status === "working") workingCount += 1;
    if (status === "failed") failedCount += 1;
    if (status === "input" || status === "approval") awaitingInputCount += 1;
    if (selectedThreadKey !== null && threadListV2ThreadKey(child) === selectedThreadKey) {
      selectedChildId = child.id;
    }
  }
  return {
    children,
    expandedByDefault: shouldExpandThreadListV2NestedChildren({
      children,
      selectedThreadKey,
    }),
    revealedBySearch: false,
    nestedCount: children.length,
    workingCount,
    failedCount,
    awaitingInputCount,
    subtitle: formatThreadListV2NestedSubtitle({
      nestedCount: children.length,
      workingCount,
      failedCount,
      awaitingInputCount,
    }),
    selectedChildId,
  };
}

export function attachThreadListV2NestedGroup(
  thread: EnvironmentThreadShell,
  nested: ThreadListV2NestedGroup | null,
): EnvironmentThreadShell {
  if (nested === null) return thread;
  return Object.assign({ ...thread }, { [THREAD_LIST_V2_NESTED]: nested });
}

export function threadListV2NestedGroupOf(
  thread: EnvironmentThreadShell,
): ThreadListV2NestedGroup | null {
  return (thread as ThreadListV2NestedCarrier)[THREAD_LIST_V2_NESTED] ?? null;
}

/** Route params the child-sheet worker must honor for a nested Home hop. */
export function threadListV2NestedNavigationParams(input: {
  readonly thread: Pick<EnvironmentThreadShell, "environmentId" | "id">;
  readonly parentThreadId: ThreadId;
}): ThreadListV2NestedNavigationParams {
  return {
    environmentId: String(input.thread.environmentId),
    threadId: String(input.thread.id),
    nested: true,
    parentThreadId: String(input.parentThreadId),
  };
}

export function threadListV2NestedChildKey(
  child: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): string {
  return `v2-child:${child.environmentId}:${child.id}`;
}

/** NaN-safe Date.parse for sort comparators: a malformed timestamp must not
    poison the whole ordering, so it sinks to the epoch instead. */
function parseTimestampMs(isoDate: string): number {
  const parsed = Date.parse(isoDate);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** The active order shared by web and native: new/reopened rows, then the
    saved arrangement. Activity does not move a thread. */
export function sortThreadsForListV2<
  T extends {
    readonly id: string;
    readonly createdAt: string;
    readonly unsettledAt?: string | null | undefined;
    readonly activeOrderKey?: string | null | undefined;
    readonly environmentId?: string | undefined;
  },
>(threads: readonly T[]): T[] {
  return sortActiveThreadsByOrderKey(threads);
}

/** Canonical card section for Move up/down, independent of search or scope. */
export function getThreadListV2OrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): EnvironmentThreadShell[] {
  const threads = input.threads.filter((thread) => {
    if (thread.archivedAt !== null) return false;
    if (isThreadListV2SubagentThread(thread)) return false;
    if (
      (input.settlementEnvironmentIds?.has(thread.environmentId) ?? true) &&
      thread.settledOverride === "settled" &&
      input.queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) !== true
    ) {
      return false;
    }
    if (
      (input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true) &&
      effectiveSnoozed(thread, { now: input.now })
    ) {
      return false;
    }
    return (thread.pinnedAt != null) === (input.section === "pinned");
  });
  const ordered =
    input.section === "pinned"
      ? sortPinnedThreadsByOrderKey(threads)
      : sortActiveThreadsByOrderKey(threads);
  const pending =
    input.pendingOrder?.section === input.section
      ? reconcilePendingThreadOrder(input.pendingOrder, ordered)
      : null;
  return applyPendingThreadOrder(ordered, input.section, pending);
}

export interface ThreadListV2Item {
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  /** Snoozed-shelf row: shows the wake countdown and offers Wake. */
  readonly snoozed: boolean;
  /** Pinned-block row: renders the pin glyph and offers Unpin. */
  readonly pinned: boolean;
  readonly isLast: boolean;
  /** Nested subagent shells grouped under this parent. Null when none. */
  readonly nested: ThreadListV2NestedGroup | null;
}

export interface ThreadListV2Layout {
  readonly items: ThreadListV2Item[];
  /** Settled threads beyond the render limit (behind "Show more"). */
  readonly hiddenSettledCount: number;
  /** Snoozed threads matching the current filters. */
  readonly snoozedCount: number;
  /** Index in `items` where the Snoozed shelf header belongs. The header is
      still rendered when the shelf is collapsed and no snoozed rows exist. */
  readonly snoozedShelfHeaderIndex: number | null;
  /** Total settled threads in scope, including rows hidden by collapse/paging. */
  readonly settledCount: number;
  /** Index in `items` where the Settled shelf header belongs. */
  readonly settledShelfHeaderIndex: number | null;
  /** Soonest wake time among snoozed threads, or null. Callers arm
      a timeout at this boundary so the list re-partitions the moment a
      snooze expires instead of on the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
}

export interface ThreadListV2ThreadListItem {
  readonly type: "v2-thread";
  readonly key: string;
  readonly item: ThreadListV2Item;
  readonly nestedExpanded: boolean;
  /** Precomputed so recycled-list equality can see a minute-tick change. */
  readonly snoozeWakeLabelText: string | undefined;
}

export interface ThreadListV2NestedChildListItem {
  readonly type: "v2-child";
  readonly key: string;
  readonly child: EnvironmentThreadShell;
  readonly parentThreadId: ThreadId;
  readonly parentThreadTitle: string;
  readonly selected: boolean;
}

export interface ThreadListV2PendingListItem {
  readonly type: "v2-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  /** First queued row after the active block draws the PENDING divider. */
  readonly showPendingDivider: boolean;
}

export interface ThreadListV2SnoozedShelfListItem {
  readonly type: "v2-snoozed-shelf";
  readonly key: "v2-snoozed-shelf";
  readonly count: number;
  readonly expanded: boolean;
}

export interface ThreadListV2SettledShelfListItem {
  readonly type: "v2-settled-shelf";
  readonly key: "v2-settled-shelf";
  readonly count: number;
  readonly expanded: boolean;
}

export type ThreadListV2ListItem =
  | ThreadListV2ThreadListItem
  | ThreadListV2NestedChildListItem
  | ThreadListV2PendingListItem
  | ThreadListV2SnoozedShelfListItem
  | ThreadListV2SettledShelfListItem;

/**
 * Builds the shared mobile order: active → pending → snoozed shelf → settled.
 * Pending tasks are waiting rather than asking, and parked work remains
 * reachable without competing with either the inbox or settled history.
 */
export function buildThreadListV2ListItems(input: {
  readonly items: ReadonlyArray<ThreadListV2Item>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly snoozedCount?: number;
  readonly snoozedShelfExpanded?: boolean;
  readonly snoozedShelfHeaderIndex?: number | null;
  readonly settledCount?: number;
  readonly settledShelfExpanded?: boolean;
  readonly settledShelfHeaderIndex?: number | null;
  readonly snoozeLabelNow?: string;
  /** User overrides for the per-parent nested-agent disclosure state. */
  readonly nestedExpansionOverrides?: ReadonlyMap<string, boolean>;
}): ThreadListV2ListItem[] {
  const threadItems = input.items.map((item): ThreadListV2ThreadListItem => {
    const parentKey = threadListV2ThreadKey(item.thread);
    return {
      type: "v2-thread",
      key: `v2-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      nestedExpanded:
        item.nested !== null &&
        (item.nested.revealedBySearch ||
          (input.nestedExpansionOverrides?.get(parentKey) ?? item.nested.expandedByDefault)),
      snoozeWakeLabelText:
        item.snoozed && item.thread.snoozedUntil != null && input.snoozeLabelNow !== undefined
          ? snoozeWakeLabel(item.thread.snoozedUntil, { now: input.snoozeLabelNow })
          : undefined,
    };
  });
  const expandThreadItems = (
    items: ReadonlyArray<ThreadListV2ThreadListItem>,
  ): ThreadListV2ListItem[] =>
    items.flatMap((item) => {
      if (!item.nestedExpanded || item.item.nested === null) return [item];
      return [
        item,
        ...item.item.nested.children.map((child): ThreadListV2NestedChildListItem => ({
          type: "v2-child",
          key: threadListV2NestedChildKey(child),
          child,
          parentThreadId: child.lineage.parentThreadId ?? item.item.thread.id,
          parentThreadTitle: item.item.thread.title,
          selected: item.item.nested?.selectedChildId === child.id,
        })),
      ];
    });
  const pendingItems = input.pendingTasks.map((pendingTask, index): ThreadListV2ListItem => ({
    type: "v2-pending",
    key: `v2-${pendingTask.key}`,
    pendingTask,
    showPendingDivider: index === 0,
  }));
  const snoozedCount = input.snoozedCount ?? 0;
  const snoozedShelfHeaderIndex = input.snoozedShelfHeaderIndex ?? null;
  const settledCount = input.settledCount ?? 0;
  const settledShelfHeaderIndex = input.settledShelfHeaderIndex ?? null;
  const activeEnd = snoozedShelfHeaderIndex ?? settledShelfHeaderIndex ?? threadItems.length;
  const snoozedEnd = settledShelfHeaderIndex ?? threadItems.length;
  const result: ThreadListV2ListItem[] = [
    ...expandThreadItems(threadItems.slice(0, activeEnd)),
    ...pendingItems,
  ];
  if (snoozedShelfHeaderIndex !== null && snoozedCount > 0) {
    result.push({
      type: "v2-snoozed-shelf",
      key: "v2-snoozed-shelf",
      count: snoozedCount,
      expanded: input.snoozedShelfExpanded === true,
    });
    result.push(...expandThreadItems(threadItems.slice(snoozedShelfHeaderIndex, snoozedEnd)));
  }
  if (settledShelfHeaderIndex !== null && settledCount > 0) {
    result.push({
      type: "v2-settled-shelf",
      key: "v2-settled-shelf",
      count: settledCount,
      expanded: input.settledShelfExpanded !== false,
    });
    result.push(...expandThreadItems(threadItems.slice(settledShelfHeaderIndex)));
  }
  return result;
}

/**
 * Partitions visible threads into the active card block (saved order) and
 * the settled recency tail, matching the web v2 list.
 */
export function buildThreadListV2Items(input: {
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  readonly matchedThreadKeys?: ReadonlySet<string>;
  /** Environments whose server supports thread.settle/unsettle. Threads on
      other environments never classify as settled — the user could neither
      un-settle nor pin them. Absent = no gating (tests). */
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  /** Environments whose server supports thread.snooze/unsnooze. Same
      contract as settlementEnvironmentIds. */
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  /** Max settled rows to render; the rest are counted, not built. */
  readonly settledLimit?: number;
  /** Second-precise clock used for time-based classification. */
  readonly now: string;
  /** Expands the snoozed shelf into rows. Collapsed is the default. */
  readonly snoozedShelfExpanded?: boolean;
  /** Expands the settled shelf into rows. Expanded is the default. */
  readonly settledShelfExpanded?: boolean;
  /** The selected thread remains visible on an otherwise collapsed shelf so
      a split-view detail can never lose its navigation row. */
  readonly selectedThreadKey?: string | null;
  /** Thread keys (`environmentId:threadId`) with a message waiting in the
      outbox. Such a thread has work the user is waiting on, so it stays in
      the active block even when the server has settled it. */
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): ThreadListV2Layout {
  const now = input.now;
  const pending =
    input.pendingOrder == null
      ? null
      : reconcilePendingThreadOrder(
          input.pendingOrder,
          getThreadListV2OrderedSection({
            ...input,
            section: input.pendingOrder.section,
            pendingOrder: null,
          }),
        );
  const query = input.searchQuery.trim().toLocaleLowerCase();
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const matchesSearch = (thread: EnvironmentThreadShell) =>
    query.length === 0 ||
    thread.title.toLocaleLowerCase().includes(query) ||
    input.matchedThreadKeys?.has(
      threadSearchMatchKey({
        environmentId: thread.environmentId,
        threadId: thread.id,
      }),
    ) === true;

  const subagentsByParentKey = new Map<string, EnvironmentThreadShell[]>();
  const visibleCandidates: EnvironmentThreadShell[] = [];
  for (const thread of input.threads) {
    // Callers pass live shells. The server stamps settledOverride for the tail.
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;
    if (projectKeys !== null && !projectKeys.has(`${thread.environmentId}:${thread.projectId}`)) {
      continue;
    }
    if (thread.archivedAt !== null) continue;
    if (isThreadListV2SubagentThread(thread)) {
      const parentThreadId = thread.lineage.parentThreadId;
      if (parentThreadId === null) continue;
      const parentKey = `${thread.environmentId}:${parentThreadId}`;
      const siblings = subagentsByParentKey.get(parentKey);
      if (siblings) siblings.push(thread);
      else subagentsByParentKey.set(parentKey, [thread]);
      continue;
    }
    visibleCandidates.push(thread);
  }

  const parentKeysRequired = new Set<string>();
  for (const [parentKey, children] of subagentsByParentKey) {
    if (children.some((child) => threadListV2ThreadKey(child) === selectedThreadKey)) {
      parentKeysRequired.add(parentKey);
    }
    if (query.length > 0 && children.some(matchesSearch)) {
      parentKeysRequired.add(parentKey);
    }
  }

  const pinned: EnvironmentThreadShell[] = [];
  const active: EnvironmentThreadShell[] = [];
  const settled: EnvironmentThreadShell[] = [];
  const snoozed: EnvironmentThreadShell[] = [];
  let nextSnoozeWakeAt: string | null = null;
  const parentMatchedSearch = new Set<string>();
  for (const thread of visibleCandidates) {
    const parentKey = threadListV2ThreadKey(thread);
    const includeForNested = parentKeysRequired.has(parentKey);
    if (!matchesSearch(thread) && !includeForNested) continue;
    if (matchesSearch(thread)) parentMatchedSearch.add(parentKey);
    const supportsSettlement = input.settlementEnvironmentIds?.has(thread.environmentId) ?? true;
    const supportsSnooze = input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true;
    // Snooze outranks settlement and pinning until the thread wakes.
    if (supportsSnooze && effectiveSnoozed(thread, { now })) {
      snoozed.push(thread);
      if (
        thread.snoozedUntil != null &&
        (nextSnoozeWakeAt === null ||
          parseTimestampMs(thread.snoozedUntil) < parseTimestampMs(nextSnoozeWakeAt))
      ) {
        nextSnoozeWakeAt = thread.snoozedUntil;
      }
      continue;
    }
    const hasQueuedMessages = input.queuedThreadKeys?.has(parentKey) === true;
    if (supportsSettlement && thread.settledOverride === "settled" && !hasQueuedMessages) {
      settled.push(thread);
    } else if (thread.pinnedAt != null) {
      pinned.push(thread);
    } else {
      active.push(thread);
    }
  }

  const nestedByParentKey = new Map<string, ThreadListV2NestedGroup>();
  const revealOnCollapsedShelf = new Set<string>();
  const activeParentKeys = new Set(
    [...pinned, ...active].map((thread) => threadListV2ThreadKey(thread)),
  );
  for (const thread of [...pinned, ...active, ...settled, ...snoozed]) {
    const parentKey = threadListV2ThreadKey(thread);
    const allChildren = subagentsByParentKey.get(parentKey) ?? [];
    const children =
      query.length > 0 && !parentMatchedSearch.has(parentKey)
        ? allChildren.filter(matchesSearch)
        : allChildren;
    const baseNested = buildThreadListV2NestedGroup({ children, selectedThreadKey });
    const childMatchedSearch = query.length > 0 && !parentMatchedSearch.has(parentKey);
    const nested =
      baseNested === null
        ? null
        : {
            ...baseNested,
            // Attention expands an active parent. A settled shelf remains
            // quiet until the user opens it, except when search specifically
            // found a child and must reveal its parent and match.
            expandedByDefault:
              childMatchedSearch ||
              (activeParentKeys.has(parentKey) && baseNested.expandedByDefault),
            revealedBySearch: childMatchedSearch,
          };
    if (nested === null) continue;
    nestedByParentKey.set(parentKey, nested);
    if (nested.expandedByDefault) revealOnCollapsedShelf.add(parentKey);
  }

  const keepVisibleOnCollapsedShelf = (thread: EnvironmentThreadShell) => {
    const key = threadListV2ThreadKey(thread);
    return key === selectedThreadKey || revealOnCollapsedShelf.has(key);
  };

  const toItem = (
    thread: EnvironmentThreadShell,
    variant: "card" | "slim",
    flags: { readonly snoozed: boolean; readonly pinned: boolean },
  ): ThreadListV2Item => {
    const nested = nestedByParentKey.get(threadListV2ThreadKey(thread)) ?? null;
    return {
      thread: attachThreadListV2NestedGroup(thread, nested),
      variant,
      snoozed: flags.snoozed,
      pinned: flags.pinned,
      isLast: false,
      nested,
    };
  };

  const orderedActive = applyPendingThreadOrder(sortThreadsForListV2(active), "active", pending);
  const orderedSnoozed = [...snoozed].sort(
    (left, right) =>
      parseTimestampMs(left.snoozedUntil ?? "") - parseTimestampMs(right.snoozedUntil ?? ""),
  );
  const visibleSnoozed =
    input.snoozedShelfExpanded === true
      ? orderedSnoozed
      : orderedSnoozed.filter(keepVisibleOnCollapsedShelf);
  const orderedSettled = [...settled].sort(
    (left, right) =>
      parseTimestampMs(resolveSettledThreadTimestamp(right) ?? "") -
      parseTimestampMs(resolveSettledThreadTimestamp(left) ?? ""),
  );
  const settledLimit = input.settledLimit ?? Number.POSITIVE_INFINITY;
  const pagedSettled =
    orderedSettled.length > settledLimit ? orderedSettled.slice(0, settledLimit) : orderedSettled;
  const selectedSettled = orderedSettled
    .slice(pagedSettled.length)
    .find(keepVisibleOnCollapsedShelf);
  if (selectedSettled !== undefined) pagedSettled.push(selectedSettled);
  const visibleSettled =
    input.settledShelfExpanded !== false
      ? pagedSettled
      : pagedSettled.filter(keepVisibleOnCollapsedShelf);

  const items: ThreadListV2Item[] = [];
  for (const thread of applyPendingThreadOrder(
    sortPinnedThreadsByOrderKey(pinned),
    "pinned",
    pending,
  )) {
    items.push(toItem(thread, "card", { snoozed: false, pinned: true }));
  }
  for (const thread of orderedActive) {
    items.push(toItem(thread, "card", { snoozed: false, pinned: false }));
  }
  const snoozedShelfHeaderIndex = orderedSnoozed.length > 0 ? items.length : null;
  for (const thread of visibleSnoozed) {
    items.push(toItem(thread, "slim", { snoozed: true, pinned: false }));
  }
  const settledShelfHeaderIndex = orderedSettled.length > 0 ? items.length : null;
  for (const thread of visibleSettled) {
    items.push(toItem(thread, "slim", { snoozed: false, pinned: false }));
  }
  const last = items.at(-1);
  if (last) {
    items[items.length - 1] = { ...last, isLast: true };
  }
  return {
    items,
    hiddenSettledCount: orderedSettled.length - pagedSettled.length,
    snoozedCount: orderedSnoozed.length,
    snoozedShelfHeaderIndex,
    settledCount: orderedSettled.length,
    settledShelfHeaderIndex,
    nextSnoozeWakeAt,
  };
}
