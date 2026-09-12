export interface ForkUpdateProjectCandidate {
  readonly id: string;
  readonly environmentId: string;
  readonly workspaceRoot: string;
}

function normalizePathForCompare(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * Settings is not bound to the open thread. Prefer a project whose workspace
 * is the server cwd. Packaged desktop cwd is the user's home, so that match
 * usually fails — do not fall through to the oldest project (that is how a
 * daisyjs checkout got inventoried). The RPC still needs some projectId; the
 * server then selects the checkout that actually has fork-features.json.
 */
export function resolveForkUpdateProject<T extends ForkUpdateProjectCandidate>(options: {
  readonly projects: ReadonlyArray<T>;
  readonly environmentId: string | null;
  readonly serverCwd: string | null | undefined;
}): { readonly matched: T | null; readonly hint: T | null } {
  const { projects, environmentId, serverCwd } = options;
  if (projects.length === 0) return { matched: null, hint: null };

  const searchPool =
    environmentId === null
      ? projects
      : projects.filter((project) => project.environmentId === environmentId);
  if (searchPool.length === 0) return { matched: null, hint: null };

  const preferredRoot =
    typeof serverCwd === "string" && serverCwd.trim().length > 0
      ? normalizePathForCompare(serverCwd)
      : null;
  const matched =
    preferredRoot === null
      ? null
      : (searchPool.find(
          (project) => normalizePathForCompare(project.workspaceRoot) === preferredRoot,
        ) ?? null);

  return { matched, hint: matched ?? searchPool[0] ?? null };
}
