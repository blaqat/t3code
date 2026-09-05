import { useCallback, useState } from "react";
import type {
  AppRebuildArtifactState,
  AppRebuildThreadTag,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { HammerIcon, RotateCwIcon } from "lucide-react";

import { useAppRebuildThread } from "../../hooks/useAppRebuildThread";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";

type AppRebuildCardAction = "build" | "install" | "relaunch";

export function resolveAppRebuildCardAction(
  state: AppRebuildArtifactState | null,
): AppRebuildCardAction | null {
  if (state === null) return "build";
  switch (state.status) {
    case "idle":
    case "error":
      return "build";
    case "built":
      return "install";
    case "awaiting-relaunch":
      return "relaunch";
    case "building":
    case "installing":
      return null;
  }
}

export function isAppRebuildBusy(state: AppRebuildArtifactState | null): boolean {
  return state?.status === "building" || state?.status === "installing";
}

function appRebuildActionLabel(action: AppRebuildCardAction): string {
  if (action === "build") return "Build";
  if (action === "install") return "Install";
  return "Relaunch";
}

function appRebuildStatusCopy(
  tag: AppRebuildThreadTag,
  state: AppRebuildArtifactState | null,
): { readonly title: string; readonly detail: string } {
  if (state?.status === "building") {
    return {
      title: "Building desktop artifact",
      detail: state.message ?? "Running the desktop build.",
    };
  }
  if (state?.status === "built") {
    return {
      title: "Artifact ready to install",
      detail: state.message ?? "Install this build over the running app.",
    };
  }
  if (state?.status === "installing") {
    return { title: "Installing", detail: state.message ?? "Replacing the running app." };
  }
  if (state?.status === "awaiting-relaunch") {
    return {
      title: "Install finished",
      detail: state.message ?? "Relaunch to start the new build.",
    };
  }
  if (state?.status === "error") {
    return {
      title: "Rebuild failed",
      detail: state.message ?? "The desktop rebuild did not finish.",
    };
  }
  return {
    title: "Rebuild T3 Code",
    detail: `Build and install from ${tag.repoRoot}.`,
  };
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

export function AppRebuildCard(props: { readonly threadRef: ScopedThreadRef | undefined }) {
  const { tag, state, bridge } = useAppRebuildThread(props.threadRef);
  const [isPending, setIsPending] = useState(false);

  const runAction = useCallback(
    async (action: AppRebuildCardAction) => {
      if (tag === undefined || bridge === undefined || isPending) return;
      setIsPending(true);
      try {
        const result =
          action === "build"
            ? await bridge.build({ repoRoot: tag.repoRoot })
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
        toastRebuildFailure(
          "Rebuild failed",
          error instanceof Error ? error.message : "An unexpected error occurred.",
        );
      } finally {
        setIsPending(false);
      }
    },
    [bridge, isPending, tag],
  );

  if (tag === undefined) return null;

  const action = resolveAppRebuildCardAction(state);
  const busy = isAppRebuildBusy(state) || isPending;
  const copy = appRebuildStatusCopy(tag, state);
  const canAct = bridge !== undefined && action !== null && !busy;

  return (
    <div
      role="group"
      aria-label="Rebuild T3 Code"
      className="chat-markdown-app-rebuild my-[0.65rem] flex w-full min-w-0 flex-col gap-2 rounded-xl border border-border/70 bg-card/60 px-3 py-2.5 text-foreground shadow-xs"
      data-markdown-copy=""
    >
      <div className="flex w-full min-w-0 items-center gap-3">
        <span
          className={cn(
            "relative flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background shadow-xs",
            state?.status === "error" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {busy ? <Spinner className="size-5" /> : <HammerIcon aria-hidden className="size-5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{copy.title}</span>
          <span className="block text-xs text-muted-foreground">{copy.detail}</span>
        </span>
        {bridge === undefined ? (
          <span className="shrink-0 text-xs text-muted-foreground">Desktop app only</span>
        ) : action !== null ? (
          <Button
            type="button"
            size="sm"
            variant={state?.status === "error" ? "warning-outline" : "default"}
            className="shrink-0"
            disabled={!canAct}
            onClick={() => {
              void runAction(action);
            }}
          >
            {action === "relaunch" ? <RotateCwIcon aria-hidden className="size-3.5" /> : null}
            {appRebuildActionLabel(action)}
          </Button>
        ) : null}
      </div>
      {state !== null && state.logTail.length > 0 ? (
        <pre className="max-h-32 overflow-auto rounded-md border border-border/60 bg-background/70 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {state.logTail.join("\n")}
        </pre>
      ) : null}
    </div>
  );
}
