import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/unstable/reactivity";
import { useEffect, useRef } from "react";

import { appRebuildEnvironment } from "../state/appRebuild";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";

type AppRebuildBridge = NonNullable<NonNullable<Window["desktopBridge"]>["appRebuild"]>;
const EMPTY_VALUE = Atom.make(null);

function getBridge(): AppRebuildBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.appRebuild;
}

/** Keeps the paired desktop shell listening even when no rebuild card is mounted. */
export function useDesktopAppRebuildRelay(): void {
  const environmentId = usePrimaryEnvironmentId();
  const bridge = getBridge();
  const requestResult = useAtomValue(
    bridge === undefined || environmentId === null
      ? EMPTY_VALUE
      : appRebuildEnvironment.requests({
          environmentId,
          input: { role: "desktop" },
        }),
  );
  const reportState = useAtomCommand(appRebuildEnvironment.reportState, {
    label: "report Mac rebuild state",
    reportFailure: false,
  });
  const activeRequestId = useRef<string | null>(null);
  const lastRequestId = useRef<string | null>(null);

  useEffect(() => {
    if (bridge === undefined || environmentId === null) return;
    const unsubscribe = bridge.onState((state) => {
      void reportState({
        environmentId,
        input: { role: "desktop", requestId: activeRequestId.current, state },
      });
    });
    void bridge.getState().then((state) => {
      void reportState({
        environmentId,
        input: { role: "desktop", requestId: activeRequestId.current, state },
      });
    });
    return unsubscribe;
  }, [bridge, environmentId, reportState]);

  useEffect(() => {
    if (
      bridge === undefined ||
      environmentId === null ||
      requestResult === null ||
      !AsyncResult.isSuccess(requestResult) ||
      requestResult.value.requestId === lastRequestId.current
    ) {
      return;
    }
    const request = requestResult.value;
    lastRequestId.current = request.requestId;
    activeRequestId.current = request.requestId;
    void (async () => {
      const result =
        request.action === "build"
          ? await bridge.build({ repoRoot: request.repoRoot ?? "" })
          : request.action === "install"
            ? await bridge.install()
            : await bridge.relaunch();
      await reportState({
        environmentId,
        input: { role: "desktop", requestId: request.requestId, state: result.state },
      });
    })();
  }, [bridge, environmentId, reportState, requestResult]);
}
