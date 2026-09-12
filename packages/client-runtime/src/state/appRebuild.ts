import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/unstable/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createAppRebuildEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:app-rebuild:state",
      tag: WS_METHODS.appRebuildSubscribeState,
    }),
    requests: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:app-rebuild:requests",
      tag: WS_METHODS.appRebuildListen,
      idleTtlMs: 0,
    }),
    request: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:app-rebuild:request",
      tag: WS_METHODS.appRebuildRequest,
    }),
    reportState: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:app-rebuild:report-state",
      tag: WS_METHODS.appRebuildReportState,
    }),
  };
}
