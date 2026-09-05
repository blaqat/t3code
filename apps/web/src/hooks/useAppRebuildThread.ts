import { useEffect, useState } from "react";
import type {
  AppRebuildArtifactState,
  AppRebuildThreadTag,
  DesktopBridge,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { resolveAppRebuildTag } from "@t3tools/contracts";

import { useProject, useThreadShell } from "../state/entities";

type AppRebuildBridge = NonNullable<DesktopBridge["appRebuild"]>;

function getAppRebuildBridge(): AppRebuildBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.appRebuild;
}

export function useAppRebuildThread(threadRef: ScopedThreadRef | undefined): {
  readonly tag: AppRebuildThreadTag | undefined;
  readonly state: AppRebuildArtifactState | null;
  readonly bridge: AppRebuildBridge | undefined;
} {
  const shell = useThreadShell(threadRef ?? null);
  const project = useProject(
    threadRef === undefined || shell === null
      ? null
      : { environmentId: threadRef.environmentId, projectId: shell.projectId },
  );
  const tag = resolveAppRebuildTag(shell?.source.tags, project?.workspaceRoot);
  const [state, setState] = useState<AppRebuildArtifactState | null>(null);

  useEffect(() => {
    if (tag === undefined) {
      setState(null);
      return;
    }

    const bridge = getAppRebuildBridge();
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
  }, [tag]);

  return {
    tag,
    state,
    bridge: tag === undefined ? undefined : getAppRebuildBridge(),
  };
}
