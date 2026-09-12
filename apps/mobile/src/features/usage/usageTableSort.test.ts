import { describe, expect, it } from "vite-plus/test";

import {
  implicitModelSort,
  initialDirForModelSort,
  nextTableSort,
  sortUsageModels,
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

describe("mobile usage table sort", () => {
  it("keeps the metric default until a different header is tapped", () => {
    expect(implicitModelSort("cost")).toEqual({ key: "cost", dir: "desc" });
    expect(nextTableSort(null, "cost", implicitModelSort("cost"), "desc")).toEqual({
      key: "cost",
      dir: "asc",
    });
    expect(
      nextTableSort(null, "model", implicitModelSort("cost"), initialDirForModelSort("model")),
    ).toEqual({
      key: "model",
      dir: "asc",
    });
  });

  it("sorts model rows by the tapped column", () => {
    expect(
      sortUsageModels(models, { key: "tokens", dir: "desc" }).map((model) => model.model),
    ).toEqual(["token-heavy-model", "expensive-model", "alpha-model"]);
    expect(
      sortUsageModels(models, { key: "model", dir: "asc" }).map((model) => model.model),
    ).toEqual(["alpha-model", "expensive-model", "token-heavy-model"]);
  });
});
