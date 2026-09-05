/**
 * Reads OpenCode usage from the local SQLite database.
 *
 * @module opencodeUsageReader
 */
import * as NodeSqlite from "node:sqlite";

import { parseOpenCodeMessageRows, type OpenCodeMessageRow } from "./opencodeUsageRecords.ts";
import type { UsageRecord } from "./usageTranscripts.ts";

export interface OpenCodeUsageReadResult {
  readonly records: readonly UsageRecord[];
  readonly scannedRows: number;
  readonly skippedRows: number;
  readonly distinctSessions: number;
}

/**
 * Loads assistant usage rows whose `time_created` falls in `[startMs, endMs]`.
 *
 * Opens the DB read-only so a live OpenCode process keeping a write lock does
 * not block (and we never mutate vendor state).
 */
export function readOpenCodeUsageRecords(
  dbPath: string,
  input: { readonly startMs: number; readonly endMs: number },
): OpenCodeUsageReadResult {
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });

    // Prefer the indexed (session_id, time_created) path by filtering on time.
    // Role/tokens are confirmed in JSON after the cheap LIKE prefilter.
    const statement = db.prepare(
      `SELECT id, session_id, time_created, data
       FROM message
       WHERE time_created >= ? AND time_created <= ?
         AND data LIKE '%"role":"assistant"%'
         AND data LIKE '%"tokens"%'`,
    );

    const rows = statement.all(input.startMs, input.endMs) as Array<{
      id?: unknown;
      session_id?: unknown;
      time_created?: unknown;
      data?: unknown;
    }>;

    const parsedRows: OpenCodeMessageRow[] = [];
    for (const row of rows) {
      if (typeof row.id !== "string" || typeof row.data !== "string") continue;
      if (typeof row.session_id !== "string") continue;
      if (typeof row.time_created !== "number" || !Number.isFinite(row.time_created)) continue;
      parsedRows.push({
        id: row.id,
        sessionId: row.session_id,
        timeCreated: Math.trunc(row.time_created),
        data: row.data,
      });
    }

    const records = parseOpenCodeMessageRows(parsedRows);
    const sessions = new Set<string>();
    for (const record of records) {
      if (record.sessionId.length > 0) sessions.add(record.sessionId);
    }

    return {
      records,
      scannedRows: parsedRows.length,
      skippedRows: Math.max(0, parsedRows.length - records.length),
      distinctSessions: sessions.size,
    };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failures on a read-only handle
    }
  }
}
