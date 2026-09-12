import { ForkUpdateError, WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";

import { connectionAtomRuntime } from "../connection/runtime";

export const checkForkUpdateManifest = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork-update:check-manifest",
  tag: WS_METHODS.forkUpdateCheckManifest,
});
export const startForkUpdate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork-update:start",
  tag: WS_METHODS.forkUpdateStart,
});
export const getForkUpdateSession = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork-update:get-session",
  tag: WS_METHODS.forkUpdateGetSession,
});
export const finalizeForkUpdate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork-update:finalize",
  tag: WS_METHODS.forkUpdateFinalize,
});

export function describeForkUpdateFailure(result: { readonly cause: unknown }): string {
  const error = squashAtomCommandFailure(result as Parameters<typeof squashAtomCommandFailure>[0]);
  if (Schema.is(ForkUpdateError)(error))
    return `${error.failure.message} ${error.failure.remediation}`;
  return error instanceof Error ? error.message : "The fork update request failed.";
}
