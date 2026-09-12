import { createAppRebuildEnvironmentAtoms } from "@t3tools/client-runtime/state/app-rebuild";

import { connectionAtomRuntime } from "../connection/runtime";

export const appRebuildEnvironment = createAppRebuildEnvironmentAtoms(connectionAtomRuntime);
