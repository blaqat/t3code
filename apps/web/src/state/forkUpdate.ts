import { ForkUpdateError, WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";

import { connectionAtomRuntime } from "../connection/runtime";

const isForkUpdateError = Schema.is(ForkUpdateError);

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

export function describeForkUpdateCommandFailure(result: {
  readonly cause: Parameters<typeof squashAtomCommandFailure>[0]["cause"];
}): string {
  const squashed = squashAtomCommandFailure(result);
  if (isForkUpdateError(squashed)) {
    return `${squashed.failure.message} ${squashed.failure.remediation}`;
  }
  if (squashed instanceof Error) return squashed.message;
  return "The fork update request failed.";
}
