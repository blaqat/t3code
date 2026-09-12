import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ScheduledTask, ScheduledTaskId } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AndroidScreenHeader } from "../../components/AndroidScreenHeader";
import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { ThemedSwitch } from "../../components/ThemedSwitch";
import { NativeHeaderToolbar, NativeStackScreenOptions } from "../../native/StackHeader";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import {
  commandErrorMessage,
  enabledStatusLabel,
  lastRunStatusLabel,
  relativeNextRunLabel,
  taskSubtitle,
} from "./SettingsScheduledTasks.logic";

function reportFailure(title: string, error: unknown) {
  Alert.alert(title, commandErrorMessage(error));
}

function useOpenScheduledTaskForm() {
  const navigation = useNavigation();
  return useCallback(
    (input: { readonly environmentId?: EnvironmentId; readonly taskId?: ScheduledTaskId }) => {
      navigation.navigate("SettingsSheet", {
        screen: "SettingsContent",
        params: {
          screen: "SettingsScheduledTaskForm",
          params: {
            ...(input.environmentId ? { environmentId: String(input.environmentId) } : {}),
            ...(input.taskId ? { taskId: String(input.taskId) } : {}),
          },
        },
      });
    },
    [navigation],
  );
}

function useNowTick(intervalMs: number) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return nowMs;
}

export function SettingsScheduledTasksRouteScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const headerIconColor = useUniwindTheme()["--color-icon"];
  const { environments } = useEnvironments();
  const nowMs = useNowTick(15_000);
  const openScheduledTaskForm = useOpenScheduledTaskForm();
  const connectedEnvironments = useMemo(
    () => environments.filter((environment) => environment.connection.phase === "connected"),
    [environments],
  );
  const openCreate = useCallback(() => {
    openScheduledTaskForm({
      environmentId: connectedEnvironments[0]?.environmentId,
    });
  }, [connectedEnvironments, openScheduledTaskForm]);

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      {Platform.OS === "android" ? (
        <>
          <NativeStackScreenOptions options={{ headerShown: false }} />
          <AndroidScreenHeader
            title="Scheduled"
            onBack={() => navigation.goBack()}
            actions={[
              {
                accessibilityLabel: "New schedule",
                icon: "plus",
                onPress: openCreate,
              },
            ]}
          />
        </>
      ) : (
        <NativeHeaderToolbar placement="right">
          <NativeHeaderToolbar.Button
            accessibilityLabel="New schedule"
            icon="plus"
            onPress={openCreate}
            separateBackground
            tintColor={headerIconColor}
          />
        </NativeHeaderToolbar>
      )}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {connectedEnvironments.length === 0 ? (
          <SettingsSection>
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="clock"
                size={28}
                tintColorClassName={"accent-icon"}
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                No connected environment
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                Connect an environment to read, pause, or run scheduled tasks.
              </Text>
            </View>
          </SettingsSection>
        ) : (
          connectedEnvironments.map((environment) => (
            <EnvironmentScheduledTasksSection
              key={environment.environmentId}
              environmentId={environment.environmentId}
              environmentLabel={environment.label}
              showEnvironmentLabel={connectedEnvironments.length > 1}
              nowMs={nowMs}
              onCreate={() =>
                openScheduledTaskForm({
                  environmentId: environment.environmentId,
                })
              }
              onOpen={(task) =>
                openScheduledTaskForm({
                  environmentId: environment.environmentId,
                  taskId: task.id,
                })
              }
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function EnvironmentScheduledTasksSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly showEnvironmentLabel: boolean;
  readonly nowMs: number;
  readonly onCreate: () => void;
  readonly onOpen: (task: ScheduledTask) => void;
}) {
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({
      environmentId: props.environmentId,
      input: {},
    }),
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task set enabled",
    reportFailure: false,
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
    reportFailure: false,
  });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const tasks = tasksQuery.data?.tasks ?? [];

  const toggleEnabled = async (task: ScheduledTask, enabled: boolean) => {
    if (busyTaskId !== null) return;
    setBusyTaskId(task.id);
    const result = await setTaskEnabled({
      environmentId: props.environmentId,
      input: { id: task.id, enabled },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure("Could not update schedule", squashAtomCommandFailure(result));
    }
  };

  const runNow = async (task: ScheduledTask) => {
    if (busyTaskId !== null) return;
    setBusyTaskId(task.id);
    const result = await runTaskNow({
      environmentId: props.environmentId,
      input: { id: task.id },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure("Could not run schedule", squashAtomCommandFailure(result));
    }
  };

  return (
    <SettingsSection
      title={props.showEnvironmentLabel ? props.environmentLabel : "Scheduled tasks"}
    >
      {tasksQuery.error ? (
        <View className="px-4 py-6">
          <Text className="text-sm text-danger-foreground">{tasksQuery.error}</Text>
        </View>
      ) : tasksQuery.data === null && tasksQuery.isPending ? (
        <View className="items-center gap-3 px-6 py-8">
          <ActivityIndicator />
          <Text className="text-center text-sm text-foreground-muted">Loading schedules…</Text>
        </View>
      ) : tasks.length === 0 ? (
        <View className="items-center gap-3 px-6 py-8">
          <SymbolView
            name="clock"
            size={28}
            tintColorClassName={"accent-icon"}
            type="monochrome"
            weight="regular"
          />
          <Text className="text-center text-base text-foreground">No schedule tasks yet</Text>
          <Text className="text-center text-sm text-foreground-muted">
            Create one to run a prompt on an interval or at a fixed time.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={props.onCreate}
            className="rounded-full bg-primary px-4 py-2 active:opacity-70"
          >
            <Text className="text-base font-t3-medium text-primary-foreground">New schedule</Text>
          </Pressable>
        </View>
      ) : (
        tasks.map((task, index) => (
          <ScheduledTaskRow
            key={task.id}
            task={task}
            first={index === 0}
            nowMs={props.nowMs}
            busy={busyTaskId === task.id}
            onOpen={() => props.onOpen(task)}
            onRunNow={() => void runNow(task)}
            onEnabledChange={(enabled) => void toggleEnabled(task, enabled)}
          />
        ))
      )}
    </SettingsSection>
  );
}

function ScheduledTaskRow(props: {
  readonly task: ScheduledTask;
  readonly first: boolean;
  readonly nowMs: number;
  readonly busy: boolean;
  readonly onOpen: () => void;
  readonly onRunNow: () => void;
  readonly onEnabledChange: (enabled: boolean) => void;
}) {
  const { task } = props;
  return (
    <View className={props.first ? "p-4" : "border-t border-border-subtle p-4"}>
      <View className="flex-row items-start gap-3">
        <Pressable
          accessibilityLabel={`Edit ${task.title}`}
          accessibilityRole="button"
          onPress={props.onOpen}
          className="min-w-0 flex-1 gap-1"
        >
          <Text className="text-lg text-foreground" numberOfLines={1}>
            {task.title}
          </Text>
          <Text className="text-sm text-foreground-muted" numberOfLines={2}>
            {taskSubtitle(task)}
          </Text>
          <Text className="text-xs text-foreground-muted">
            Next {relativeNextRunLabel(task.nextRunAt, props.nowMs)}
            {task.lastRunStatus === "never" ? "" : ` · ${lastRunStatusLabel(task.lastRunStatus)}`}
          </Text>
          {task.lastRunError ? (
            <Text className="text-xs text-danger-foreground" numberOfLines={3}>
              {task.lastRunError}
            </Text>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityLabel={`Run ${task.title}`}
          accessibilityRole="button"
          disabled={props.busy}
          hitSlop={8}
          onPress={props.onRunNow}
          className="size-11 items-center justify-center rounded-full active:opacity-70 disabled:opacity-40"
        >
          <SymbolView
            name="play"
            size={18}
            tintColorClassName={"accent-icon"}
            type="monochrome"
            weight="semibold"
          />
        </Pressable>
        <ThemedSwitch
          accessibilityLabel={`${task.title} ${enabledStatusLabel(task.enabled)}`}
          disabled={props.busy}
          onValueChange={props.onEnabledChange}
          value={task.enabled}
        />
      </View>
    </View>
  );
}
