/**
 * Fetches Cursor dashboard usage events for a reporting window.
 *
 * @module cursorUsageApi
 */
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http";

import type { CursorUsageEvent } from "./cursorUsageRecords.ts";

const CURSOR_USAGE_EVENTS_URL = "https://cursor.com/api/dashboard/get-filtered-usage-events";
const CURSOR_AUTH_ME_URL = "https://cursor.com/api/auth/me";

const PAGE_SIZE = 1_000;
/** Safety cap: 50k events is well past a 90-day personal window. */
const MAX_PAGES = 50;

export interface CursorAccountIdentity {
  readonly id: string | null;
  readonly email: string | null;
  readonly subject: string | null;
}

export interface CursorUsageFetchResult {
  readonly identity: CursorAccountIdentity;
  readonly events: readonly CursorUsageEvent[];
  /** True when pagination stopped early (cap or truncated response). */
  readonly truncated: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function cookieHeader(cookieValue: string): string {
  return `WorkosCursorSessionToken=${cookieValue}`;
}

export const fetchCursorAccountIdentity = Effect.fn("cursorUsage.fetchAccountIdentity")(function* (
  cookieValue: string,
) {
  const httpClient = yield* HttpClient.HttpClient;
  const response = yield* HttpClientRequest.get(CURSOR_AUTH_ME_URL).pipe(
    HttpClientRequest.setHeader("Cookie", cookieHeader(cookieValue)),
    HttpClientRequest.setHeader("Accept", "application/json"),
    httpClient.execute,
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((res) => res.json),
  );

  const body = asRecord(response);
  if (body === null) {
    return {
      id: null,
      email: null,
      subject: null,
    } satisfies CursorAccountIdentity;
  }

  const idValue = body["id"];
  const emailValue = body["email"];
  const subValue = body["sub"];

  return {
    id:
      typeof idValue === "number"
        ? String(Math.trunc(idValue))
        : typeof idValue === "string"
          ? idValue
          : null,
    email: typeof emailValue === "string" && emailValue.length > 0 ? emailValue : null,
    subject: typeof subValue === "string" && subValue.length > 0 ? subValue : null,
  } satisfies CursorAccountIdentity;
});

export const fetchCursorUsageEvents = Effect.fn("cursorUsage.fetchUsageEvents")(function* (
  cookieValue: string,
  input: {
    readonly startMs: number;
    readonly endMs: number;
    readonly userId?: string | null;
  },
) {
  const httpClient = yield* HttpClient.HttpClient;
  const events: CursorUsageEvent[] = [];
  let truncated = false;
  let totalCount: number | null = null;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload: Record<string, unknown> = {
      page,
      pageSize: PAGE_SIZE,
      startDate: String(input.startMs),
      endDate: String(input.endMs),
    };
    if (input.userId !== null && input.userId !== undefined && input.userId.length > 0) {
      const asNumber = Number(input.userId);
      if (Number.isFinite(asNumber)) payload["userId"] = asNumber;
    }

    const response = yield* HttpClientRequest.post(CURSOR_USAGE_EVENTS_URL).pipe(
      HttpClientRequest.setHeader("Cookie", cookieHeader(cookieValue)),
      HttpClientRequest.setHeader("Origin", "https://cursor.com"),
      HttpClientRequest.setHeader("Content-Type", "application/json"),
      HttpClientRequest.setHeader("Accept", "application/json"),
      HttpClientRequest.bodyJsonUnsafe(payload),
      httpClient.execute,
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((res) => res.json),
    );

    const body = asRecord(response);
    if (body === null) break;

    const pageEvents = body["usageEventsDisplay"];
    if (!Array.isArray(pageEvents)) break;

    for (const event of pageEvents) {
      if (typeof event === "object" && event !== null) {
        events.push(event as CursorUsageEvent);
      }
    }

    const reportedTotal = body["totalUsageEventsCount"];
    if (typeof reportedTotal === "number" && Number.isFinite(reportedTotal)) {
      totalCount = Math.trunc(reportedTotal);
    }

    if (pageEvents.length < PAGE_SIZE) break;
    if (totalCount !== null && events.length >= totalCount) break;

    if (page === MAX_PAGES && (totalCount === null || events.length < totalCount)) {
      truncated = true;
    }
  }

  if (totalCount !== null && events.length < totalCount) truncated = true;

  return { events, truncated } as const;
});

export const fetchCursorUsage = Effect.fn("cursorUsage.fetch")(function* (
  cookieValue: string,
  input: { readonly startMs: number; readonly endMs: number },
) {
  const identity = yield* fetchCursorAccountIdentity(cookieValue);
  const { events, truncated } = yield* fetchCursorUsageEvents(cookieValue, {
    startMs: input.startMs,
    endMs: input.endMs,
    userId: identity.id,
  });

  return {
    identity,
    events,
    truncated,
  } satisfies CursorUsageFetchResult;
});
