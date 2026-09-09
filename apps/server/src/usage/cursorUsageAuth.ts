// @effect-diagnostics nodeBuiltinImport:off
/**
 * Resolves a Cursor dashboard session cookie for usage reads.
 *
 * Cursor does not keep per-request token totals in local ACP stores, so usage
 * comes from cursor.com. Auth reuses a signed-in Cursor session cookie, not a
 * CLI API key. `cursor-agent` writes `cursor-access-token` to the keychain as
 * an `api_key_token`; that credential is 401 on the dashboard usage API.
 *
 * 1. `CURSOR_SESSION_TOKEN` / `CURSOR_COOKIE` env override
 * 2. Cursor IDE `state.vscdb` `cursorAuth/accessToken`
 * 3. macOS keychain `cursor-access-token` only when it is a session JWT
 *
 * The dashboard cookie is `WorkosCursorSessionToken=<sub>%3A%3A<jwt>`, not the
 * bare JWT.
 *
 * Node builtins are deliberate here (same as `usageTranscriptReader`): keychain
 * lookup and a one-shot readonly SQLite probe should not pull Effect services.
 * Platform is injected by the caller (`HostProcessPlatform`) so this helper
 * stays free of global process.platform reads.
 *
 * @module cursorUsageAuth
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

export interface CursorSessionAuth {
  /** Value suitable for `Cookie: WorkosCursorSessionToken=…`. */
  readonly cookieValue: string;
  /** JWT `sub` claim when known; used as the usage source fingerprint. */
  readonly subject: string | null;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2 || typeof parts[1] !== "string") return null;
  try {
    const padded = parts[1] + "=".repeat((4 - (parts[1].length % 4)) % 4);
    const json = Buffer.from(padded, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function decodeJwtSubject(token: string): string | null {
  const payload = decodeJwtPayload(token);
  const sub = payload?.["sub"];
  return typeof sub === "string" && sub.length > 0 ? sub : null;
}

function jwtFromCookieValue(cookieValue: string): string {
  const encoded = cookieValue.indexOf("%3A%3A");
  if (encoded >= 0) return cookieValue.slice(encoded + 6);
  const raw = cookieValue.indexOf("::");
  if (raw >= 0) return cookieValue.slice(raw + 2);
  return cookieValue;
}

/**
 * Dashboard usage needs a session JWT. Agent CLI keychain tokens are
 * `api_key_token` and the usage events endpoint rejects them.
 */
export function isCursorDashboardSessionAuth(auth: CursorSessionAuth): boolean {
  const payload = decodeJwtPayload(jwtFromCookieValue(auth.cookieValue));
  if (payload === null) return false;
  if (payload["type"] === "api_key_token") return false;
  const exp = payload["exp"];
  // @effect-diagnostics-next-line globalDate:off
  if (typeof exp === "number" && Number.isFinite(exp) && exp * 1000 <= Date.now()) {
    return false;
  }
  return true;
}

export function cursorDashboardSessionAuthFromRaw(raw: string): CursorSessionAuth | null {
  const auth = buildCursorSessionCookie(raw);
  if (auth === null || !isCursorDashboardSessionAuth(auth)) return null;
  return auth;
}

/**
 * Normalizes env / pasted tokens into the dashboard cookie value.
 *
 * Accepts `WorkosCursorSessionToken=…`, `sub::jwt`, `sub%3A%3Ajwt`, or a bare
 * JWT (subject taken from the payload).
 */
export function buildCursorSessionCookie(raw: string): CursorSessionAuth | null {
  let value = raw.trim();
  if (value.length === 0) return null;

  const cookiePrefix = /^WorkosCursorSessionToken=/i;
  if (cookiePrefix.test(value)) {
    value = value.replace(cookiePrefix, "").trim();
  }
  if (value.length === 0) return null;

  if (value.includes("%3A%3A")) {
    const subject = value.split("%3A%3A", 1)[0] ?? null;
    return {
      cookieValue: value,
      subject: subject && subject.length > 0 ? subject : null,
    };
  }

  if (value.includes("::")) {
    const [subject, ...rest] = value.split("::");
    const jwt = rest.join("::");
    if (!subject || subject.length === 0 || jwt.length === 0) return null;
    return {
      cookieValue: `${subject}%3A%3A${jwt}`,
      subject,
    };
  }

  const subject = decodeJwtSubject(value);
  if (subject === null) return null;
  return {
    cookieValue: `${subject}%3A%3A${value}`,
    subject,
  };
}

async function readMacosKeychainAccessToken(platform: NodeJS.Platform): Promise<string | null> {
  if (platform !== "darwin") return null;
  try {
    const { stdout } = await execFile(
      "security",
      ["find-generic-password", "-s", "cursor-access-token", "-w"],
      { timeout: 5_000, maxBuffer: 64 * 1024 },
    );
    const token = stdout.trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

function cursorStateDbPaths(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
): readonly string[] {
  if (platform === "darwin") {
    return [
      NodePath.join(home, "Library/Application Support/Cursor/User/globalStorage/state.vscdb"),
    ];
  }
  if (platform === "win32") {
    const appData = env["APPDATA"];
    return appData ? [NodePath.join(appData, "Cursor/User/globalStorage/state.vscdb")] : [];
  }
  const xdg = env["XDG_CONFIG_HOME"] ?? NodePath.join(home, ".config");
  return [NodePath.join(xdg, "Cursor/User/globalStorage/state.vscdb")];
}

function readAccessTokenFromStateDb(dbPath: string): string | null {
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    const row = db
      .prepare("SELECT value FROM ItemTable WHERE key = ?")
      .get("cursorAuth/accessToken") as { value?: unknown } | undefined;
    return typeof row?.value === "string" && row.value.length > 0 ? row.value : null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failures on a read-only handle
    }
  }
}

async function readIdeAccessToken(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const home =
    (typeof env["HOME"] === "string" && env["HOME"].trim().length > 0
      ? env["HOME"].trim()
      : null) ??
    (typeof env["USERPROFILE"] === "string" && env["USERPROFILE"].trim().length > 0
      ? env["USERPROFILE"].trim()
      : null) ??
    NodeOS.homedir();
  for (const dbPath of cursorStateDbPaths(platform, env, home)) {
    const token = readAccessTokenFromStateDb(dbPath);
    if (token !== null) return token;
  }
  return null;
}

/**
 * Resolves usable Cursor dashboard sessions for this machine.
 *
 * `platform` is required so callers pass `HostProcessPlatform` instead of this
 * helper reading `process.platform` directly. API-key and expired JWTs are
 * skipped so a `cursor-agent` keychain entry cannot hide the IDE session.
 */
export async function resolveCursorSessionAuths(input: {
  readonly platform: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<readonly CursorSessionAuth[]> {
  const env = input.env ?? process.env;
  const seen = new Set<string>();
  const candidates: CursorSessionAuth[] = [];

  const add = (raw: string | null | undefined) => {
    if (typeof raw !== "string" || raw.trim().length === 0) return;
    const auth = cursorDashboardSessionAuthFromRaw(raw);
    if (auth === null || seen.has(auth.cookieValue)) return;
    seen.add(auth.cookieValue);
    candidates.push(auth);
  };

  add(env["CURSOR_SESSION_TOKEN"] ?? env["CURSOR_COOKIE"]);
  add(await readIdeAccessToken(input.platform, env));
  add(await readMacosKeychainAccessToken(input.platform));
  return candidates;
}

export async function resolveCursorSessionAuth(input: {
  readonly platform: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
}): Promise<CursorSessionAuth | null> {
  const auths = await resolveCursorSessionAuths(input);
  return auths[0] ?? null;
}
