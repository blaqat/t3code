// @effect-diagnostics nodeBuiltinImport:off
/**
 * Post-replay checks for the two packaged-app failures this fork keeps hitting.
 *
 * The migrator only runs ids above the highest recorded id; a replay that
 * reuses a live slot is skipped and the desktop app crash-loops. The Cursor
 * SDK is a pre-split webpack bundle: inlining it leaves numbered chunks
 * behind and the packaged `bin.mjs` looks for `apps/server/dist/642.js`
 * instead of `@cursor/sdk`.
 *
 * These helpers read the scratch worktree as text so they inspect the
 * replayed checkout, not the running server's already-loaded modules.
 */
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

export const MIGRATIONS_REGISTRY_RELATIVE_PATH = "apps/server/src/persistence/Migrations.ts";
export const CLI_EXTERNAL_PACKAGES_RELATIVE_PATH = "scripts/lib/cli-external-packages.ts";
export const CLI_EXTERNAL_PACKAGES_TEST_RELATIVE_PATH = "scripts/lib/cli-external-packages.test.ts";

export const REQUIRED_CLI_RUNTIME_EXTERNAL_PREFIXES = [
  "@cursor/",
  "@bufbuild/",
  "@connectrpc/",
  "@statsig/",
  "undici",
  "zod",
] as const;

const CLI_RUNTIME_EXTERNAL_LOCK_TEST =
  "leaves the pre-split Cursor SDK and its runtime closure external";

const CLI_RUNTIME_EXTERNAL_LOCK_TEST_PACKAGES = [
  "@cursor/sdk",
  "@bufbuild/protobuf",
  "@connectrpc/connect-node",
  "@statsig/js-client",
  "zod",
] as const;

export interface MigrationRegistryEntry {
  readonly id: number;
  readonly name: string;
}

export interface AppliedMigrationRow {
  readonly id: number;
  readonly name: string;
}

export interface MigrationSlotCollision {
  readonly slot: number;
  readonly codeName: string;
  readonly appliedName: string;
}

export type CheckOutcome =
  | { readonly status: "passed"; readonly detail: string | null }
  | { readonly status: "failed"; readonly detail: string };

export function liveInstallDatabasePath(home: string = NodeOs.homedir()): string {
  return NodePath.join(home, ".t3", "userdata", "state.sqlite");
}

/**
 * Reads ids the live install has already run. Missing file is not a
 * collision. An unreadable file is, because skipping the check would ship
 * the crash-loop this exists to catch.
 */
export function readAppliedMigrationRows(databasePath: string): {
  readonly present: boolean;
  readonly rows: ReadonlyArray<AppliedMigrationRow>;
  readonly error: string | null;
} {
  if (!NodeFs.existsSync(databasePath)) {
    return { present: false, rows: [], error: null };
  }
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
    const rows = db
      .prepare("SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id")
      .all() as ReadonlyArray<{ readonly migration_id: number | bigint; readonly name: string }>;
    return {
      present: true,
      rows: rows.map((row) => ({ id: Number(row.migration_id), name: row.name })),
      error: null,
    };
  } catch (cause) {
    return {
      present: true,
      rows: [],
      error: cause instanceof Error ? cause.message : String(cause),
    };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failures on a read-only handle
    }
  }
}

export function parseMigrationRegistry(
  source: string,
): ReadonlyArray<MigrationRegistryEntry> | null {
  const marker = "export const migrationEntries";
  const start = source.indexOf(marker);
  if (start === -1) return null;
  const open = source.indexOf("[", start);
  const close = source.indexOf("] as const", open);
  if (open === -1 || close === -1) return null;
  const body = source.slice(open, close);
  const entries: Array<MigrationRegistryEntry> = [];
  for (const match of body.matchAll(/\[\s*(\d+)\s*,\s*"([^"]+)"/g)) {
    const id = Number(match[1]);
    const name = match[2];
    if (!Number.isInteger(id) || name === undefined) continue;
    entries.push({ id, name });
  }
  return entries.length === 0 ? null : entries;
}

export function findMigrationSlotCollisions(
  checkout: ReadonlyArray<MigrationRegistryEntry>,
  applied: ReadonlyArray<AppliedMigrationRow>,
): ReadonlyArray<MigrationSlotCollision> {
  const appliedById = new Map(applied.map((row) => [row.id, row.name]));
  const collisions: Array<MigrationSlotCollision> = [];
  for (const entry of checkout) {
    const appliedName = appliedById.get(entry.id);
    if (appliedName !== undefined && appliedName !== entry.name) {
      collisions.push({ slot: entry.id, codeName: entry.name, appliedName });
    }
  }
  return collisions;
}

export function parseCliRuntimeExternalPrefixes(source: string): ReadonlyArray<string> | null {
  const marker = "export const CLI_RUNTIME_EXTERNAL_PREFIXES";
  const start = source.indexOf(marker);
  if (start === -1) return null;
  const open = source.indexOf("[", start);
  const close = source.indexOf("] as const", open);
  if (open === -1 || close === -1) return null;
  const prefixes = [...source.slice(open, close).matchAll(/"([^"]+)"/g)].map(
    (match) => match[1] ?? "",
  );
  return prefixes.filter((prefix) => prefix.length > 0);
}

export function findMissingCliRuntimeExternalPrefixes(
  prefixes: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return REQUIRED_CLI_RUNTIME_EXTERNAL_PREFIXES.filter(
    (required) => !prefixes.some((prefix) => prefix === required),
  );
}

export function cliRuntimeExternalLockTestsPresent(testSource: string): boolean {
  if (!testSource.includes(CLI_RUNTIME_EXTERNAL_LOCK_TEST)) return false;
  return CLI_RUNTIME_EXTERNAL_LOCK_TEST_PACKAGES.every((name) => testSource.includes(`"${name}"`));
}

export function checkLiveMigrationSlots(input: {
  readonly registrySource: string | null;
  readonly databasePath: string;
}): CheckOutcome {
  if (input.registrySource === null) {
    return {
      status: "failed",
      detail: `Could not read ${MIGRATIONS_REGISTRY_RELATIVE_PATH} in the scratch worktree.`,
    };
  }
  const checkout = parseMigrationRegistry(input.registrySource);
  if (checkout === null) {
    return {
      status: "failed",
      detail: `Could not parse migrationEntries from ${MIGRATIONS_REGISTRY_RELATIVE_PATH}.`,
    };
  }
  const applied = readAppliedMigrationRows(input.databasePath);
  if (!applied.present) {
    return { status: "passed", detail: "Live install database is not present." };
  }
  if (applied.error !== null) {
    return {
      status: "failed",
      detail: `Could not read live migration ids from ${input.databasePath}: ${applied.error}`,
    };
  }
  const collisions = findMigrationSlotCollisions(checkout, applied.rows);
  if (collisions.length === 0) {
    return { status: "passed", detail: null };
  }
  const summary = collisions
    .map(
      (collision) =>
        `${collision.slot} is live as '${collision.appliedName}' but this checkout registers '${collision.codeName}'`,
    )
    .join("; ");
  return {
    status: "failed",
    detail: `Migration slot collision: ${summary}. Renumber the new migration to max(migration_id)+1. Never reuse a recorded id.`,
  };
}

export function checkCliRuntimeExternals(input: {
  readonly source: string | null;
  readonly testSource: string | null;
}): CheckOutcome {
  if (input.source === null) {
    return {
      status: "failed",
      detail: `Could not read ${CLI_EXTERNAL_PACKAGES_RELATIVE_PATH} in the scratch worktree.`,
    };
  }
  const prefixes = parseCliRuntimeExternalPrefixes(input.source);
  if (prefixes === null) {
    return {
      status: "failed",
      detail: `Could not parse CLI_RUNTIME_EXTERNAL_PREFIXES from ${CLI_EXTERNAL_PACKAGES_RELATIVE_PATH}.`,
    };
  }
  const missing = findMissingCliRuntimeExternalPrefixes(prefixes);
  if (missing.length > 0) {
    return {
      status: "failed",
      detail: `CLI_RUNTIME_EXTERNAL_PREFIXES is missing ${missing.join(", ")}. Inlining the Cursor SDK leaves numbered chunks behind; a bad bin.mjs looks for apps/server/dist/642.js instead of import … from "@cursor/sdk". Restore the prefixes and commit the file.`,
    };
  }
  if (input.testSource === null || !cliRuntimeExternalLockTestsPresent(input.testSource)) {
    return {
      status: "failed",
      detail: `The tests that lock the Cursor SDK external list are gone from ${CLI_EXTERNAL_PACKAGES_TEST_RELATIVE_PATH}. Restore them and commit the file.`,
    };
  }
  return { status: "passed", detail: null };
}
