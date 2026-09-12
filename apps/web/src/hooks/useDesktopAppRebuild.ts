import { useCallback, useEffect, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/unstable/reactivity";
import type { AppRebuildArtifactState, DesktopBridge } from "@t3tools/contracts";

import { resolveAppRebuildCardAction } from "../components/chat/AppRebuildCard";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { appRebuildEnvironment } from "../state/appRebuild";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { randomUUID } from "../lib/utils";

type AppRebuildBridge = NonNullable<DesktopBridge["appRebuild"]>;
type AppRebuildAction = NonNullable<ReturnType<typeof resolveAppRebuildCardAction>>;

function getAppRebuildBridge(): AppRebuildBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.appRebuild;
}
const EMPTY_RELAY_RESULT = Atom.make(null);

function unexpectedErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

function toastRebuildFailure(title: string, description: string): void {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description,
    }),
  );
}

export function useDesktopAppRebuild(repoRoot: string | null): {
  readonly state: AppRebuildArtifactState | null;
  readonly bridge: AppRebuildBridge | undefined;
  readonly desktopConnected: boolean;
  readonly isPending: boolean;
  readonly runAction: (action: AppRebuildAction) => Promise<void>;
} {
  const [state, setState] = useState<AppRebuildArtifactState | null>(null);
  const [isPending, setIsPending] = useState(false);
  const bridge = getAppRebuildBridge();
  const environmentId = usePrimaryEnvironmentId();
  const relayResult = useAtomValue(
    environmentId === null
      ? EMPTY_RELAY_RESULT
      : appRebuildEnvironment.state({ environmentId, input: { role: "client" } }),
  );
  const requestRelayAction = useAtomCommand(appRebuildEnvironment.request, {
    label: "request Mac rebuild",
    reportFailure: false,
  });
  const relayState =
    relayResult !== null && AsyncResult.isSuccess(relayResult) ? relayResult.value : null;

  useEffect(() => {
    if (bridge === undefined) {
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
  }, [bridge]);

  const runAction = useCallback(
    async (action: AppRebuildAction) => {
      if (isPending) return;
      if (action === "build" && (repoRoot === null || repoRoot.trim().length === 0)) return;
      setIsPending(true);
      try {
        if (bridge !== undefined) {
          const result =
            action === "build"
              ? await bridge.build({ repoRoot: repoRoot ?? "" })
              : action === "install"
                ? await bridge.install()
                : await bridge.relaunch();
          if (!result.accepted) {
            toastRebuildFailure(
              "Could not start rebuild",
              result.state.message ?? "Another rebuild step is already running.",
            );
            return;
          }
          if (result.state.status === "error") {
            toastRebuildFailure(
              "Rebuild failed",
              result.state.message ?? "The desktop rebuild did not finish.",
            );
          }
          return;
        }
        if (environmentId !== null)
          await requestRelayAction({
            environmentId,
            input: {
              requestId: randomUUID(),
              action,
              repoRoot: action === "build" ? repoRoot : null,
            },
          });
      } catch (error) {
        toastRebuildFailure("Rebuild failed", unexpectedErrorMessage(error));
      } finally {
        setIsPending(false);
      }
    },
    [bridge, environmentId, isPending, repoRoot, requestRelayAction],
  );

  return {
    state: bridge === undefined ? (relayState?.state ?? null) : state,
    bridge,
    desktopConnected: bridge !== undefined || relayState?.desktopConnected === true,
    isPending,
    runAction,
  };
}
