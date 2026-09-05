import { describe, expect, it } from "@effect/vitest";

import {
  buildCursorSessionCookie,
  cursorDashboardSessionAuthFromRaw,
  decodeJwtSubject,
  isCursorDashboardSessionAuth,
  resolveCursorSessionAuth,
} from "./cursorUsageAuth.ts";
import { cursorUsageEventToRecord, cursorUsageEventsToRecords } from "./cursorUsageRecords.ts";

/** Minimal three-segment JWT. */
function jwtWithClaims(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${header}.${payload}.sig`;
}

function jwtWithSub(sub: string, extra: Record<string, unknown> = {}): string {
  return jwtWithClaims({ sub, type: "session", ...extra });
}

describe("buildCursorSessionCookie", () => {
  it("builds sub%3A%3Ajwt from a bare JWT", () => {
    const token = jwtWithSub("user_01ABC");
    const auth = buildCursorSessionCookie(token);
    expect(auth).toEqual({
      cookieValue: `user_01ABC%3A%3A${token}`,
      subject: "user_01ABC",
    });
  });

  it("accepts an already-encoded cookie value", () => {
    const auth = buildCursorSessionCookie("user_01ABC%3A%3AeyJ.abc.sig");
    expect(auth).toEqual({
      cookieValue: "user_01ABC%3A%3AeyJ.abc.sig",
      subject: "user_01ABC",
    });
  });

  it("accepts sub::jwt and encodes the separator", () => {
    const auth = buildCursorSessionCookie("user_01ABC::eyJ.abc.sig");
    expect(auth).toEqual({
      cookieValue: "user_01ABC%3A%3AeyJ.abc.sig",
      subject: "user_01ABC",
    });
  });

  it("strips a WorkosCursorSessionToken= prefix", () => {
    const auth = buildCursorSessionCookie("WorkosCursorSessionToken=user_01ABC%3A%3AeyJ.abc.sig");
    expect(auth?.cookieValue).toBe("user_01ABC%3A%3AeyJ.abc.sig");
  });

  it("rejects empty input", () => {
    expect(buildCursorSessionCookie("")).toBeNull();
    expect(buildCursorSessionCookie("   ")).toBeNull();
  });
});

describe("decodeJwtSubject", () => {
  it("reads the sub claim", () => {
    expect(decodeJwtSubject(jwtWithSub("github|user_01XYZ"))).toBe("github|user_01XYZ");
  });

  it("returns null for garbage", () => {
    expect(decodeJwtSubject("not-a-jwt")).toBeNull();
  });
});

describe("isCursorDashboardSessionAuth", () => {
  it("accepts a session JWT", () => {
    const auth = buildCursorSessionCookie(jwtWithSub("user_01ABC"));
    expect(auth).not.toBeNull();
    expect(isCursorDashboardSessionAuth(auth!)).toBe(true);
  });

  it("rejects cursor-agent API key JWTs", () => {
    const token = jwtWithClaims({ sub: "user_01ABC", type: "api_key_token" });
    const auth = buildCursorSessionCookie(token);
    expect(auth).not.toBeNull();
    expect(isCursorDashboardSessionAuth(auth!)).toBe(false);
    expect(cursorDashboardSessionAuthFromRaw(token)).toBeNull();
  });

  it("rejects expired session JWTs", () => {
    const token = jwtWithSub("user_01ABC", { exp: 1 });
    expect(cursorDashboardSessionAuthFromRaw(token)).toBeNull();
  });
});

describe("resolveCursorSessionAuth", () => {
  const isolatedEnv = {
    HOME: "/tmp/t3-cursor-auth-missing",
    USERPROFILE: "/tmp/t3-cursor-auth-missing",
    XDG_CONFIG_HOME: "/tmp/t3-cursor-auth-missing",
  } satisfies NodeJS.ProcessEnv;

  it("uses an env session token", async () => {
    const token = jwtWithSub("user_01ENV");
    const auth = await resolveCursorSessionAuth({
      platform: "linux",
      env: { ...isolatedEnv, CURSOR_SESSION_TOKEN: token },
    });
    expect(auth?.subject).toBe("user_01ENV");
  });

  it("skips an env API key so it cannot hide a later session", async () => {
    const auth = await resolveCursorSessionAuth({
      platform: "linux",
      env: {
        ...isolatedEnv,
        CURSOR_SESSION_TOKEN: jwtWithClaims({ sub: "user_01KEY", type: "api_key_token" }),
      },
    });
    expect(auth).toBeNull();
  });
});

describe("cursorUsageEventToRecord", () => {
  it("maps token totals and API-rate cost from totalCents", () => {
    const record = cursorUsageEventToRecord({
      timestamp: "1785463974545",
      model: "default",
      conversationId: "6b4aa91f-a37c-49ce-a050-7573aa62f4b9",
      isTokenBasedCall: true,
      tokenUsage: {
        inputTokens: 3906,
        outputTokens: 758,
        cacheReadTokens: 297088,
        totalCents: 32.63560104370117,
      },
    });

    expect(record).not.toBeNull();
    expect(record?.provider).toBe("cursor");
    expect(record?.model).toBe("default");
    expect(record?.sessionId).toBe("6b4aa91f-a37c-49ce-a050-7573aa62f4b9");
    expect(record?.timestampMs).toBe(1785463974545);
    expect(record?.totals).toEqual({
      uncachedInputTokens: 3906,
      cachedInputTokens: 297088,
      cacheCreationTokens: 0,
      outputTokens: 758,
      reasoningTokens: 0,
    });
    expect(record?.reportedCostUsd).toBeCloseTo(0.3263560104370117);
    expect(record?.dedupeKey).toContain("1785463974545");
  });

  it("reads cacheWriteTokens when present", () => {
    const record = cursorUsageEventToRecord({
      timestamp: 1_700_000_000_000,
      model: "cursor-grok-4.5-high-fast",
      tokenUsage: {
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 100,
        cacheWriteTokens: 50,
        totalCents: 1,
      },
    });

    expect(record?.totals.cacheCreationTokens).toBe(50);
    expect(record?.reportedCostUsd).toBe(0.01);
  });

  it("skips events with no usable tokens or cost", () => {
    expect(
      cursorUsageEventToRecord({
        timestamp: "1",
        model: "default",
        tokenUsage: { inputTokens: 0, outputTokens: 0 },
      }),
    ).toBeNull();
  });

  it("skips events without tokenUsage", () => {
    expect(
      cursorUsageEventToRecord({
        timestamp: "1",
        model: "default",
        isTokenBasedCall: false,
      }),
    ).toBeNull();
  });
});

describe("cursorUsageEventsToRecords", () => {
  it("keeps only mappable events", () => {
    const records = cursorUsageEventsToRecords([
      {
        timestamp: "10",
        model: "a",
        tokenUsage: { inputTokens: 1, outputTokens: 2, totalCents: 3 },
      },
      { timestamp: "11", model: "b" },
    ]);
    expect(records).toHaveLength(1);
    expect(records[0]?.model).toBe("a");
  });
});
