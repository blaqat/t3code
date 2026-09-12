import type {
  ModelSelection,
  ScheduledTask,
  ScheduledTaskSchedule,
  ScheduledTaskUpsertInput,
  ScheduledTaskUpsertSchedule,
  ServerConfig,
} from "@t3tools/contracts";
import {
  EnvironmentId,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  ProjectId,
  ScheduledTaskId,
} from "@t3tools/contracts";

import { buildModelOptions, resolveNewTaskModelSelection } from "../../lib/modelOptions";

/** JS day-of-week (0 = Sunday) rendered Monday-first. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
export const WEEKDAY_WEEKDAYS = [1, 2, 3, 4, 5] as const;
export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

const TIME_OF_DAY = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export type CadenceMode = "fixed" | "interval";

export interface CadenceDraft {
  readonly mode: CadenceMode;
  readonly intervalMinutes: string;
  readonly timeOfDay: string;
  readonly weekdays: ReadonlyArray<number>;
}

export const EMPTY_CADENCE_DRAFT: CadenceDraft = {
  mode: "fixed",
  intervalMinutes: "15",
  timeOfDay: "09:00",
  weekdays: [...WEEKDAY_WEEKDAYS],
};

export function cadenceDraftFromSchedule(schedule: ScheduledTaskSchedule): CadenceDraft {
  if (schedule.type === "interval") {
    return {
      mode: "interval",
      intervalMinutes: String(Math.max(1, Math.round(schedule.everyMs / 60_000))),
      timeOfDay: EMPTY_CADENCE_DRAFT.timeOfDay,
      weekdays: EMPTY_CADENCE_DRAFT.weekdays,
    };
  }
  const weekdays =
    schedule.weekdays && schedule.weekdays.length > 0 && schedule.weekdays.length < 7
      ? [...schedule.weekdays].sort((left, right) => left - right)
      : [...ALL_WEEKDAYS];
  return {
    mode: "fixed",
    intervalMinutes: EMPTY_CADENCE_DRAFT.intervalMinutes,
    timeOfDay: schedule.timeOfDay,
    weekdays,
  };
}

export function scheduleFromCadenceDraft(
  draft: CadenceDraft,
):
  | { readonly ok: true; readonly schedule: ScheduledTaskUpsertSchedule }
  | { readonly ok: false; readonly error: string } {
  if (draft.mode === "interval") {
    const minutes = Number.parseInt(draft.intervalMinutes.trim(), 10);
    if (!Number.isInteger(minutes) || minutes < 1) {
      return { ok: false, error: "Interval must be at least 1 minute." };
    }
    const everyMs = minutes * 60_000;
    if (everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS) {
      return { ok: false, error: "Interval must be at least 1 minute." };
    }
    return { ok: true, schedule: { type: "interval", everyMs } };
  }
  const timeOfDay = draft.timeOfDay.trim();
  if (!TIME_OF_DAY.test(timeOfDay)) {
    return { ok: false, error: "Time must be HH:MM in 24-hour form, such as 09:00." };
  }
  const uniqueDays = [...new Set(draft.weekdays.filter((day) => day >= 0 && day <= 6))].sort(
    (left, right) => left - right,
  );
  if (uniqueDays.length === 0) {
    return { ok: false, error: "Pick at least one weekday." };
  }
  const everyDay = uniqueDays.length === 7;
  return {
    ok: true,
    schedule: {
      type: "fixed_time",
      timeOfDay,
      ...(everyDay ? {} : { weekdays: uniqueDays }),
    },
  };
}

export function toggleWeekday(weekdays: ReadonlyArray<number>, day: number): ReadonlyArray<number> {
  const selected = new Set(weekdays);
  if (selected.has(day)) {
    if (selected.size === 1) return [...weekdays];
    selected.delete(day);
  } else {
    selected.add(day);
  }
  return [...selected].sort((left, right) => left - right);
}

function intervalLabel(everyMs: number): string {
  const minutes = everyMs / 60_000;
  if (Number.isInteger(minutes)) {
    if (minutes % (24 * 60) === 0) {
      const days = minutes / (24 * 60);
      return days === 1 ? "Every day" : `Every ${days}d`;
    }
    if (minutes % 60 === 0) {
      const hours = minutes / 60;
      return hours === 1 ? "Every hour" : `Every ${hours}h`;
    }
    return `Every ${minutes} min`;
  }
  return `Every ${Math.round(everyMs / 1000)} sec`;
}

function fixedTimeLabel(schedule: Extract<ScheduledTaskSchedule, { type: "fixed_time" }>): string {
  const weekdays = schedule.weekdays ?? [];
  const days =
    weekdays.length === 0
      ? "Daily"
      : weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5)
        ? "Weekdays"
        : weekdays.map((day) => WEEKDAY_LABELS[day]).join(", ");
  return `${days} · ${schedule.timeOfDay}`;
}

export function scheduleLabel(schedule: ScheduledTaskSchedule): string {
  return schedule.type === "interval" ? intervalLabel(schedule.everyMs) : fixedTimeLabel(schedule);
}

export function threadBindingLabel(threadId: string | null): string {
  return threadId === null ? "new thread each run" : "this thread";
}

export function taskSubtitle(task: Pick<ScheduledTask, "schedule" | "threadId">): string {
  return `${scheduleLabel(task.schedule)} · ${threadBindingLabel(task.threadId)}`;
}

export function enabledStatusLabel(enabled: boolean): string {
  return enabled ? "on" : "off";
}

/**
 * Human label for a run timestamp. Upcoming `nextRunAt` values are future
 * instants, so they render as "in 5m" instead of a misleading "just now".
 */
export function relativeNextRunLabel(value: string | null, nowMs = Date.now()): string {
  if (!value) return "Not scheduled";
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "Not scheduled";
  const diffMs = timestamp - nowMs;
  if (diffMs <= 0) {
    const elapsedMs = nowMs - timestamp;
    const minutes = Math.floor(elapsedMs / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }
  const minutes = Math.ceil(diffMs / 60_000);
  if (minutes < 2) return "in under a minute";
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
}

export function lastRunStatusLabel(status: ScheduledTask["lastRunStatus"]): string {
  if (status === "never") return "Never run";
  if (status === "running") return "Running";
  if (status === "succeeded") return "Last run succeeded";
  return "Last run failed";
}

export function resolveScheduledTaskEnvironment<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly connection: { readonly phase: string };
  },
>(environments: ReadonlyArray<T>, requestedId: EnvironmentId | null): T | null {
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  if (requestedId !== null) {
    return connected.find((environment) => environment.environmentId === requestedId) ?? null;
  }
  return connected[0] ?? null;
}

export function defaultModelSelectionForCreate(input: {
  readonly serverConfig: ServerConfig | null;
  readonly projectDefaultSelection: ModelSelection | null;
}): ModelSelection | null {
  const modelOptions = buildModelOptions(input.serverConfig, input.projectDefaultSelection);
  return resolveNewTaskModelSelection({
    draftSelection: null,
    projectDefaultSelection: input.projectDefaultSelection,
    stickySelection: null,
    modelOptions,
  });
}

const DEFAULT_CREATE_WORKSPACE = {
  type: "worktree",
  baseRef: "main",
  startFromOrigin: true,
} as const;

export function buildScheduledTaskUpsertInput(input: {
  readonly existing: ScheduledTask | null;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly schedule: ScheduledTaskUpsertSchedule;
  readonly projectId: string;
  readonly modelSelection: ModelSelection | null;
}):
  | { readonly ok: true; readonly input: ScheduledTaskUpsertInput }
  | { readonly ok: false; readonly error: string } {
  const title = input.title.trim();
  const prompt = input.prompt.trim();
  if (title.length === 0) {
    return { ok: false, error: "Add a name for this schedule." };
  }
  if (prompt.length === 0) {
    return { ok: false, error: "Add a prompt for this schedule." };
  }
  if (input.projectId.trim().length === 0) {
    return { ok: false, error: "Pick a project." };
  }
  const modelSelection = input.existing?.modelSelection ?? input.modelSelection;
  if (modelSelection === null) {
    return { ok: false, error: "Connect a provider to create a schedule." };
  }
  if (input.existing) {
    return {
      ok: true,
      input: {
        id: input.existing.id,
        title,
        prompt,
        enabled: input.enabled,
        schedule: input.schedule,
        projectId: input.existing.projectId,
        threadId: input.existing.threadId,
        workspaceStrategy: input.existing.workspaceStrategy,
        modelSelection,
        runtimeMode: input.existing.runtimeMode,
        interactionMode: input.existing.interactionMode,
        creationSource: input.existing.creationSource,
      },
    };
  }
  return {
    ok: true,
    input: {
      title,
      prompt,
      enabled: input.enabled,
      schedule: input.schedule,
      projectId: ProjectId.make(input.projectId),
      threadId: null,
      workspaceStrategy: DEFAULT_CREATE_WORKSPACE,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      creationSource: "mobile",
    },
  };
}

export function commandErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : String(error);
}

export function parseScheduledTaskRouteIds(params: {
  readonly environmentId?: string;
  readonly taskId?: string;
}): {
  readonly environmentId: EnvironmentId | null;
  readonly taskId: ScheduledTaskId | null;
} {
  return {
    environmentId:
      params.environmentId !== undefined && params.environmentId.trim().length > 0
        ? EnvironmentId.make(params.environmentId)
        : null,
    taskId:
      params.taskId !== undefined && params.taskId.trim().length > 0
        ? ScheduledTaskId.make(params.taskId)
        : null,
  };
}
