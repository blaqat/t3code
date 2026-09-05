import { describe, expect, it } from "@effect/vitest";

import {
  openCodeDatabaseExists,
  resolveOpenCodeDataDir,
  resolveOpenCodeDatabasePath,
} from "./opencodeUsageHome.ts";
import { parseOpenCodeMessageRow, parseOpenCodeMessageRows } from "./opencodeUsageRecords.ts";

describe("resolveOpenCodeDataDir", () => {
  it("defaults to ~/.local/share/opencode", () => {
    const path = resolveOpenCodeDataDir({ HOME: "/Users/demo" });
    expect(path.replaceAll("\\", "/")).toMatch(/\/\.local\/share\/opencode$/);
  });

  it("honours XDG_DATA_HOME", () => {
    expect(resolveOpenCodeDataDir({ XDG_DATA_HOME: "/var/data" })).toBe("/var/data/opencode");
  });

  it("honours OPENCODE_DATA_DIR over XDG", () => {
    expect(
      resolveOpenCodeDataDir({
        OPENCODE_DATA_DIR: "/custom/opencode-home",
        XDG_DATA_HOME: "/var/data",
      }),
    ).toBe("/custom/opencode-home");
  });
});

describe("resolveOpenCodeDatabasePath", () => {
  it("appends opencode.db", () => {
    expect(resolveOpenCodeDatabasePath({ OPENCODE_DATA_DIR: "/data/oc" })).toBe(
      "/data/oc/opencode.db",
    );
  });
});

describe("openCodeDatabaseExists", () => {
  it("returns false for a missing path", () => {
    expect(openCodeDatabaseExists("/tmp/definitely-missing-opencode-db-xyz.db")).toBe(false);
  });
});

describe("parseOpenCodeMessageRow", () => {
  it("maps assistant tokens and reported cost", () => {
    const record = parseOpenCodeMessageRow({
      id: "msg_1",
      sessionId: "ses_1",
      timeCreated: 1_700_000_000_000,
      data: JSON.stringify({
        role: "assistant",
        cost: 0.0123,
        tokens: {
          total: 100,
          input: 40,
          output: 20,
          reasoning: 5,
          cache: { read: 30, write: 10 },
        },
        modelID: "big-pickle",
        providerID: "opencode",
        time: { created: 1_700_000_000_100, completed: 1_700_000_000_200 },
      }),
    });

    expect(record).not.toBeNull();
    expect(record?.provider).toBe("opencode");
    expect(record?.model).toBe("big-pickle");
    expect(record?.sessionId).toBe("ses_1");
    expect(record?.timestampMs).toBe(1_700_000_000_100);
    expect(record?.reportedCostUsd).toBe(0.0123);
    expect(record?.dedupeKey).toBe("msg_1");
    expect(record?.totals).toEqual({
      uncachedInputTokens: 40,
      cachedInputTokens: 30,
      cacheCreationTokens: 10,
      outputTokens: 20,
      reasoningTokens: 5,
    });
  });

  it("skips user messages", () => {
    expect(
      parseOpenCodeMessageRow({
        id: "msg_user",
        sessionId: "ses_1",
        timeCreated: 1,
        data: JSON.stringify({ role: "user", tokens: { input: 1, output: 0 } }),
      }),
    ).toBeNull();
  });

  it("skips assistant rows without tokens", () => {
    expect(
      parseOpenCodeMessageRow({
        id: "msg_empty",
        sessionId: "ses_1",
        timeCreated: 1,
        data: JSON.stringify({ role: "assistant", cost: 0 }),
      }),
    ).toBeNull();
  });

  it("falls back to nested model.id", () => {
    const record = parseOpenCodeMessageRow({
      id: "msg_2",
      sessionId: "ses_2",
      timeCreated: 50,
      data: JSON.stringify({
        role: "assistant",
        cost: 1,
        tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
        model: { id: "gpt-5.6-luna", providerID: "opencode" },
      }),
    });
    expect(record?.model).toBe("gpt-5.6-luna");
    expect(record?.timestampMs).toBe(50);
  });
});

describe("parseOpenCodeMessageRows", () => {
  it("keeps only mappable rows", () => {
    const records = parseOpenCodeMessageRows([
      {
        id: "a",
        sessionId: "s",
        timeCreated: 1,
        data: JSON.stringify({
          role: "assistant",
          cost: 0.1,
          tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
          modelID: "m",
        }),
      },
      {
        id: "b",
        sessionId: "s",
        timeCreated: 2,
        data: JSON.stringify({ role: "user" }),
      },
    ]);
    expect(records).toHaveLength(1);
    expect(records[0]?.dedupeKey).toBe("a");
  });
});
