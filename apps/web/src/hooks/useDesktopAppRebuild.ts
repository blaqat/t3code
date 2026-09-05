import { useCallback, useEffect, useState } from "react";
import type { AppRebuildArtifactState, DesktopBridge } from "@t3tools/contracts";

import { resolveAppRebuildCardAction } from "../components/chat/AppRebuildCard";
import { stackedThreadToast, toastManager } from "../components/ui/toast";

type AppRebuildBridge = NonNullable<DesktopBridge["appRebuild"]>;
type AppRebuildAction = NonNullable<ReturnType<typeof resolveAppRebuildCardAction>>;

function getAppRebuildBridge(): AppRebuildBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.appRebuild;
}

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
  readonly isPending: boolean;
  readonly runAction: (action: AppRebuildAction) => Promise<void>;
} {
  const [state, setState] = useState<AppRebuildArtifactState | null>(null);
  const [isPending, setIsPending] = useState(false);
  const bridge = getAppRebuildBridge();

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
      if (bridge === undefined || isPending) return;
      if (action === "build" && (repoRoot === null || repoRoot.trim().length === 0)) return;
      setIsPending(true);
      try {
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
      } catch (error) {
        toastRebuildFailure("Rebuild failed", unexpectedErrorMessage(error));
      } finally {
        setIsPending(false);
      }
    },
    [bridge, isPending, repoRoot],
  );

  return { state, bridge, isPending, runAction };
}
