import type { UsageProviderKind } from "@t3tools/contracts";
import type { DailyTotals, HourlyTotals, ModelTotals } from "@t3tools/shared/usageMerge";

import { nextKeyedTableSort, type SortDir, type TableSort } from "../../lib/tableSort";

export type { SortDir, TableSort };

export type ModelSortKey = "model" | "cost" | "share" | "tokens";
export type TimeSortKey = "period" | "total" | "tokens" | `provider:${UsageProviderKind}`;

export const nextTableSort = nextKeyedTableSort;

export function implicitModelSort(metric: "cost" | "tokens"): TableSort<ModelSortKey> {
  return { key: metric === "tokens" ? "tokens" : "cost", dir: "desc" };
}

export const IMPLICIT_TIME_SORT: TableSort<TimeSortKey> = { key: "period", dir: "desc" };

function compareNumbers(left: number, right: number): number {
  return left - right;
}

function applyDir(result: number, dir: SortDir): number {
  return dir === "asc" ? result : -result;
}

export function sortUsageModels(
  models: readonly ModelTotals[],
  sort: TableSort<ModelSortKey>,
): readonly ModelTotals[] {
  return models.toSorted((left, right) => {
    const result =
      sort.key === "model"
        ? left.model.localeCompare(right.model) || left.provider.localeCompare(right.provider)
        : sort.key === "cost"
          ? compareNumbers(left.costUsd, right.costUsd)
          : sort.key === "share"
            ? compareNumbers(left.costShare, right.costShare)
            : compareNumbers(left.totalTokens, right.totalTokens) ||
              compareNumbers(left.costUsd, right.costUsd);
    return applyDir(result, sort.dir);
  });
}

export function periodKey(period: DailyTotals | HourlyTotals): string {
  return "hourStart" in period ? period.hourStart : period.day;
}

export function sortUsagePeriods<Period extends DailyTotals | HourlyTotals>(
  periods: readonly Period[],
  sort: TableSort<TimeSortKey>,
): readonly Period[] {
  return periods.toSorted((left, right) => {
    const result =
      sort.key === "period"
        ? periodKey(left).localeCompare(periodKey(right))
        : sort.key === "total"
          ? compareNumbers(left.costUsd, right.costUsd)
          : sort.key === "tokens"
            ? compareNumbers(left.totalTokens, right.totalTokens)
            : compareNumbers(
                left.byProvider.get(sort.key.slice("provider:".length) as UsageProviderKind)
                  ?.costUsd ?? 0,
                right.byProvider.get(sort.key.slice("provider:".length) as UsageProviderKind)
                  ?.costUsd ?? 0,
              );
    return applyDir(result, sort.dir);
  });
}

export function initialDirForModelSort(key: ModelSortKey): SortDir {
  return key === "model" ? "asc" : "desc";
}
