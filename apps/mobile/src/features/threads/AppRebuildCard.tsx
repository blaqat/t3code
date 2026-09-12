import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import {
  APP_REBUILD_COMPLETION_MARKER,
  resolveAppRebuildTag,
  type AppRebuildArtifactState,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { AppText as Text } from "../../components/AppText";
import { SymbolView } from "../../components/AppSymbol";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useProject, useThreadShell } from "../../state/entities";
import { appRebuildEnvironment } from "../../state/appRebuild";
import { useAtomCommand } from "../../state/use-atom-command";

export function hasAppRebuildOption(markdown: string): boolean {
  return markdown.includes(APP_REBUILD_COMPLETION_MARKER);
}

function actionForState(state: AppRebuildArtifactState | null) {
  if (state?.status === "built") return "install" as const;
  if (state?.status === "awaiting-relaunch") return "relaunch" as const;
  if (state?.status === "building" || state?.status === "installing") return null;
  return "build" as const;
}

function statusCopy(state: AppRebuildArtifactState | null, connected: boolean) {
  if (!connected) return { title: "Rebuild T3 Code", detail: "Waiting for Litter on your Mac" };
  if (state?.status === "building") {
    return { title: "Building desktop artifact", detail: state.message ?? "Running on your Mac." };
  }
  if (state?.status === "built") {
    return { title: "Artifact ready to install", detail: state.message ?? "Install on your Mac." };
  }
  if (state?.status === "installing") {
    return { title: "Installing", detail: state.message ?? "Replacing the running app." };
  }
  if (state?.status === "awaiting-relaunch") {
    return { title: "Install finished", detail: state.message ?? "Relaunch your Mac app." };
  }
  if (state?.status === "error") {
    return { title: "Rebuild failed", detail: state.message ?? "The desktop rebuild failed." };
  }
  return { title: "Rebuild T3 Code", detail: "Build and install on your Mac." };
}

export function AppRebuildCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const shell = useThreadShell({ environmentId: props.environmentId, threadId: props.threadId });
  const project = useProject(
    shell === null ? null : { environmentId: props.environmentId, projectId: shell.projectId },
  );
  const tag = resolveAppRebuildTag(shell?.source.tags, project?.workspaceRoot);
  const relayResult = useAtomValue(
    appRebuildEnvironment.state({ environmentId: props.environmentId, input: { role: "client" } }),
  );
  const request = useAtomCommand(appRebuildEnvironment.request, {
    label: "request Mac rebuild",
    reportFailure: true,
  });
  const [pending, setPending] = useState(false);
  const relay = AsyncResult.isSuccess(relayResult) ? relayResult.value : null;
  const state = relay?.state ?? null;
  const connected = relay?.desktopConnected ?? false;
  const action = actionForState(state);
  const copy = statusCopy(state, connected);
  const busy = pending || action === null;

  const onPress = useCallback(async () => {
    if (tag === undefined || action === null || pending) return;
    setPending(true);
    try {
      await request({
        environmentId: props.environmentId,
        input: {
          requestId: uuidv4(),
          action,
          repoRoot: action === "build" ? tag.repoRoot : null,
        },
      });
    } finally {
      setPending(false);
    }
  }, [action, pending, props.environmentId, request, tag]);

  if (tag === undefined) return null;

  return (
    <View className="my-2 gap-2 rounded-2xl border border-border bg-card px-3 py-3">
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-xl bg-subtle">
          {busy ? <ActivityIndicator size="small" /> : <SymbolView name="hammer" size={18} />}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-t3-bold text-sm text-foreground">{copy.title}</Text>
          <Text
            className={cn(
              "text-xs",
              connected ? "text-foreground-muted" : "text-adaptive-amber-700-300",
            )}
          >
            {copy.detail}
          </Text>
        </View>
        {action !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={connected ? action : "Retry Mac rebuild"}
            disabled={busy}
            onPress={() => void onPress()}
            className="min-h-9 rounded-lg bg-primary px-3 justify-center active:opacity-70 disabled:opacity-40"
          >
            <Text className="font-t3-bold text-xs text-primary-foreground">
              {connected ? action[0]!.toUpperCase() + action.slice(1) : "Retry"}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {state?.logTail.length ? (
        <Text className="rounded-lg bg-background px-2 py-2 font-mono text-2xs text-foreground-muted">
          {state.logTail.join("\n")}
        </Text>
      ) : null}
    </View>
  );
}
