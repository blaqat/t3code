// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const writeTempSqlite = (name: string, sql: string): string => {
  const databasePath = NodePath.join(
    NodeOs.tmpdir(),
    `t3-fork-update-${name}-${process.pid}-${Date.now()}.sqlite`,
  );
  const db = new NodeSqlite.DatabaseSync(databasePath);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
  return databasePath;
};

import { assert, describe, it } from "@effect/vitest";

import {
  REQUIRED_CLI_RUNTIME_EXTERNAL_PREFIXES,
  checkCliRuntimeExternals,
  checkLiveMigrationSlots,
  cliRuntimeExternalLockTestsPresent,
  findMigrationSlotCollisions,
  findMissingCliRuntimeExternalPrefixes,
  liveInstallDatabasePath,
  parseCliRuntimeExternalPrefixes,
  parseMigrationRegistry,
  readAppliedMigrationRows,
} from "./ForkUpdateValidation.ts";
import { CLI_RUNTIME_EXTERNAL_PREFIXES } from "../../../../scripts/lib/cli-external-packages.ts";

const registry = `
export const migrationEntries = [
  [47, "ProjectionProjectIcon", Migration0047],
  [50, "OrchestrationV2", Migration0050],
  [61, "ProjectionThreadBranchPullRequest", Migration0061],
] as const;
`;

const prefixes = `
export const CLI_RUNTIME_EXTERNAL_PREFIXES = [
  "@cursor/",
  "@bufbuild/",
  "@connectrpc/",
  "@statsig/",
  "undici",
  "zod",
  "node-pty",
] as const;

export const CLI_BUILD_ONLY_EXTERNAL_PREFIXES = [
  "@effect/platform-bun",
] as const;
`;

const lockTest = `
  it("leaves the pre-split Cursor SDK and its runtime closure external", () => {
    for (const id of [
      "@cursor/sdk",
      "@cursor/sdk-darwin-arm64",
      "@bufbuild/protobuf",
      "@connectrpc/connect-node",
      "@statsig/js-client",
      "zod",
    ]) {
      assert.strictEqual(shouldBundleCliDependency(id), false, id);
    }
  });
`;

describe("parseMigrationRegistry", () => {
  it("reads id and name pairs from migrationEntries", () => {
    assert.deepEqual(parseMigrationRegistry(registry), [
      { id: 47, name: "ProjectionProjectIcon" },
      { id: 50, name: "OrchestrationV2" },
      { id: 61, name: "ProjectionThreadBranchPullRequest" },
    ]);
  });

  it("returns null when the registry is missing", () => {
    assert.strictEqual(parseMigrationRegistry("export const other = 1;"), null);
  });
});

describe("findMigrationSlotCollisions", () => {
  it("ignores live ids the checkout no longer defines", () => {
    assert.deepEqual(
      findMigrationSlotCollisions(
        [
          { id: 50, name: "OrchestrationV2" },
          { id: 61, name: "ProjectionThreadBranchPullRequest" },
        ],
        [
          { id: 48, name: "SomebodyElsesMigration" },
          { id: 50, name: "OrchestrationV2" },
        ],
      ),
      [],
    );
  });

  it("flags a checkout entry whose id is already live under another name", () => {
    assert.deepEqual(
      findMigrationSlotCollisions(
        [{ id: 48, name: "ProjectionThreadBranchPullRequest" }],
        [{ id: 48, name: "SomebodyElsesMigration" }],
      ),
      [
        {
          slot: 48,
          codeName: "ProjectionThreadBranchPullRequest",
          appliedName: "SomebodyElsesMigration",
        },
      ],
    );
  });
});

describe("CLI runtime externals", () => {
  it("reads only CLI_RUNTIME_EXTERNAL_PREFIXES", () => {
    assert.deepEqual(parseCliRuntimeExternalPrefixes(prefixes), [
      "@cursor/",
      "@bufbuild/",
      "@connectrpc/",
      "@statsig/",
      "undici",
      "zod",
      "node-pty",
    ]);
  });

  it("this checkout still declares the required prefixes", () => {
    assert.deepEqual(findMissingCliRuntimeExternalPrefixes([...CLI_RUNTIME_EXTERNAL_PREFIXES]), []);
  });

  it("requires the Cursor SDK closure prefixes", () => {
    assert.deepEqual(REQUIRED_CLI_RUNTIME_EXTERNAL_PREFIXES, [
      "@cursor/",
      "@bufbuild/",
      "@connectrpc/",
      "@statsig/",
      "undici",
      "zod",
    ]);
    assert.deepEqual(findMissingCliRuntimeExternalPrefixes(["@cursor/", "zod"]), [
      "@bufbuild/",
      "@connectrpc/",
      "@statsig/",
      "undici",
    ]);
  });

  it("requires the lock test and the packages it names", () => {
    assert.isTrue(cliRuntimeExternalLockTestsPresent(lockTest));
    assert.isFalse(
      cliRuntimeExternalLockTestsPresent("it('bundles ordinary runtime dependencies')"),
    );
  });

  it("fails when a required prefix or the lock test is gone", () => {
    const missingPrefix = checkCliRuntimeExternals({
      source: `export const CLI_RUNTIME_EXTERNAL_PREFIXES = ["node-pty"] as const;`,
      testSource: lockTest,
    });
    assert.strictEqual(missingPrefix.status, "failed");
    assert.include(missingPrefix.detail ?? "", "@cursor/");

    const missingTest = checkCliRuntimeExternals({ source: prefixes, testSource: null });
    assert.strictEqual(missingTest.status, "failed");
    assert.include(missingTest.detail ?? "", "tests that lock");
  });

  it("passes when the prefixes and lock test are intact", () => {
    const result = checkCliRuntimeExternals({ source: prefixes, testSource: lockTest });
    assert.strictEqual(result.status, "passed");
  });
});

describe("checkLiveMigrationSlots", () => {
  it("passes when the live install database is absent", () => {
    const result = checkLiveMigrationSlots({
      registrySource: registry,
      databasePath: NodePath.join(NodeOs.tmpdir(), "t3-missing-state.sqlite"),
    });
    assert.strictEqual(result.status, "passed");
    assert.include(result.detail ?? "", "not present");
  });

  it("fails when the scratch registry reuses a live slot", () => {
    const databasePath = writeTempSqlite(
      "slot",
      `
        CREATE TABLE effect_sql_migrations (
          migration_id INTEGER PRIMARY KEY NOT NULL,
          name TEXT,
          created_at TEXT
        );
        INSERT INTO effect_sql_migrations (migration_id, name, created_at)
        VALUES (48, 'SomebodyElsesMigration', 'now');
      `,
    );
    try {
      const colliding = `
export const migrationEntries = [
  [48, "ProjectionThreadBranchPullRequest", Migration0048],
] as const;
`;
      const result = checkLiveMigrationSlots({
        registrySource: colliding,
        databasePath,
      });
      assert.strictEqual(result.status, "failed");
      assert.include(result.detail ?? "", "48");
      assert.include(result.detail ?? "", "SomebodyElsesMigration");
    } finally {
      NodeFs.rmSync(databasePath, { force: true });
    }
  });

  it("reads applied rows from a real sqlite file", () => {
    const databasePath = writeTempSqlite(
      "applied",
      `
        CREATE TABLE effect_sql_migrations (
          migration_id INTEGER PRIMARY KEY NOT NULL,
          name TEXT
        );
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (50, 'OrchestrationV2');
      `,
    );
    try {
      const applied = readAppliedMigrationRows(databasePath);
      assert.isTrue(applied.present);
      assert.deepEqual(applied.rows, [{ id: 50, name: "OrchestrationV2" }]);
    } finally {
      NodeFs.rmSync(databasePath, { force: true });
    }
  });
});

describe("liveInstallDatabasePath", () => {
  it("points at the packaged userdata database", () => {
    assert.strictEqual(
      liveInstallDatabasePath("/Users/theo"),
      NodePath.join("/Users/theo", ".t3", "userdata", "state.sqlite"),
    );
  });
});
