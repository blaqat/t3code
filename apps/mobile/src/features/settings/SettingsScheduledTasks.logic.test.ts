import {
  EnvironmentId,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
  type ServerConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ALL_WEEKDAYS,
  buildScheduledTaskUpsertInput,
  cadenceDraftFromSchedule,
  defaultModelSelectionForCreate,
  enabledStatusLabel,
  lastRunStatusLabel,
  parseScheduledTaskRouteIds,
  relativeNextRunLabel,
  resolveScheduledTaskEnvironment,
  scheduleFromCadenceDraft,
  scheduleLabel,
  taskSubtitle,
  threadBindingLabel,
  toggleWeekday,
} from "./SettingsScheduledTasks.logic";

const NOW = Date.parse("2026-09-11T13:00:00.000Z");

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  const instanceId = ProviderInstanceId.make("codex");
  return {
    id: ScheduledTaskId.make("scheduled-task:test"),
    title: "Daily usage digest",
    prompt: "Summarize usage",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "07:00", weekdays: [1, 2, 3, 4, 5] },
    projectId: ProjectId.make("project-test"),
    threadId: ThreadId.make("thread-test"),
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "mcp",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    nextRunAt: "2026-09-11T13:05:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...overrides,
  };
}

describe("scheduleLabel", () => {
  it("labels weekday fixed times the way the phone list should read", () => {
    expect(
      scheduleLabel({ type: "fixed_time", timeOfDay: "07:00", weekdays: [1, 2, 3, 4, 5] }),
    ).toBe("Weekdays · 07:00");
  });

  it("labels a daily fixed time when weekdays are omitted", () => {
    expect(scheduleLabel({ type: "fixed_time", timeOfDay: "09:00" })).toBe("Daily · 09:00");
  });

  it("lists mixed weekdays by name", () => {
    expect(scheduleLabel({ type: "fixed_time", timeOfDay: "18:30", weekdays: [1, 3] })).toBe(
      "Mon, Wed · 18:30",
    );
  });

  it("collapses hour and day intervals instead of dumping minutes", () => {
    expect(scheduleLabel({ type: "interval", everyMs: 6 * 60 * 60_000 })).toBe("Every 6h");
    expect(scheduleLabel({ type: "interval", everyMs: 60 * 60_000 })).toBe("Every hour");
    expect(scheduleLabel({ type: "interval", everyMs: 24 * 60 * 60_000 })).toBe("Every day");
    expect(scheduleLabel({ type: "interval", everyMs: 15 * 60_000 })).toBe("Every 15 min");
  });
});

describe("taskSubtitle", () => {
  it("joins cadence with the thread binding from the spec mock", () => {
    expect(taskSubtitle(makeTask())).toBe("Weekdays · 07:00 · this thread");
    expect(
      taskSubtitle(
        makeTask({ threadId: null, schedule: { type: "interval", everyMs: 6 * 60 * 60_000 } }),
      ),
    ).toBe("Every 6h · new thread each run");
  });
});

describe("relativeNextRunLabel", () => {
  it("says not scheduled when the timestamp is missing or invalid", () => {
    expect(relativeNextRunLabel(null, NOW)).toBe("Not scheduled");
    expect(relativeNextRunLabel("not-a-date", NOW)).toBe("Not scheduled");
  });

  it("describes upcoming and past runs without calling past-only formatters", () => {
    expect(relativeNextRunLabel("2026-09-11T13:00:30.000Z", NOW)).toBe("in under a minute");
    expect(relativeNextRunLabel("2026-09-11T13:05:00.000Z", NOW)).toBe("in 5m");
    expect(relativeNextRunLabel("2026-09-11T16:00:00.000Z", NOW)).toBe("in 3h");
    expect(relativeNextRunLabel("2026-09-11T12:59:30.000Z", NOW)).toBe("just now");
    expect(relativeNextRunLabel("2026-09-11T12:10:00.000Z", NOW)).toBe("50m ago");
  });
});

describe("cadence draft conversion", () => {
  it("round-trips a weekday fixed schedule without turning it into daily", () => {
    const schedule = { type: "fixed_time" as const, timeOfDay: "07:00", weekdays: [1, 2, 3, 4, 5] };
    const converted = scheduleFromCadenceDraft(cadenceDraftFromSchedule(schedule));
    expect(converted).toEqual({ ok: true, schedule });
  });

  it("omits weekdays when every day is selected so the server stores a daily run", () => {
    const converted = scheduleFromCadenceDraft({
      mode: "fixed",
      intervalMinutes: "15",
      timeOfDay: "09:00",
      weekdays: [...ALL_WEEKDAYS],
    });
    expect(converted).toEqual({
      ok: true,
      schedule: { type: "fixed_time", timeOfDay: "09:00" },
    });
  });

  it("rejects incomplete cadence fields instead of inventing a schedule", () => {
    expect(
      scheduleFromCadenceDraft({
        mode: "interval",
        intervalMinutes: "0",
        timeOfDay: "09:00",
        weekdays: [1],
      }).ok,
    ).toBe(false);
    expect(
      scheduleFromCadenceDraft({
        mode: "fixed",
        intervalMinutes: "15",
        timeOfDay: "25:00",
        weekdays: [1],
      }).ok,
    ).toBe(false);
  });

  it("keeps at least one weekday selected", () => {
    expect(toggleWeekday([1], 1)).toEqual([1]);
    expect(toggleWeekday([1, 2], 1)).toEqual([2]);
    expect(toggleWeekday([1], 2)).toEqual([1, 2]);
  });

  it("lifts a legacy sub-minute interval to the one-minute write minimum when editing", () => {
    const draft = cadenceDraftFromSchedule({
      type: "interval",
      everyMs: MIN_SCHEDULED_TASK_INTERVAL_MS - 1,
    });
    expect(draft.intervalMinutes).toBe("1");
    expect(scheduleFromCadenceDraft(draft)).toEqual({
      ok: true,
      schedule: { type: "interval", everyMs: MIN_SCHEDULED_TASK_INTERVAL_MS },
    });
  });
});

describe("buildScheduledTaskUpsertInput", () => {
  it("creates on the existing scheduler with mobile source and a new thread each run", () => {
    const built = buildScheduledTaskUpsertInput({
      existing: null,
      title: " Replay drift check ",
      prompt: " Check fork-features drift ",
      enabled: false,
      schedule: { type: "interval", everyMs: 6 * 60 * 60_000 },
      projectId: "project-test",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input).toMatchObject({
      title: "Replay drift check",
      prompt: "Check fork-features drift",
      enabled: false,
      threadId: null,
      creationSource: "mobile",
      workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
      runtimeMode: "full-access",
      interactionMode: "default",
    });
    expect(built.input.id).toBeUndefined();
  });

  it("edits cadence without rewriting identity, binding, or creation source", () => {
    const existing = makeTask();
    const built = buildScheduledTaskUpsertInput({
      existing,
      title: "Daily usage digest",
      prompt: "Summarize usage",
      enabled: true,
      schedule: { type: "fixed_time", timeOfDay: "08:00", weekdays: [1, 2, 3, 4, 5] },
      projectId: "ignored-on-edit",
      modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "opus" },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input).toMatchObject({
      id: existing.id,
      projectId: existing.projectId,
      threadId: existing.threadId,
      workspaceStrategy: existing.workspaceStrategy,
      modelSelection: existing.modelSelection,
      creationSource: "mcp",
      schedule: { type: "fixed_time", timeOfDay: "08:00", weekdays: [1, 2, 3, 4, 5] },
    });
  });

  it("refuses a create that is missing a prompt, project, or model", () => {
    expect(
      buildScheduledTaskUpsertInput({
        existing: null,
        title: "Digest",
        prompt: " ",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: "project-test",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      }).ok,
    ).toBe(false);
    expect(
      buildScheduledTaskUpsertInput({
        existing: null,
        title: "Digest",
        prompt: "Go",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: "",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      }).ok,
    ).toBe(false);
    expect(
      buildScheduledTaskUpsertInput({
        existing: null,
        title: "Digest",
        prompt: "Go",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: "project-test",
        modelSelection: null,
      }).ok,
    ).toBe(false);
  });
});

describe("resolveScheduledTaskEnvironment", () => {
  const environmentA = EnvironmentId.make("environment-a");
  const environmentB = EnvironmentId.make("environment-b");

  it("does not fall through to another environment when the requested one is offline", () => {
    expect(
      resolveScheduledTaskEnvironment(
        [
          { environmentId: environmentA, connection: { phase: "offline" } },
          { environmentId: environmentB, connection: { phase: "connected" } },
        ],
        environmentA,
      ),
    ).toBeNull();
  });

  it("defaults to the first connected environment", () => {
    expect(
      resolveScheduledTaskEnvironment(
        [
          { environmentId: environmentA, connection: { phase: "offline" } },
          { environmentId: environmentB, connection: { phase: "connected" } },
        ],
        null,
      )?.environmentId,
    ).toBe(environmentB);
  });
});

describe("defaultModelSelectionForCreate", () => {
  it("prefers the project default when that model is still selectable", () => {
    const instanceId = ProviderInstanceId.make("codex");
    const config = {
      providers: [
        {
          instanceId,
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [
            {
              slug: "gpt-5.4",
              name: "GPT-5.4",
              isCustom: false,
              isDefault: true,
              capabilities: null,
            },
            { slug: "gpt-5.6-sol", name: "GPT-5.6 Sol", isCustom: false, capabilities: null },
          ],
        },
      ],
    } as unknown as ServerConfig;
    expect(
      defaultModelSelectionForCreate({
        serverConfig: config,
        projectDefaultSelection: { instanceId, model: "gpt-5.6-sol" },
      }),
    ).toMatchObject({ instanceId, model: "gpt-5.6-sol" });
  });
});

describe("parseScheduledTaskRouteIds", () => {
  it("treats missing or blank params as create", () => {
    expect(parseScheduledTaskRouteIds({})).toEqual({ environmentId: null, taskId: null });
    expect(parseScheduledTaskRouteIds({ environmentId: "  ", taskId: "" })).toEqual({
      environmentId: null,
      taskId: null,
    });
  });
});

describe("status labels", () => {
  it("keeps pause and last-run copy short", () => {
    expect(enabledStatusLabel(true)).toBe("on");
    expect(enabledStatusLabel(false)).toBe("off");
    expect(threadBindingLabel(null)).toBe("new thread each run");
    expect(lastRunStatusLabel("failed")).toBe("Last run failed");
  });
});
