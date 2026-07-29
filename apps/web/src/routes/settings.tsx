import { CircleCheckIcon, HammerIcon, LoaderIcon, RotateCcwIcon } from "lucide-react";
import {
  Outlet,
  createFileRoute,
  redirect,
  useCanGoBack,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import { useSettingsRestore } from "../components/settings/SettingsPanels";
import { Button } from "../components/ui/button";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { SidebarInset } from "../components/ui/sidebar";
import { isElectron } from "../env";
import {
  FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE,
  getForkUpdateBuildCompleteToast,
  getForkUpdateRebuildButtonLabel,
  getForkUpdateRebuildSettledFailureToast,
  isForkUpdateInProgress,
} from "../components/forkUpdate.logic";
import { useForkUpdateState } from "../state/forkUpdate";
import { cn } from "~/lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";

function RestoreDefaultsButton({ onRestored }: { onRestored: () => void }) {
  const { changedSettingLabels, restoreDefaults } = useSettingsRestore(onRestored);

  return (
    <Button
      size="xs"
      variant="ghost"
      disabled={changedSettingLabels.length === 0}
      onClick={() => void restoreDefaults()}
    >
      <RotateCcwIcon className="mx-1 size-3.5" />
      Restore defaults
    </Button>
  );
}

function unexpectedErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

function RebuildDesktopButton() {
  const forkUpdateState = useForkUpdateState();
  const [starting, setStarting] = useState(false);
  const awaitingRelaunch = forkUpdateState?.status === "awaiting-close";
  const statusInProgress = isForkUpdateInProgress(forkUpdateState?.status);
  const inProgress = starting || statusInProgress;
  const label = starting
    ? (forkUpdateState?.stageLabel ?? "Building…")
    : getForkUpdateRebuildButtonLabel(forkUpdateState);

  useEffect(() => {
    if (statusInProgress) {
      setStarting(false);
    }
  }, [statusInProgress]);

  const promptFinalize = useCallback(() => {
    const bridge = window.desktopBridge;
    if (!bridge) return;
    if (!window.confirm(FORK_UPDATE_RELAUNCH_CONFIRMATION_MESSAGE)) return;
    void bridge.finalizeForkUpdate().catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not install update",
          description: unexpectedErrorMessage(error),
        }),
      );
    });
  }, []);

  const handleRebuild = () => {
    const bridge = window.desktopBridge;
    if (!bridge || inProgress) return;
    if (awaitingRelaunch) {
      promptFinalize();
      return;
    }
    setStarting(true);
    void bridge
      .rebuildForkUpdate()
      .then((state) => {
        setStarting(false);
        if (state.status === "awaiting-close") {
          toastManager.add({
            type: "success",
            ...getForkUpdateBuildCompleteToast(),
          });
          return;
        }
        const failure = getForkUpdateRebuildSettledFailureToast(state);
        if (failure === null) return;
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: failure.title,
            description: failure.description,
          }),
        );
      })
      .catch((error: unknown) => {
        setStarting(false);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not start rebuild",
            description: unexpectedErrorMessage(error),
          }),
        );
      });
  };

  return (
    <Button
      size="xs"
      variant="default"
      className={
        awaitingRelaunch
          ? "bg-success/15 text-success hover:bg-success/22 hover:text-success"
          : undefined
      }
      disabled={inProgress}
      onClick={handleRebuild}
    >
      {inProgress ? (
        <LoaderIcon className="mx-1 size-3.5 animate-spin" />
      ) : awaitingRelaunch ? (
        <CircleCheckIcon className="mx-1 size-3.5" />
      ) : (
        <HammerIcon className="mx-1 size-3.5" />
      )}
      {label}
    </Button>
  );
}

function SettingsContentLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const [restoreSignal, setRestoreSignal] = useState(0);
  const showRestoreDefaults = location.pathname === "/settings/general";
  const handleRestored = () => setRestoreSignal((value) => value + 1);
  const navigateBackWithinApp = useCallback(() => {
    if (canGoBack) {
      window.history.back();
      return;
    }
    void navigate({ to: "/" });
  }, [canGoBack, navigate]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();

        const activeElement = document.activeElement;
        if (activeElement instanceof HTMLElement) {
          activeElement.blur();
        }

        navigateBackWithinApp();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigateBackWithinApp]);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none bg-background text-foreground isolate">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        {!isElectron && (
          <header
            className={cn(
              "workspace-topbar px-3 transition-[padding-left] duration-200 ease-linear motion-reduce:transition-none sm:px-5",
              COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            )}
          >
            <div className="flex w-full items-center gap-2">
              <span className="text-sm font-medium text-foreground">Settings</span>
              {showRestoreDefaults ? (
                <div className="ms-auto flex items-center gap-2">
                  {isElectron ? <RebuildDesktopButton /> : null}
                  <RestoreDefaultsButton onRestored={handleRestored} />
                </div>
              ) : null}
            </div>
          </header>
        )}

        {isElectron && (
          <div
            className={cn(
              "drag-region flex h-[52px] shrink-0 items-center px-5 transition-[padding-left] duration-200 ease-linear motion-reduce:transition-none wco:h-[env(titlebar-area-height)] wco:pr-[calc(100vw-env(titlebar-area-width)-env(titlebar-area-x)+1em)]",
              COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            )}
          >
            <span className="text-xs font-medium tracking-wide text-muted-foreground/70">
              Settings
            </span>
            {showRestoreDefaults ? (
              <div className="ms-auto flex items-center gap-2">
                <RebuildDesktopButton />
                <RestoreDefaultsButton onRestored={handleRestored} />
              </div>
            ) : null}
          </div>
        )}

        <div key={restoreSignal} className="min-h-0 flex flex-1 flex-col">
          <Outlet />
        </div>
      </div>
    </SidebarInset>
  );
}

function SettingsRouteLayout() {
  return <SettingsContentLayout />;
}

export const Route = createFileRoute("/settings")({
  beforeLoad: async ({ context, location }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }

    if (location.pathname === "/settings") {
      throw redirect({ to: "/settings/general", replace: true });
    }
  },
  component: SettingsRouteLayout,
});
