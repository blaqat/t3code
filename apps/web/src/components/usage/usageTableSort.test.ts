import { describe, expect, it } from "vite-plus/test";

import {
  implicitModelSort,
  IMPLICIT_TIME_SORT,
  nextTableSort,
  sortUsageModels,
  sortUsagePeriods,
} from "./usageTableSort";

const models = [
  {
    model: "expensive-model",
    provider: "claude" as const,
    costUsd: 10,
    totalTokens: 100,
    records: 1,
    costShare: 10 / 16,
  },
  {
    model: "token-heavy-model",
    provider: "codex" as const,
    costUsd: 5,
    totalTokens: 1_000,
    records: 1,
    costShare: 5 / 16,
  },
  {
    model: "alpha-model",
    provider: "codex" as const,
    costUsd: 1,
    totalTokens: 50,
    records: 1,
    costShare: 1 / 16,
  },
];

describe("usage table sort", () => {
  it("keeps implicit cost and token defaults until a column is clicked", () => {
    expect(implicitModelSort("cost")).toEqual({ key: "cost", dir: "desc" });
    expect(implicitModelSort("tokens")).toEqual({ key: "tokens", dir: "desc" });
    expect(nextTableSort(null, "cost", implicitModelSort("cost"), "desc")).toEqual({
      key: "cost",
      dir: "asc",
    });
    expect(nextTableSort(null, "model", implicitModelSort("cost"), "asc")).toEqual({
      key: "model",
      dir: "asc",
    });
  });

  it("sorts models by the selected column", () => {
    expect(
      sortUsageModels(models, { key: "cost", dir: "desc" }).map((model) => model.model),
    ).toEqual(["expensive-model", "token-heavy-model", "alpha-model"]);
    expect(
      sortUsageModels(models, { key: "tokens", dir: "desc" }).map((model) => model.model),
    ).toEqual(["token-heavy-model", "expensive-model", "alpha-model"]);
    expect(
      sortUsageModels(models, { key: "model", dir: "asc" }).map((model) => model.model),
    ).toEqual(["alpha-model", "expensive-model", "token-heavy-model"]);
  });

  it("sorts time periods newest-first by default and by total when asked", () => {
    const periods = [
      {
        day: "2026-08-10",
        costUsd: 13,
        totalTokens: 13_000,
        byProvider: new Map([["codex" as const, { costUsd: 13, totalTokens: 13_000 }]]),
      },
      {
        day: "2026-08-11",
        costUsd: 11,
        totalTokens: 11_000,
        byProvider: new Map([["codex" as const, { costUsd: 11, totalTokens: 11_000 }]]),
      },
    ];

    expect(sortUsagePeriods(periods, IMPLICIT_TIME_SORT).map((period) => period.day)).toEqual([
      "2026-08-11",
      "2026-08-10",
    ]);
    expect(
      sortUsagePeriods(periods, { key: "total", dir: "asc" }).map((period) => period.day),
    ).toEqual(["2026-08-11", "2026-08-10"]);
    expect(
      sortUsagePeriods(periods, { key: "provider:codex", dir: "desc" }).map((period) => period.day),
    ).toEqual(["2026-08-10", "2026-08-11"]);
  });
});
