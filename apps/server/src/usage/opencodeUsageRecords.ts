/**
 * Maps OpenCode assistant message JSON into {@link UsageRecord}s.
 *
 * OpenCode stores usage on assistant rows in `message.data`:
 * `{ role, cost, tokens: { input, output, reasoning, cache: { read, write } },
 *   modelID, providerID, time: { created, completed } }`.
 *
 * @module opencodeUsageRecords
 */
import type { UsageTokenTotals } from "@t3tools/contracts";

import { totalTokens, type UsageRecord } from "./usageTranscripts.ts";

export interface OpenCodeMessageRow {
  readonly id: string;
  readonly sessionId: string;
  readonly timeCreated: number;
  readonly data: string;
}

function int(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function resolveModel(data: Record<string, unknown>): string {
  const modelId = data["modelID"];
  if (typeof modelId === "string" && modelId.trim().length > 0) return modelId.trim();
  const model = data["model"];
  if (typeof model === "string" && model.trim().length > 0) return model.trim();
  const nested = asRecord(data["model"]);
  const nestedId = nested?.["modelID"] ?? nested?.["id"];
  if (typeof nestedId === "string" && nestedId.trim().length > 0) return nestedId.trim();
  return "unknown";
}

function resolveTimestampMs(data: Record<string, unknown>, fallbackMs: number): number {
  const time = asRecord(data["time"]);
  const created = time?.["created"] ?? time?.["completed"];
  if (typeof created === "number" && Number.isFinite(created) && created > 0) {
    return Math.trunc(created);
  }
  return fallbackMs > 0 ? Math.trunc(fallbackMs) : 0;
}

function readTotals(tokensRaw: unknown): UsageTokenTotals | null {
  const tokens = asRecord(tokensRaw);
  if (tokens === null) return null;
  const cache = asRecord(tokens["cache"]);
  return {
    uncachedInputTokens: int(tokens["input"]),
    cachedInputTokens: int(cache?.["read"]),
    cacheCreationTokens: int(cache?.["write"]),
    outputTokens: int(tokens["output"]),
    // OpenCode reports reasoning separately; keep it for the mix, but
    // totalTokens() still treats it as a subset of output elsewhere. When
    // reasoning exceeds output (some free models), clamp into output for the
    // chart total by leaving reasoning as reported and letting totalTokens
    // ignore it — same contract as Claude/Codex.
    reasoningTokens: int(tokens["reasoning"]),
  };
}

/**
 * Parses one OpenCode `message` row into a usage record.
 *
 * Only assistant messages with a tokens object contribute. User/system rows and
 * step-finish parts (stored separately) are ignored to avoid double counting.
 */
export function parseOpenCodeMessageRow(row: OpenCodeMessageRow): UsageRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.data);
  } catch {
    return null;
  }
  const data = asRecord(parsed);
  if (data === null) return null;
  if (data["role"] !== "assistant") return null;

  const totals = readTotals(data["tokens"]);
  if (totals === null) return null;

  const cost = data["cost"];
  const reportedCostUsd =
    typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;

  if (totalTokens(totals) === 0 && (reportedCostUsd === null || reportedCostUsd === 0)) {
    return null;
  }

  const timestampMs = resolveTimestampMs(data, row.timeCreated);
  if (timestampMs <= 0) return null;

  const model = resolveModel(data);
  const sessionId = row.sessionId.length > 0 ? row.sessionId : "";

  return {
    provider: "opencode",
    timestampMs,
    model,
    sessionId,
    totals,
    reportedCostUsd,
    // Message ids are unique in OpenCode's store.
    dedupeKey: row.id.length > 0 ? row.id : null,
  };
}

export function parseOpenCodeMessageRows(
  rows: readonly OpenCodeMessageRow[],
): readonly UsageRecord[] {
  const records: UsageRecord[] = [];
  for (const row of rows) {
    const record = parseOpenCodeMessageRow(row);
    if (record !== null) records.push(record);
  }
  return records;
}
