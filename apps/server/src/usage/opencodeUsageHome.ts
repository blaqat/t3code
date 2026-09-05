// @effect-diagnostics nodeBuiltinImport:off
/**
 * Resolves the OpenCode data directory and SQLite usage database path.
 *
 * Default layout follows XDG: `$XDG_DATA_HOME/opencode/opencode.db`
 * (fallback `~/.local/share/opencode/opencode.db`). Override with
 * `OPENCODE_DATA_DIR` when OpenCode was installed to a custom data root.
 *
 * Node builtins match `usageTranscriptReader`: path probes stay sync and free
 * of Effect context so `UsageService` can call them from plain helpers.
 *
 * @module opencodeUsageHome
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export function resolveOpenCodeDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env["OPENCODE_DATA_DIR"];
  if (typeof override === "string" && override.trim().length > 0) {
    return NodePath.resolve(override.trim());
  }
  const xdg = env["XDG_DATA_HOME"];
  if (typeof xdg === "string" && xdg.trim().length > 0) {
    return NodePath.join(xdg.trim(), "opencode");
  }
  const home =
    (typeof env["HOME"] === "string" && env["HOME"].trim().length > 0
      ? env["HOME"].trim()
      : null) ??
    (typeof env["USERPROFILE"] === "string" && env["USERPROFILE"].trim().length > 0
      ? env["USERPROFILE"].trim()
      : null) ??
    NodeOS.homedir();
  return NodePath.join(home, ".local", "share", "opencode");
}

export function resolveOpenCodeDatabasePath(env: NodeJS.ProcessEnv = process.env): string {
  return NodePath.join(resolveOpenCodeDataDir(env), "opencode.db");
}

export function openCodeDatabaseExists(dbPath: string): boolean {
  try {
    return NodeFS.statSync(dbPath).isFile();
  } catch {
    return false;
  }
}
