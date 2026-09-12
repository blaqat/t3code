import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH,
  type AppRebuildArtifactState,
  type EnvironmentId,
  type ForkUpdateSession,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveForkUpdateProject } from "@t3tools/shared/forkUpdateProject";
import { AppText as Text } from "../../components/AppText";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironments } from "../../state/environments";
import { useProjects, useServerConfigs } from "../../state/entities";
import { appRebuildEnvironment } from "../../state/appRebuild";
import {
  checkForkUpdateManifest,
  describeForkUpdateFailure,
  finalizeForkUpdate,
  getForkUpdateSession,
  startForkUpdate,
} from "../../state/forkUpdate";
import { SettingsSection } from "./components/SettingsSection";

type SessionByEnvironment = Record<string, ForkUpdateSession | null>;
type MessageByEnvironment = Record<string, string>;

function ActionButton(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-h-10 justify-center rounded-lg bg-primary px-3 active:opacity-70 disabled:opacity-40"
    >
      <Text className="font-t3-bold text-xs text-primary-foreground">{props.label}</Text>
    </Pressable>
  );
}

function rebuildAction(state: AppRebuildArtifactState | null) {
  if (state?.status === "built") return "install" as const;
  if (state?.status === "awaiting-relaunch") return "relaunch" as const;
  if (state?.status === "building" || state?.status === "installing") return null;
  return "build" as const;
}

function EnvironmentForkUpdateControls(props: {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject | undefined;
  readonly rebuildRepoRoot: string | null;
  readonly session: ForkUpdateSession | null;
  readonly message: string | undefined;
  readonly disabled: boolean;
  readonly onRun: (environmentId: EnvironmentId, operation: () => Promise<void>) => void;
  readonly onSession: (environmentId: EnvironmentId, session: ForkUpdateSession | null) => void;
  readonly onMessage: (environmentId: EnvironmentId, message: string) => void;
}) {
  const { environmentId, project, onMessage, onRun, onSession, session } = props;
  const relayResult = useAtomValue(
    appRebuildEnvironment.state({ environmentId, input: { role: "client" } }),
  );
  const check = useAtomCommand(checkForkUpdateManifest, { reportFailure: false });
  const start = useAtomCommand(startForkUpdate, { reportFailure: false });
  const apply = useAtomCommand(finalizeForkUpdate, { reportFailure: false });
  const readSession = useAtomCommand(getForkUpdateSession, { reportFailure: false });
  const rebuild = useAtomCommand(appRebuildEnvironment.request, { reportFailure: false });
  const relay = AsyncResult.isSuccess(relayResult) ? relayResult.value : null;
  const state = relay?.state ?? null;
  const desktopConnected = relay?.desktopConnected ?? false;
  const action = rebuildAction(state);
  const [resolvedRepoRoot, setResolvedRepoRoot] = useState<string | null>(null);
  const repoRoot = props.rebuildRepoRoot ?? resolvedRepoRoot;

  const loadSession = useCallback(async () => {
    if (project === undefined) return;
    const result = await readSession({
      environmentId,
      input: { projectId: project.id },
    });
    if (AsyncResult.isSuccess(result)) {
      onSession(environmentId, result.value.session);
      if (result.value.session !== null) {
        setResolvedRepoRoot(result.value.session.repoRoot);
      }
    }
  }, [environmentId, onSession, project, readSession]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleCheck = useCallback(() => {
    onRun(environmentId, async () => {
      if (project === undefined) return;
      const result = await check({
        environmentId,
        input: {
          projectId: project.id,
          upstreamBranch: DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH,
          fetch: true,
        },
      });
      if (AsyncResult.isSuccess(result)) {
        onMessage(environmentId, `${result.value.inventory.incomingCommitCount} incoming commits`);
        setResolvedRepoRoot(result.value.repoRoot);
        await loadSession();
      } else {
        onMessage(environmentId, describeForkUpdateFailure(result));
      }
    });
  }, [check, environmentId, loadSession, onMessage, onRun, project]);

  const handleStart = useCallback(() => {
    onRun(environmentId, async () => {
      if (project === undefined) return;
      const result = await start({
        environmentId,
        input: { projectId: project.id, upstreamBranch: DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH },
      });
      if (AsyncResult.isSuccess(result)) {
        onSession(environmentId, result.value.session);
        setResolvedRepoRoot(result.value.session.repoRoot);
      } else {
        onMessage(environmentId, describeForkUpdateFailure(result));
      }
    });
  }, [environmentId, onMessage, onRun, onSession, project, start]);

  const handleApply = useCallback(() => {
    onRun(environmentId, async () => {
      if (session === null) return;
      const result = await apply({
        environmentId,
        input: { sessionId: session.id, confirmMutateCheckout: true },
      });
      if (AsyncResult.isSuccess(result)) {
        onSession(environmentId, result.value.session);
      } else {
        onMessage(environmentId, describeForkUpdateFailure(result));
      }
    });
  }, [apply, environmentId, onMessage, onRun, onSession, session]);

  const handleRebuild = useCallback(() => {
    onRun(environmentId, async () => {
      if (action === null || (action === "build" && repoRoot === null)) return;
      await rebuild({
        environmentId,
        input: {
          requestId: uuidv4(),
          action,
          repoRoot: action === "build" ? repoRoot : null,
        },
      });
    });
  }, [action, environmentId, onRun, rebuild, repoRoot]);

  return (
    <View className="gap-3 p-4">
      <Text className="text-sm text-foreground-muted">
        {repoRoot ?? project?.workspaceRoot ?? "No project is registered for this environment."}
      </Text>
      <Text className="text-xs text-foreground-muted">
        {desktopConnected
          ? (state?.message ?? "Build and install this checkout on your Mac.")
          : "Waiting for Litter on your Mac"}
      </Text>
      {props.message ? (
        <Text className="text-xs text-foreground-muted">{props.message}</Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <ActionButton
          label="Check"
          disabled={props.disabled || project === undefined}
          onPress={handleCheck}
        />
        <ActionButton
          label="Start"
          disabled={props.disabled || project === undefined}
          onPress={handleStart}
        />
        <ActionButton
          label="Apply"
          disabled={props.disabled || props.session?.id === undefined}
          onPress={handleApply}
        />
        <ActionButton
          label="Rebuild"
          disabled={
            props.disabled ||
            (action === "build" ? repoRoot === null : false) ||
            !desktopConnected ||
            action === null
          }
          onPress={handleRebuild}
        />
      </View>
      {props.disabled ? <ActivityIndicator /> : null}
    </View>
  );
}

export function SettingsForkUpdateRouteScreen() {
  const insets = useSafeAreaInsets();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const [busy, setBusy] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionByEnvironment>({});
  const [messages, setMessages] = useState<MessageByEnvironment>({});
  const projectsByEnvironment = useMemo(() => {
    const result = new Map<
      string,
      { readonly hint: EnvironmentProject | undefined; readonly matchedRoot: string | null }
    >();
    for (const environment of environments) {
      const { matched, hint } = resolveForkUpdateProject({
        projects,
        environmentId: environment.environmentId,
        serverCwd: serverConfigs.get(environment.environmentId)?.cwd ?? null,
      });
      result.set(environment.environmentId, {
        hint: hint ?? undefined,
        matchedRoot: matched?.workspaceRoot ?? null,
      });
    }
    return result;
  }, [environments, projects, serverConfigs]);

  const run = useCallback(
    async (environmentId: string, operation: () => Promise<void>) => {
      if (busy !== null) return;
      setBusy(environmentId);
      try {
        await operation();
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );
  const setSession = useCallback(
    (environmentId: EnvironmentId, session: ForkUpdateSession | null) => {
      setSessions((current) => ({ ...current, [environmentId]: session }));
    },
    [],
  );
  const setMessage = useCallback((environmentId: EnvironmentId, message: string) => {
    setMessages((current) => ({ ...current, [environmentId]: message }));
  }, []);

  return (
    <View className="flex-1 bg-sheet">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {environments.map((environment) => {
          const key = environment.environmentId;
          const resolved = projectsByEnvironment.get(key);
          return (
            <SettingsSection key={key} title={environment.label}>
              <EnvironmentForkUpdateControls
                environmentId={key}
                project={resolved?.hint}
                rebuildRepoRoot={resolved?.matchedRoot ?? null}
                session={sessions[key] ?? null}
                message={messages[key]}
                disabled={busy !== null}
                onRun={run}
                onSession={setSession}
                onMessage={setMessage}
              />
            </SettingsSection>
          );
        })}
        {environments.length === 0 ? (
          <Text className="text-center text-sm text-foreground-muted">
            Connect an environment to manage fork updates.
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
