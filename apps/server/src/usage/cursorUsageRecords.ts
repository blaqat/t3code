/**
 * Maps Cursor dashboard usage events into {@link UsageRecord}s.
 *
 * Cost uses `tokenUsage.totalCents` (vendor list / API-rate estimate) so Cursor
 * sits on the same "raw token cost" axis as Claude and Codex. Plan-metered
 * `chargedCents` is intentionally not used here.
 *
 * @module cursorUsageRecords
 */
import type { UsageTokenTotals } from "@t3tools/contracts";

import { totalTokens, type UsageRecord } from "./usageTranscripts.ts";

export interface CursorUsageEvent {
  readonly timestamp?: unknown;
  readonly model?: unknown;
  readonly conversationId?: unknown;
  readonly tokenUsage?: unknown;
  readonly isTokenBasedCall?: unknown;
}

function int(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== "string" || value.length === 0) return null;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) return Math.trunc(asNumber);
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function readTokenUsage(raw: unknown): {
  readonly totals: UsageTokenTotals;
  readonly reportedCostUsd: number | null;
} | null {
  if (typeof raw !== "object" || raw === null) return null;
  const usage = raw as Record<string, unknown>;

  const cachedInputTokens = int(usage["cacheReadTokens"]);
  const cacheCreationTokens = int(usage["cacheWriteTokens"]);
  const inputTokens = int(usage["inputTokens"]);
  const outputTokens = int(usage["outputTokens"]);

  const totals: UsageTokenTotals = {
    // Dashboard `inputTokens` is the non-cache portion (same as Claude's shape).
    uncachedInputTokens: inputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens: 0,
  };

  const totalCents = usage["totalCents"];
  const reportedCostUsd =
    typeof totalCents === "number" && Number.isFinite(totalCents) ? totalCents / 100 : null;

  return { totals, reportedCostUsd };
}

/**
 * Converts one dashboard event into a usage record, or `null` when it carries
 * nothing the Usage page can chart.
 */
export function cursorUsageEventToRecord(event: CursorUsageEvent): UsageRecord | null {
  const timestampMs = parseTimestampMs(event.timestamp);
  if (timestampMs === null) return null;

  const model =
    typeof event.model === "string" && event.model.trim().length > 0
      ? event.model.trim()
      : "unknown";

  const usage = readTokenUsage(event.tokenUsage);
  if (usage === null) {
    // Non-token events (legacy request-metered) still appear in the log; skip.
    return null;
  }

  if (totalTokens(usage.totals) === 0 && usage.reportedCostUsd === null) return null;

  const conversationId =
    typeof event.conversationId === "string" && event.conversationId.length > 0
      ? event.conversationId
      : "";

  // Timestamp + conversation + model is stable enough for cross-page dedupe if
  // Cursor overlaps page boundaries; events lack a dedicated id.
  const dedupeKey = `${timestampMs}:${conversationId}:${model}:${usage.totals.uncachedInputTokens}:${usage.totals.outputTokens}:${usage.totals.cachedInputTokens}`;

  return {
    provider: "cursor",
    timestampMs,
    model,
    sessionId: conversationId,
    totals: usage.totals,
    reportedCostUsd: usage.reportedCostUsd,
    dedupeKey,
  };
}

export function cursorUsageEventsToRecords(
  events: readonly CursorUsageEvent[],
): readonly UsageRecord[] {
  const records: UsageRecord[] = [];
  for (const event of events) {
    const record = cursorUsageEventToRecord(event);
    if (record !== null) records.push(record);
  }
  return records;
}
