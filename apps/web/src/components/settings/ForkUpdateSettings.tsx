import { CircleCheckIcon, HammerIcon, LoaderIcon, RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ForkUpdateInventory, ForkUpdateSession } from "@t3tools/contracts";
import { DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH } from "@t3tools/contracts/settings";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";

import { isAppRebuildBusy, resolveAppRebuildCardAction } from "../chat/AppRebuildCard";
import {
  canStartForkUpdateFromInventory,
  describeForkUpdateInventory,
  describeForkUpdateSession,
  getSettingsRebuildButtonLabel,
  resolveForkUpdateProject,
  resolveForkUpdateUpstreamBranch,
} from "../forkUpdate.logic";
import { useDesktopAppRebuild } from "../../hooks/useDesktopAppRebuild";
import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import {
  checkForkUpdateManifest,
  describeForkUpdateCommandFailure,
  getForkUpdateSession,
  startForkUpdate,
} from "../../state/forkUpdate";
import { primaryServerConfigAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

function unexpectedErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function RebuildDesktopButton() {
  const projects = useProjects();
  const environmentId = usePrimaryEnvironmentId();
  const serverCwd = useAtomValue(primaryServerConfigAtom)?.cwd ?? null;
  const { matched } = useMemo(
    () => resolveForkUpdateProject({ projects, environmentId, serverCwd }),
    [environmentId, projects, serverCwd],
  );
  const repoRoot = matched?.workspaceRoot ?? null;
  const { state, bridge, isPending, runAction } = useDesktopAppRebuild(repoRoot);
  const action = resolveAppRebuildCardAction(state);
  const busy = isAppRebuildBusy(state) || isPending;
  const awaitingRelaunch = state?.status === "awaiting-relaunch";

  if (bridge === undefined) return null;

  return (
    <Button
      size="xs"
      variant="default"
      className={
        awaitingRelaunch
          ? "bg-success/15 text-success hover:bg-success/22 hover:text-success"
          : undefined
      }
      disabled={busy || action === null || (action === "build" && repoRoot === null)}
      onClick={() => {
        if (action === null) return;
        void runAction(action);
      }}
    >
      {busy ? (
        <LoaderIcon className="mx-1 size-3.5 animate-spin" />
      ) : awaitingRelaunch ? (
        <CircleCheckIcon className="mx-1 size-3.5" />
      ) : (
        <HammerIcon className="mx-1 size-3.5" />
      )}
      {getSettingsRebuildButtonLabel(state)}
    </Button>
  );
}

export function ForkUpdateSettingsSection() {
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const serverCwd = useAtomValue(primaryServerConfigAtom)?.cwd ?? null;
  const { matched, hint } = useMemo(
    () => resolveForkUpdateProject({ projects, environmentId, serverCwd }),
    [environmentId, projects, serverCwd],
  );
  const project = hint;
  const [resolvedRepoRoot, setResolvedRepoRoot] = useState<string | null>(null);
  const repoRoot = matched?.workspaceRoot ?? resolvedRepoRoot;
  const upstreamBranch = resolveForkUpdateUpstreamBranch(settings.forkUpdateUpstreamBranch);
  const checkManifest = useAtomCommand(checkForkUpdateManifest, { reportFailure: false });
  const startUpdate = useAtomCommand(startForkUpdate, { reportFailure: false });
  const readSession = useAtomCommand(getForkUpdateSession, { reportFailure: false });
  const { state: rebuildState, bridge, isPending, runAction } = useDesktopAppRebuild(repoRoot);
  const rebuildAction = resolveAppRebuildCardAction(rebuildState);
  const rebuildBusy = isAppRebuildBusy(rebuildState) || isPending;

  const [inventory, setInventory] = useState<ForkUpdateInventory | null>(null);
  const [session, setSession] = useState<ForkUpdateSession | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const openUpdateThread = useCallback(
    async (nextSession: ForkUpdateSession, envId: EnvironmentId) => {
      if (nextSession.updateThreadId === null) return;
      await navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: envId,
          threadId: nextSession.updateThreadId,
        },
      });
    },
    [navigate],
  );

  useEffect(() => {
    if (environmentId === null || project === null) {
      setSession(null);
      return;
    }
    let cancelled = false;
    void readSession({
      environmentId,
      input: { projectId: project.id },
    }).then((result) => {
      if (cancelled || result._tag !== "Success") return;
      setSession(result.value.session);
      if (result.value.session !== null) {
        setResolvedRepoRoot(result.value.session.repoRoot);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, project, readSession]);

  const handleCheck = useCallback(async () => {
    if (environmentId === null || project === null || isChecking) return;
    setIsChecking(true);
    setCheckError(null);
    const result = await checkManifest({
      environmentId,
      input: {
        projectId: project.id,
        upstreamBranch,
        fetch: true,
      },
    });
    setIsChecking(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const message = describeForkUpdateCommandFailure(result);
      setInventory(null);
      setCheckError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not check for updates",
          description: message,
        }),
      );
      return;
    }
    setInventory(result.value.inventory);
    setResolvedRepoRoot(result.value.repoRoot);
  }, [checkManifest, environmentId, isChecking, project, upstreamBranch]);

  const handleStart = useCallback(async () => {
    if (environmentId === null || project === null || isStarting) return;
    setIsStarting(true);
    const result = await startUpdate({
      environmentId,
      input: {
        projectId: project.id,
        upstreamBranch,
      },
    });
    setIsStarting(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not start update",
          description: describeForkUpdateCommandFailure(result),
        }),
      );
      return;
    }
    setSession(result.value.session);
    setResolvedRepoRoot(result.value.session.repoRoot);
    if (result.value.session.inventory !== null) {
      setInventory(result.value.session.inventory);
    }
    await openUpdateThread(result.value.session, environmentId);
  }, [environmentId, isStarting, openUpdateThread, project, startUpdate, upstreamBranch]);

  const handleRebuild = useCallback(() => {
    if (rebuildAction === null) return;
    void runAction(rebuildAction);
  }, [rebuildAction, runAction]);

  const checkoutPrefix = resolvedRepoRoot !== null ? `${resolvedRepoRoot}. ` : "";
  const checkDescription = checkError
    ? checkError
    : inventory !== null
      ? `${checkoutPrefix}${describeForkUpdateInventory(inventory)}`
      : session !== null
        ? `${checkoutPrefix}${describeForkUpdateSession(session)}`
        : "Compares the T3 Code checkout that has fork-features.json with the selected upstream branch.";

  const showStart = canStartForkUpdateFromInventory(inventory);
  const checkDisabled = environmentId === null || project === null || isChecking || isStarting;

  return (
    <SettingsSection id="fork-updates" title="Fork updates">
      <SettingsRow
        {...searchableSetting("fork-update-upstream")}
        description="Branch on the upstream remote this fork is rebuilt from. Defaults to main."
        resetAction={
          settings.forkUpdateUpstreamBranch !== DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH ? (
            <SettingResetButton
              label="upstream branch"
              onClick={() =>
                updateSettings({
                  forkUpdateUpstreamBranch: DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH,
                })
              }
            />
          ) : null
        }
        control={
          <DraftInput
            size="sm"
            className="w-full sm:w-56"
            value={settings.forkUpdateUpstreamBranch}
            onCommit={(next) =>
              updateSettings({
                forkUpdateUpstreamBranch: resolveForkUpdateUpstreamBranch(next),
              })
            }
            placeholder={DEFAULT_FORK_UPDATE_UPSTREAM_BRANCH}
            spellCheck={false}
            aria-label="Upstream branch"
          />
        }
      />
      <SettingsRow
        {...searchableSetting("fork-update-check")}
        description={checkDescription}
        control={
          <div className="flex items-center gap-2">
            {showStart ? (
              <Button
                size="sm"
                variant="default"
                disabled={checkDisabled}
                onClick={() => {
                  void handleStart();
                }}
              >
                {isStarting ? <LoaderIcon className="size-3.5 animate-spin" /> : null}
                Start update
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={checkDisabled}
              onClick={() => {
                void handleCheck();
              }}
            >
              {isChecking ? (
                <LoaderIcon className="size-3.5 animate-spin" />
              ) : (
                <RefreshCwIcon className="size-3.5" />
              )}
              {isChecking ? "Checking…" : "Check for updates"}
            </Button>
          </div>
        }
      />
      <SettingsRow
        {...searchableSetting("rebuild-app")}
        description={
          bridge === undefined
            ? "Build and install this checkout. Available in the desktop app."
            : repoRoot === null
              ? "Open the T3 Code project to rebuild from its checkout."
              : (rebuildState?.message ??
                "Build and install the running desktop app from this checkout.")
        }
        control={
          bridge === undefined ? (
            <span className="text-xs text-muted-foreground">Desktop app only</span>
          ) : (
            <Button
              size="sm"
              variant={rebuildState?.status === "error" ? "warning-outline" : "default"}
              disabled={
                rebuildBusy ||
                rebuildAction === null ||
                (rebuildAction === "build" && repoRoot === null)
              }
              onClick={handleRebuild}
            >
              {rebuildBusy ? (
                <LoaderIcon className="size-3.5 animate-spin" />
              ) : rebuildAction === "relaunch" ? (
                <CircleCheckIcon className="size-3.5" />
              ) : (
                <HammerIcon className="size-3.5" />
              )}
              {getSettingsRebuildButtonLabel(rebuildState)}
            </Button>
          )
        }
      />
    </SettingsSection>
  );
}
