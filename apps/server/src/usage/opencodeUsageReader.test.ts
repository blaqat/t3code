// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { readOpenCodeUsageRecords } from "./opencodeUsageReader.ts";

function writeOpenCodeDb(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-opencode-usage-"));
  const dbPath = NodePath.join(dir, "opencode.db");
  const db = new NodeSqlite.DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        time_created INTEGER,
        data TEXT
      )
    `);
    db.prepare(`INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)`).run(
      "msg_1",
      "ses_1",
      1_700_000_000_000,
      JSON.stringify({
        role: "assistant",
        cost: 0.01,
        tokens: { input: 10, output: 4, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: "big-pickle",
      }),
    );
  } finally {
    db.close();
  }
  return dbPath;
}

describe("readOpenCodeUsageRecords", () => {
  it("returns a plain result, not a thenable", () => {
    const result = readOpenCodeUsageRecords(writeOpenCodeDb(), {
      startMs: 0,
      endMs: 2_000_000_000_000,
    });
    expect(result.records).toHaveLength(1);
    expect(typeof (result as { then?: unknown }).then).not.toBe("function");
  });

  it.effect("can be lifted with Effect.sync", () =>
    Effect.gen(function* () {
      const result = yield* Effect.sync(() =>
        readOpenCodeUsageRecords(writeOpenCodeDb(), {
          startMs: 0,
          endMs: 2_000_000_000_000,
        }),
      );
      expect(result.records).toHaveLength(1);
      expect(result.records[0]?.model).toBe("big-pickle");
    }),
  );
});
