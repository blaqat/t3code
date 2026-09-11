export type SortDir = "asc" | "desc";

export interface ColumnSort {
  readonly column: number;
  readonly dir: SortDir;
}

export interface TableSort<Key extends string> {
  readonly key: Key;
  readonly dir: SortDir;
}

const LEADING_CURRENCY = /^[$(€£¥]/;
const TRAILING_PERCENT = /%$/;

export function parseSortableNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const normalized = trimmed
    .replaceAll(",", "")
    .replace(LEADING_CURRENCY, "")
    .replace(TRAILING_PERCENT, "")
    .trim();
  if (!/^-?\d/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function compareSortableText(left: string, right: string): number {
  const leftText = left.trim();
  const rightText = right.trim();
  if (leftText.length === 0 && rightText.length === 0) return 0;
  if (leftText.length === 0) return 1;
  if (rightText.length === 0) return -1;

  const leftNumber = parseSortableNumber(leftText);
  const rightNumber = parseSortableNumber(rightText);
  if (leftNumber != null && rightNumber != null) return leftNumber - rightNumber;
  if (leftNumber != null) return -1;
  if (rightNumber != null) return 1;
  return leftText.localeCompare(rightText, undefined, { numeric: true, sensitivity: "base" });
}

export function oppositeSortDir(dir: SortDir): SortDir {
  return dir === "asc" ? "desc" : "asc";
}

export function nextKeyedTableSort<Key extends string>(
  current: TableSort<Key> | null,
  clicked: Key,
  implicit: TableSort<Key>,
  initialDir: SortDir,
): TableSort<Key> {
  const active = current ?? implicit;
  if (active.key === clicked) {
    return { key: clicked, dir: oppositeSortDir(active.dir) };
  }
  return { key: clicked, dir: initialDir };
}

export function nextColumnSort(
  current: ColumnSort | null,
  clicked: number,
  initialDir: SortDir,
): ColumnSort | null {
  if (current?.column !== clicked) {
    return { column: clicked, dir: initialDir };
  }
  if (current.dir === initialDir) {
    return { column: clicked, dir: oppositeSortDir(initialDir) };
  }
  return null;
}

export function columnLooksNumeric(values: readonly string[]): boolean {
  let numeric = 0;
  let nonempty = 0;
  for (const value of values) {
    if (value.trim().length === 0) continue;
    nonempty += 1;
    if (parseSortableNumber(value) != null) numeric += 1;
  }
  return nonempty > 0 && numeric * 2 >= nonempty;
}

export function initialDirForValues(values: readonly string[]): SortDir {
  return columnLooksNumeric(values) ? "desc" : "asc";
}

export function sortIndicesByValues(values: readonly string[], dir: SortDir): number[] {
  return values
    .map((_, index) => index)
    .toSorted((left, right) => {
      const leftEmpty = (values[left] ?? "").trim().length === 0;
      const rightEmpty = (values[right] ?? "").trim().length === 0;
      if (leftEmpty !== rightEmpty) return leftEmpty ? 1 : -1;
      const result = compareSortableText(values[left] ?? "", values[right] ?? "");
      return dir === "asc" ? result : -result;
    });
}
