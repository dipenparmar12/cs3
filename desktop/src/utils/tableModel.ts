/**
 * The rules every data table follows, kept pure so they can be tested.
 *
 * Sorting is adapted from the table work in the MyNest Design Studio project:
 * a heading click gives the column's natural direction, a second click the
 * other, a third returns to the default order, and rows with no value always
 * come last whichever way it runs.
 */

export type SortOrder = 'asc' | 'desc';
export interface Sort { by: string; order: SortOrder }
export type CellValue = string | number | boolean | null | undefined;

export interface ModelColumn<T> {
  id: string;
  /** The text or number the table sorts, searches and filters on. */
  value: (row: T) => CellValue;
  /** Direction of the first heading click; counts read best largest-first. */
  first?: SortOrder;
  /** `select` offers the distinct values as choices; `text` is a substring box. */
  filter?: 'text' | 'select';
}

export function compareValues(x: CellValue, y: CellValue, order: SortOrder): number {
  const missingX = x == null || x === '';
  const missingY = y == null || y === '';
  if (missingX || missingY) return missingX && missingY ? 0 : missingX ? 1 : -1;
  const diff =
    typeof x === 'string' || typeof y === 'string'
      ? String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })
      : Number(x) - Number(y);
  return order === 'asc' ? diff : -diff;
}

/** The rows in the chosen order; no sort keeps the order they came in. Ties keep it too. */
export function sortRows<T>(rows: readonly T[], columns: readonly ModelColumn<T>[], sort: Sort | null): T[] {
  const column = sort ? columns.find((c) => c.id === sort.by) : undefined;
  if (!sort || !column) return [...rows];
  return [...rows].sort((a, b) => compareValues(column.value(a), column.value(b), sort.order));
}

/** What a heading click does next. */
export function nextSort(current: Sort | null, by: string, first: SortOrder, fallback: Sort | null): Sort | null {
  if (current?.by !== by) return { by, order: first };
  if (current.order === first) return { by, order: first === 'asc' ? 'desc' : 'asc' };
  return fallback?.by === by ? { by, order: first } : fallback;
}

const fold = (value: CellValue): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Global search: every word must appear somewhere in the row (any column), so
 * "anime en" finds an English anime extension without naming a column.
 */
export function matchesGlobal<T>(row: T, columns: readonly ModelColumn<T>[], query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = columns.map((c) => fold(c.value(row))).join(' \u0001 ');
  return words.every((word) => haystack.includes(word));
}

/** A multi-select filter is stored as one string: choices joined by this separator. */
export const CHOICE_SEPARATOR = '\u001f';
export const splitChoices = (value: string): string[] => value.split(CHOICE_SEPARATOR).filter(Boolean);
export const joinChoices = (values: readonly string[]): string => values.join(CHOICE_SEPARATOR);

/** Per-column filters: a `select` filter matches any of its chosen values, a `text` one a substring. */
export function matchesColumnFilters<T>(
  row: T,
  columns: readonly ModelColumn<T>[],
  filters: Readonly<Record<string, string>>
): boolean {
  for (const [id, wanted] of Object.entries(filters)) {
    if (!wanted) continue;
    const column = columns.find((c) => c.id === id);
    if (!column) continue;
    const cell = fold(column.value(row));
    if (column.filter === 'select') {
      if (!splitChoices(wanted).some((choice) => fold(choice) === cell)) return false;
    } else if (!cell.includes(fold(wanted))) return false;
  }
  return true;
}

export function filterRows<T>(
  rows: readonly T[],
  columns: readonly ModelColumn<T>[],
  query: string,
  filters: Readonly<Record<string, string>>
): T[] {
  return rows.filter((row) => matchesGlobal(row, columns, query) && matchesColumnFilters(row, columns, filters));
}

/** Distinct non-empty values of a column, for a `select` filter. */
export function distinctValues<T>(rows: readonly T[], column: ModelColumn<T>): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    const value = column.value(row);
    if (value != null && value !== '') seen.add(String(value));
  }
  return [...seen].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Selection is only ever what the current filters show. */
export function selectionWithin(selected: ReadonlySet<string>, visibleKeys: readonly string[]): string[] {
  return visibleKeys.filter((key) => selected.has(key));
}

export function invertSelection(selected: ReadonlySet<string>, visibleKeys: readonly string[]): Set<string> {
  return new Set(visibleKeys.filter((key) => !selected.has(key)));
}

/** A saved column list or sort, if it still names real columns. */
export function readVisibleColumns(raw: string | null, ids: readonly string[], locked: readonly string[], defaults: readonly string[]): string[] {
  try {
    const saved = JSON.parse(raw ?? 'null');
    if (!Array.isArray(saved)) return [...defaults];
    const chosen = ids.filter((id) => saved.includes(id) || locked.includes(id));
    return chosen.length > 0 ? chosen : [...defaults];
  } catch {
    return [...defaults];
  }
}

export function readSort(raw: string | null, ids: readonly string[], fallback: Sort | null): Sort | null {
  try {
    const saved = JSON.parse(raw ?? 'null') as Partial<Sort> | null;
    const by = ids.find((id) => id === saved?.by);
    return by && (saved?.order === 'asc' || saved?.order === 'desc') ? { by, order: saved.order } : fallback;
  } catch {
    return fallback;
  }
}
