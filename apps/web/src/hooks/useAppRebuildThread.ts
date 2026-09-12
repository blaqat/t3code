import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { Atom } from "effect/unstable/reactivity";
import { useCallback, useEffect, useState } from "react";
import type {
  AppRebuildArtifactState,
  AppRebuildThreadTag,
  DesktopBridge,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { resolveAppRebuildTag } from "@t3tools/contracts";

import { useProject, useThreadShell } from "../state/entities";
import { appRebuildEnvironment } from "../state/appRebuild";
import { useAtomCommand } from "../state/use-atom-command";
import { randomUUID } from "../lib/utils";
import { stackedThreadToast, toastManager } from "../components/ui/toast";

type AppRebuildBridge = NonNullable<DesktopBridge["appRebuild"]>;
const EMPTY_RELAY_RESULT = Atom.make(null);

function getAppRebuildBridge(): AppRebuildBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.appRebuild;
}

function toastRebuildFailure(title: string, description: string): void {
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
}

export function useAppRebuildThread(threadRef: ScopedThreadRef | undefined): {
  readonly tag: AppRebuildThreadTag | undefined;
  readonly state: AppRebuildArtifactState | null;
  readonly bridge: AppRebuildBridge | undefined;
  readonly desktopConnected: boolean;
  readonly isPending: boolean;
  readonly runAction: (action: "build" | "install" | "relaunch") => Promise<void>;
} {
  const shell = useThreadShell(threadRef ?? null);
  const project = useProject(
    threadRef === undefined || shell === null
      ? null
      : { environmentId: threadRef.environmentId, projectId: shell.projectId },
  );
  const tag = resolveAppRebuildTag(shell?.source.tags, project?.workspaceRoot);
  const relayResult = useAtomValue(
    threadRef === undefined
      ? EMPTY_RELAY_RESULT
      : appRebuildEnvironment.state({
          environmentId: threadRef.environmentId,
          input: { role: "client" },
        }),
  );
  const requestRelayAction = useAtomCommand(appRebuildEnvironment.request, {
    label: "request Mac rebuild",
    reportFailure: false,
  });
  const relayState =
    threadRef !== undefined && relayResult !== null && AsyncResult.isSuccess(relayResult)
      ? relayResult.value
      : null;
  const [state, setState] = useState<AppRebuildArtifactState | null>(null);
  const [isPending, setIsPending] = useState(false);
  const bridge = getAppRebuildBridge();

  useEffect(() => {
    if (tag === undefined || bridge === undefined) {
      setState(null);
      return;
    }

    let cancelled = false;
    void bridge.getState().then(
      (next) => {
        if (!cancelled) setState(next);
      },
      () => {
        if (!cancelled) setState(null);
      },
    );
    const unsubscribe = bridge.onState((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [bridge, tag]);

  const runAction = useCallback(
    async (action: "build" | "install" | "relaunch") => {
      if (tag === undefined || isPending) return;
      setIsPending(true);
      try {
        if (bridge !== undefined) {
          const result =
            action === "build"
              ? await bridge.build({ repoRoot: tag.repoRoot })
              : action === "install"
                ? await bridge.install()
                : await bridge.relaunch();
          if (!result.accepted || result.state.status === "error") {
            toastRebuildFailure("Rebuild failed", result.state.message ?? "The rebuild failed.");
          }
          return;
        }
        const result = await requestRelayAction({
          environmentId: threadRef!.environmentId,
          input: {
            requestId: randomUUID(),
            action,
            repoRoot: action === "build" ? tag.repoRoot : null,
          },
        });
        if (result._tag === "Success" && result.value.desktopConnected === false) {
          return;
        }
      } catch (error) {
        toastRebuildFailure(
          "Rebuild failed",
          error instanceof Error ? error.message : "An unexpected error occurred.",
        );
      } finally {
        setIsPending(false);
      }
    },
    [bridge, isPending, requestRelayAction, tag, threadRef],
  );

  return {
    tag,
    state: bridge === undefined ? (relayState?.state ?? null) : state,
    bridge: tag === undefined ? undefined : bridge,
    desktopConnected: relayState?.desktopConnected ?? bridge !== undefined,
    isPending,
    runAction,
  };
}
