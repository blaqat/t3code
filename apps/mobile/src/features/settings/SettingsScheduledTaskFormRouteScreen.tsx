import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useCallback, useMemo, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AndroidScreenHeader } from "../../components/AndroidScreenHeader";
import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/AppText";
import { ThemedSwitch } from "../../components/ThemedSwitch";
import { ConnectionSheetButton } from "../connection/ConnectionSheetButton";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import {
  ALL_WEEKDAYS,
  buildScheduledTaskUpsertInput,
  cadenceDraftFromSchedule,
  commandErrorMessage,
  defaultModelSelectionForCreate,
  EMPTY_CADENCE_DRAFT,
  parseScheduledTaskRouteIds,
  resolveScheduledTaskEnvironment,
  scheduleFromCadenceDraft,
  toggleWeekday,
  WEEKDAY_LABELS,
  WEEKDAY_ORDER,
  WEEKDAY_SHORT,
  type CadenceDraft,
  type CadenceMode,
} from "./SettingsScheduledTasks.logic";

type FormRouteProps = StaticScreenProps<
  | {
      environmentId?: string;
      taskId?: string;
    }
  | undefined
>;

interface FormDraft {
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly cadence: CadenceDraft;
  readonly projectId: string;
}

function emptyFormDraft(projectId: string): FormDraft {
  return {
    title: "",
    prompt: "",
    enabled: true,
    cadence: EMPTY_CADENCE_DRAFT,
    projectId,
  };
}

function draftFromTask(task: ScheduledTask): FormDraft {
  return {
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    cadence: cadenceDraftFromSchedule(task.schedule),
    projectId: task.projectId,
  };
}

function reportFailure(title: string, error: unknown) {
  Alert.alert(title, commandErrorMessage(error));
}

export function SettingsScheduledTaskFormRouteScreen({ route }: FormRouteProps) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environmentId: requestedEnvironmentId, taskId } = parseScheduledTaskRouteIds(
    route.params ?? {},
  );
  const { environments } = useEnvironments();
  const connectedEnvironments = useMemo(
    () => environments.filter((environment) => environment.connection.phase === "connected"),
    [environments],
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () =>
      resolveScheduledTaskEnvironment(connectedEnvironments, requestedEnvironmentId)
        ?.environmentId ?? null,
  );
  const environment =
    resolveScheduledTaskEnvironment(connectedEnvironments, selectedEnvironmentId) ??
    resolveScheduledTaskEnvironment(connectedEnvironments, requestedEnvironmentId);
  const environmentId = environment?.environmentId ?? null;
  const editing = taskId !== null;
  const title = editing ? "Edit Task" : "New Task";

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      {Platform.OS === "android" ? (
        <>
          <NativeStackScreenOptions options={{ headerShown: false }} />
          <AndroidScreenHeader title={title} onBack={() => navigation.goBack()} />
        </>
      ) : (
        <NativeStackScreenOptions options={{ title }} />
      )}
      {environmentId === null ? (
        <View className="flex-1 items-center justify-center gap-2 px-6">
          <Text className="text-center text-base text-foreground">No connected environment</Text>
          <Text className="text-center text-sm text-foreground-muted">
            Connect an environment to create or edit a schedule.
          </Text>
        </View>
      ) : (
        <EnvironmentScheduledTaskForm
          connectedEnvironmentIds={connectedEnvironments.map((item) => item.environmentId)}
          connectedEnvironmentLabels={Object.fromEntries(
            connectedEnvironments.map((item) => [item.environmentId, item.label]),
          )}
          editing={editing}
          environmentId={environmentId}
          insetsBottom={insets.bottom}
          onEnvironmentChange={editing ? undefined : setSelectedEnvironmentId}
          taskId={taskId}
        />
      )}
    </View>
  );
}

function EnvironmentScheduledTaskForm(props: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ReturnType<typeof parseScheduledTaskRouteIds>["taskId"];
  readonly editing: boolean;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly connectedEnvironmentLabels: Readonly<Record<string, string>>;
  readonly onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  readonly insetsBottom: number;
}) {
  const navigation = useNavigation();
  const allProjects = useProjects();
  const projects = useMemo(
    () => allProjects.filter((project) => project.environmentId === props.environmentId),
    [allProjects, props.environmentId],
  );
  const serverConfig = useEnvironmentServerConfig(props.environmentId);
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({
      environmentId: props.environmentId,
      input: {},
    }),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
    reportFailure: false,
  });
  const deleteTask = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
    reportFailure: false,
  });
  const task = tasksQuery.data?.tasks.find((candidate) => candidate.id === props.taskId) ?? null;
  const editingTaskMissing = props.editing && tasksQuery.data !== null && task === null;
  const [draft, setDraft] = useState<FormDraft | null>(() => {
    if (task) return draftFromTask(task);
    if (props.editing) return null;
    return emptyFormDraft(projects[0]?.id ?? "");
  });
  const [saving, setSaving] = useState(false);

  if (draft === null && task) {
    setDraft(draftFromTask(task));
  }
  if (draft !== null && draft.projectId === "" && projects[0]) {
    setDraft({ ...draft, projectId: projects[0].id });
  }

  const selectedProject = projects.find((project) => project.id === draft?.projectId) ?? null;
  const modelSelection = defaultModelSelectionForCreate({
    serverConfig,
    projectDefaultSelection: selectedProject?.defaultModelSelection ?? null,
  });

  const save = useCallback(async () => {
    if (draft === null || saving || editingTaskMissing) return;
    const cadence = scheduleFromCadenceDraft(draft.cadence);
    if (!cadence.ok) {
      reportFailure("Schedule is incomplete", cadence.error);
      return;
    }
    const built = buildScheduledTaskUpsertInput({
      existing: task,
      title: draft.title,
      prompt: draft.prompt,
      enabled: draft.enabled,
      schedule: cadence.schedule,
      projectId: draft.projectId,
      modelSelection,
    });
    if (!built.ok) {
      reportFailure("Schedule is incomplete", built.error);
      return;
    }
    setSaving(true);
    const result = await upsertTask({
      environmentId: props.environmentId,
      input: built.input,
    });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        reportFailure("Could not save schedule", squashAtomCommandFailure(result));
      }
      return;
    }
    navigation.goBack();
  }, [
    draft,
    editingTaskMissing,
    modelSelection,
    navigation,
    props.environmentId,
    saving,
    task,
    upsertTask,
  ]);

  const confirmDelete = useCallback(() => {
    if (task === null || saving) return;
    Alert.alert("Delete this schedule?", "The task is removed from the environment scheduler.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setSaving(true);
            const result = await deleteTask({
              environmentId: props.environmentId,
              input: { id: task.id },
            });
            setSaving(false);
            if (result._tag === "Failure") {
              if (!isAtomCommandInterrupted(result)) {
                reportFailure("Could not delete schedule", squashAtomCommandFailure(result));
              }
              return;
            }
            navigation.goBack();
          })();
        },
      },
    ]);
  }, [deleteTask, navigation, props.environmentId, saving, task]);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-6 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(props.insetsBottom, 18) + 18 }}
    >
      {editingTaskMissing ? (
        <Text className="px-2 text-sm text-danger-foreground" role="status">
          This automation no longer exists.
        </Text>
      ) : null}

      {props.onEnvironmentChange && props.connectedEnvironmentIds.length > 1 ? (
        <SettingsSection title="Environment">
          {props.connectedEnvironmentIds.map((environmentId, index) => (
            <PickerRow
              key={environmentId}
              first={index === 0}
              label={props.connectedEnvironmentLabels[environmentId] ?? environmentId}
              selected={environmentId === props.environmentId}
              onPress={() => props.onEnvironmentChange?.(environmentId)}
            />
          ))}
        </SettingsSection>
      ) : null}

      <SettingsSection title="Task">
        <View className="gap-3 p-4">
          <Field label="Name">
            <TextInput
              accessibilityLabel="Schedule name"
              placeholder="e.g. Daily usage digest"
              value={draft?.title ?? ""}
              onChangeText={(title) =>
                setDraft((current) => (current ? { ...current, title } : current))
              }
            />
          </Field>
          <Field label="Prompt">
            <TextInput
              accessibilityLabel="Schedule prompt"
              multiline
              placeholder="What should the agent do each time this runs?"
              textAlignVertical="top"
              className="min-h-28"
              value={draft?.prompt ?? ""}
              onChangeText={(prompt) =>
                setDraft((current) => (current ? { ...current, prompt } : current))
              }
            />
          </Field>
        </View>
      </SettingsSection>

      {!props.editing ? (
        <SettingsSection title="Project">
          {projects.length === 0 ? (
            <View className="px-4 py-6">
              <Text className="text-sm text-foreground-muted">
                This environment has no projects yet.
              </Text>
            </View>
          ) : (
            projects.map((project, index) => (
              <PickerRow
                key={project.id}
                first={index === 0}
                label={project.title}
                selected={draft?.projectId === project.id}
                onPress={() =>
                  setDraft((current) => (current ? { ...current, projectId: project.id } : current))
                }
              />
            ))
          )}
        </SettingsSection>
      ) : null}

      <SettingsSection title="Cadence">
        <View className="gap-4 p-4">
          <View className="flex-row gap-1 rounded-2xl bg-subtle p-1">
            {(
              [
                ["fixed", "Daily"],
                ["interval", "Interval"],
              ] as const satisfies ReadonlyArray<readonly [CadenceMode, string]>
            ).map(([mode, label]) => {
              const selected = (draft?.cadence.mode ?? "fixed") === mode;
              return (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() =>
                    setDraft((current) =>
                      current ? { ...current, cadence: { ...current.cadence, mode } } : current,
                    )
                  }
                  className={cn(
                    "flex-1 items-center rounded-xl py-2",
                    selected ? "bg-card" : "bg-transparent",
                  )}
                >
                  <Text
                    className={
                      selected
                        ? "text-base font-t3-medium text-foreground"
                        : "text-base text-foreground-muted"
                    }
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {draft?.cadence.mode === "interval" ? (
            <Field label="Every">
              <View className="flex-row items-center gap-3">
                <TextInput
                  accessibilityLabel="Interval minutes"
                  className="w-24 text-center"
                  keyboardType="number-pad"
                  value={draft.cadence.intervalMinutes}
                  onChangeText={(intervalMinutes) =>
                    setDraft((current) =>
                      current
                        ? { ...current, cadence: { ...current.cadence, intervalMinutes } }
                        : current,
                    )
                  }
                />
                <Text className="text-base text-foreground-muted">minutes</Text>
              </View>
            </Field>
          ) : (
            <>
              <Field label="Run at">
                <TextInput
                  accessibilityLabel="Time of day"
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="w-32 text-center"
                  placeholder="09:00"
                  value={draft?.cadence.timeOfDay ?? ""}
                  onChangeText={(timeOfDay) =>
                    setDraft((current) =>
                      current
                        ? { ...current, cadence: { ...current.cadence, timeOfDay } }
                        : current,
                    )
                  }
                />
              </Field>
              <View className="flex-row flex-wrap gap-2">
                {WEEKDAY_ORDER.map((day) => {
                  const selected = (draft?.cadence.weekdays ?? ALL_WEEKDAYS).includes(day);
                  return (
                    <Pressable
                      key={day}
                      accessibilityLabel={WEEKDAY_LABELS[day]}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                cadence: {
                                  ...current.cadence,
                                  weekdays: toggleWeekday(current.cadence.weekdays, day),
                                },
                              }
                            : current,
                        )
                      }
                      className={cn(
                        "size-10 items-center justify-center rounded-full border",
                        selected ? "border-primary bg-primary" : "border-border bg-transparent",
                      )}
                    >
                      <Text
                        className={
                          selected
                            ? "text-xs font-t3-medium text-primary-foreground"
                            : "text-xs font-t3-medium text-foreground-muted"
                        }
                      >
                        {WEEKDAY_SHORT[day]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}
        </View>
        <View className="flex-row items-center gap-4 border-t border-border-subtle p-4">
          <View className="min-w-0 flex-1">
            <Text className="text-lg text-foreground">Enabled</Text>
            <Text className="text-sm text-foreground-muted">
              Paused tasks stay saved but do not run.
            </Text>
          </View>
          <ThemedSwitch
            accessibilityLabel="Enabled"
            value={draft?.enabled ?? true}
            onValueChange={(enabled) =>
              setDraft((current) => (current ? { ...current, enabled } : current))
            }
          />
        </View>
      </SettingsSection>

      <ConnectionSheetButton
        disabled={saving || editingTaskMissing || draft === null}
        icon="checkmark"
        label={props.editing ? "Save task" : "Create task"}
        onPress={() => void save()}
        tone="primary"
      />
      {props.editing ? (
        <ConnectionSheetButton
          disabled={saving || editingTaskMissing}
          icon="trash"
          label="Delete"
          onPress={confirmDelete}
          tone="danger"
        />
      ) : null}
    </ScrollView>
  );
}

function Field(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="text-sm font-t3-medium text-foreground-muted">{props.label}</Text>
      {props.children}
    </View>
  );
}

function PickerRow(props: {
  readonly first: boolean;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected }}
      onPress={props.onPress}
      className={
        props.first
          ? "flex-row items-center gap-4 p-4"
          : "flex-row items-center gap-4 border-t border-border-subtle p-4"
      }
    >
      <Text className="min-w-0 flex-1 text-lg text-foreground">{props.label}</Text>
      {props.selected ? (
        <SymbolView
          name="checkmark"
          size={18}
          tintColorClassName={"accent-icon"}
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </Pressable>
  );
}
