import * as Haptics from "expo-haptics";
import type { ColorValue } from "react-native";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import type { ThreadFeedActivity } from "../../lib/threadActivity";
import type { OrchestrationV2TurnItem, ThreadId } from "@t3tools/contracts";
import { isV2LifecycleActivity, v2LifecycleRowKind } from "./v2LifecyclePresentation";

export {
  isV2LifecycleActivity,
  v2LifecycleRowKind,
  type V2LifecycleRowKind,
} from "./v2LifecyclePresentation";

const TERMINAL_SUBAGENT_STATUSES = new Set<OrchestrationV2TurnItem["status"]>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

function subagentStatusLabel(status: OrchestrationV2TurnItem["status"]): string {
  return status.replaceAll("_", " ");
}

function subagentTitle(title: string | null): string {
  return (title ?? "Subagent").replace(/^Subagent:\s*/iu, "");
}

function subagentDetail(activity: ThreadFeedActivity): string {
  const item = activity.projectedItem.item;
  if (item.type !== "subagent") return activity.detail ?? "";
  const streamedResult = item.result?.trim() ? item.result : null;
  return (
    (TERMINAL_SUBAGENT_STATUSES.has(item.status)
      ? (streamedResult ?? item.progress ?? item.prompt)
      : (item.progress ?? streamedResult ?? item.prompt)) ?? ""
  );
}

function statusTone(status: OrchestrationV2TurnItem["status"]): string {
  switch (status) {
    case "failed":
      return "bg-adaptive-rose-600-400";
    case "completed":
      return "bg-adaptive-emerald-600-400";
    case "cancelled":
    case "interrupted":
      return "bg-foreground-muted";
    default:
      return "bg-adaptive-sky-600-400";
  }
}

function LifecycleDivider(props: {
  readonly icon:
    | "arrow.down.right.and.arrow.up.left"
    | "arrow.left.arrow.right"
    | "arrow.triangle.branch"
    | "minus"
    | "text.bubble"
    | "xmark";
  readonly label: string;
  readonly detail?: string | null;
  readonly danger?: boolean;
  readonly onAction?: (() => void) | undefined;
  readonly actionLabel?: string;
  readonly iconSubtleColor: ColorValue;
}) {
  const content = (
    <View className="min-w-0 flex-row items-center gap-1.5 rounded-full px-2 py-1">
      <SymbolView name={props.icon} size={12} tintColor={props.iconSubtleColor} type="monochrome" />
      <Text
        className={
          props.danger
            ? "font-t3-medium text-xs text-danger-foreground"
            : "font-t3-medium text-xs text-foreground-muted"
        }
        numberOfLines={1}
      >
        {props.label}
      </Text>
      {props.detail ? (
        <Text
          className="min-w-0 max-w-[220px] shrink text-xs text-foreground-muted"
          numberOfLines={1}
        >
          · {props.detail}
        </Text>
      ) : null}
      {props.onAction ? (
        <Text className="shrink-0 text-xs text-primary">{props.actionLabel ?? "Open"}</Text>
      ) : null}
    </View>
  );

  return (
    <View className="mb-2 flex-row items-center gap-2 px-1">
      <View className="h-px flex-1 bg-adaptive-neutral-200-a80-white-a8" />
      {props.onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.actionLabel ?? "Open"}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onAction?.();
          }}
          className="max-w-[88%] rounded-full border border-adaptive-neutral-300-a60-white-a12 active:bg-subtle"
        >
          {content}
        </Pressable>
      ) : (
        content
      )}
      <View className="h-px flex-1 bg-adaptive-neutral-200-a80-white-a8" />
    </View>
  );
}

function SubagentRow(props: {
  readonly activity: ThreadFeedActivity;
  readonly iconSubtleColor: ColorValue;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const item = props.activity.projectedItem.item;
  if (item.type !== "subagent") return null;
  const title = subagentTitle(item.title);
  const status = subagentStatusLabel(item.status);
  const detail = subagentDetail(props.activity);
  const childThreadId = item.childThreadId;
  const content = (
    <View className="min-w-0 flex-row items-center gap-1.5 px-0.5 py-0.5">
      <View className="relative h-6 w-6 shrink-0 items-center justify-center">
        <SymbolView
          name={{ ios: "person.2", android: "groups" }}
          size={15}
          tintColor={props.iconSubtleColor}
          type="monochrome"
        />
        <View
          accessibilityLabel={status}
          className={`absolute right-0.5 bottom-0.5 h-1.5 w-1.5 rounded-full border-2 border-screen ${statusTone(item.status)}`}
        />
      </View>
      <Text className="min-w-0 flex-1 text-sm text-foreground-muted" numberOfLines={1}>
        {title}
      </Text>
    </View>
  );

  const copy = () => {
    copyTextWithHaptic([title, status, detail].filter(Boolean).join("\n"), {
      target: "thread-subagent-row",
      feedback: "selection",
    });
  };

  return childThreadId === null ? (
    <Pressable
      accessibilityLabel={`${title}, ${status}`}
      accessibilityHint="Long press to copy progress."
      onLongPress={copy}
      className="mb-1 min-h-8 active:bg-subtle"
    >
      {content}
    </Pressable>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${title}`}
      accessibilityHint={`${status}. Long press to copy progress.`}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onOpen(childThreadId);
      }}
      onLongPress={copy}
      className="mb-1 min-h-8 rounded-md active:bg-subtle"
    >
      {content}
    </Pressable>
  );
}

function renderLifecycleActivity(
  activity: ThreadFeedActivity,
  iconSubtleColor: ColorValue,
  onOpenSubagent: (threadId: ThreadId) => void,
  onOpenThread: (threadId: ThreadId) => void,
) {
  const item = activity.projectedItem.item;
  switch (item.type) {
    case "subagent":
      return (
        <SubagentRow
          key={activity.id}
          activity={activity}
          iconSubtleColor={iconSubtleColor}
          onOpen={onOpenSubagent}
        />
      );
    case "run_interrupt_request":
      return null;
    case "run_interrupt_result":
      return (
        <LifecycleDivider
          key={activity.id}
          icon="xmark"
          label="Run interrupted"
          detail={item.message}
          danger
          iconSubtleColor={iconSubtleColor}
        />
      );
    case "compaction": {
      const tokenDetail =
        item.beforeTokenCount === undefined && item.afterTokenCount === undefined
          ? null
          : `${item.beforeTokenCount ?? "?"} → ${item.afterTokenCount ?? "?"} tokens`;
      return (
        <LifecycleDivider
          key={activity.id}
          icon="minus"
          label="Context compacted"
          detail={item.summary ?? tokenDetail}
          iconSubtleColor={iconSubtleColor}
        />
      );
    }
    case "handoff":
      return (
        <LifecycleDivider
          key={activity.id}
          icon="arrow.left.arrow.right"
          label="Context handoff"
          detail={
            item.fromModelSelections?.length
              ? `${item.fromModelSelections.map((selection) => selection.model).join(", ")} → ${item.toModel ?? item.toProviderInstanceId}`
              : `${item.fromProviderInstanceIds.join(", ")} → ${item.toProviderInstanceId}`
          }
          danger={item.status === "failed"}
          iconSubtleColor={iconSubtleColor}
        />
      );
    case "fork": {
      const relatedThreadId =
        item.source.type === "run" ? item.source.threadId : item.targetThreadId;
      return (
        <LifecycleDivider
          key={activity.id}
          icon="arrow.triangle.branch"
          label={item.source.type === "run" ? "Forked from conversation" : "Conversation fork"}
          actionLabel="Open"
          onAction={() => onOpenThread(relatedThreadId)}
          iconSubtleColor={iconSubtleColor}
        />
      );
    }
    case "thread_created":
      return (
        <LifecycleDivider
          key={activity.id}
          icon="text.bubble"
          label="Created thread"
          detail={item.title}
          actionLabel="Open"
          onAction={() => onOpenThread(item.targetThreadId)}
          iconSubtleColor={iconSubtleColor}
        />
      );
    default:
      return null;
  }
}

export function V2LifecycleRows(props: {
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly iconSubtleColor: ColorValue;
  readonly onOpenSubagent: (threadId: ThreadId) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const activities = props.activities.filter(
    (activity) => v2LifecycleRowKind(activity.projectedItem.item.type) !== "skip",
  );
  if (activities.length === 0) return null;
  return (
    <View className="-mx-1 mb-1 px-1">
      {activities.map((activity) =>
        isV2LifecycleActivity(activity)
          ? renderLifecycleActivity(
              activity,
              props.iconSubtleColor,
              props.onOpenSubagent,
              props.onOpenThread,
            )
          : null,
      )}
    </View>
  );
}

export function V2ParentThreadDivider(props: {
  readonly parentTitle: string;
  readonly iconSubtleColor: ColorValue;
  readonly onOpenParent: () => void;
}) {
  return (
    <LifecycleDivider
      icon="arrow.left.arrow.right"
      label="Subagent of"
      detail={props.parentTitle}
      actionLabel="Open parent"
      onAction={props.onOpenParent}
      iconSubtleColor={props.iconSubtleColor}
    />
  );
}
