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
  /**
   * `select` offers the distinct values as choices; `text` is a free-text box
   * (a substring, or a comparison like `>2` or `1-5` on a number column).
   * Left out, the table works it out from the rows (`inferFilter`), so every
   * column with values can be filtered; `false` opts a column out (a column
   * of buttons).
   */
  filter?: 'text' | 'select' | false;
  /**
   * The choices a `select` filter offers and matches, when one cell holds
   * several (an extension in two languages, a provider with four content
   * types). Without it the cell's whole value is one choice, so a joined
   * "Anime, Movies" would be offered as a value of its own and nobody could
   * pick "Anime" alone — which is why such columns used to get a text box.
   */
  values?: (row: T) => readonly string[];
}

/** What a select filter offers and matches for one row. */
export function choicesOf<T>(row: T, column: ModelColumn<T>): string[] {
  if (column.values) return column.values(row).filter((value) => value !== '');
  const value = column.value(row);
  return value == null || value === '' ? [] : [String(value)];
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

/** A number comparison typed in a text filter: `>2`, `<= 10`, `=3`, `1-5`, `1..5`. */
export type NumberQuery = { op: '>' | '>=' | '<' | '<=' | '='; n: number } | { op: 'range'; min: number; max: number };

export function parseNumberQuery(text: string): NumberQuery | null {
  const t = text.trim().replace(/,/g, '');
  const num = '(-?\\d+(?:\\.\\d+)?)';
  const cmp = new RegExp(`^(>=|<=|>|<|=)\\s*${num}$`).exec(t);
  if (cmp) return { op: cmp[1] as '>' | '>=' | '<' | '<=' | '=', n: Number(cmp[2]) };
  const range = new RegExp(`^${num}\\s*(?:-|\\.\\.|to)\\s*${num}$`).exec(t);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { op: 'range', min: Math.min(a, b), max: Math.max(a, b) };
  }
  return null;
}

function matchesNumber(value: number, query: NumberQuery): boolean {
  switch (query.op) {
    case '>': return value > query.n;
    case '>=': return value >= query.n;
    case '<': return value < query.n;
    case '<=': return value <= query.n;
    case '=': return value === query.n;
    case 'range': return value >= query.min && value <= query.max;
  }
}

/**
 * A text filter: on a number cell a comparison (`>2`, `1-5`) compares the
 * number; anything else, or any other cell, is a case- and accent-blind
 * substring. An empty cell matches no comparison.
 */
export function matchesText(value: CellValue, wanted: string): boolean {
  if (typeof value === 'number') {
    const query = parseNumberQuery(wanted);
    if (query) return matchesNumber(value, query);
  }
  return fold(value).includes(fold(wanted.trim()));
}

/** At most this many distinct values, and a column reads as categories. */
export const SELECT_LIMIT = 12;

const looksFree = (value: string) =>
  /^v?\d/i.test(value) || value.includes('://') || value.includes('/') || value.length > 40;

/**
 * The filter a column gets when its definition does not say: a column of
 * buttons (no values at all) gets none; several values per cell, or a handful
 * of short repeated labels (a status, a kind, a language), get a multi-select;
 * numbers, versions, addresses, long text and anything with many distinct
 * values (names) get a free-text box. Decided from all rows, not the filtered
 * ones, so a filter never changes kind while the viewer uses it.
 */
export function inferFilter<T>(column: ModelColumn<T>, rows: readonly T[]): 'text' | 'select' | undefined {
  if (column.filter === false) return undefined;
  if (column.filter) return column.filter;
  if (column.values) return 'select';
  const seen = new Set<string>();
  let numbers = 0;
  let free = 0;
  let any = 0;
  for (const row of rows) {
    const value = column.value(row);
    if (value == null || value === '') continue;
    any += 1;
    if (typeof value === 'number') numbers += 1;
    const text = String(value);
    if (looksFree(text)) free += 1;
    seen.add(text);
  }
  if (any === 0) return undefined;
  if (numbers > 0 || free > 0) return 'text';
  return seen.size <= SELECT_LIMIT ? 'select' : 'text';
}

/** The columns with every `filter` decided, for matching and for drawing the controls. */
export function resolveFilters<T, C extends ModelColumn<T>>(columns: readonly C[], rows: readonly T[]): C[] {
  return columns.map((column) => {
    const kind = inferFilter(column, rows);
    return kind === column.filter ? column : { ...column, filter: kind ?? false };
  });
}

/** Per-column filters: a `select` filter matches any of its chosen values, a `text` one by `matchesText`. */
export function matchesColumnFilters<T>(
  row: T,
  columns: readonly ModelColumn<T>[],
  filters: Readonly<Record<string, string>>
): boolean {
  for (const [id, wanted] of Object.entries(filters)) {
    if (!wanted) continue;
    const column = columns.find((c) => c.id === id);
    if (!column) continue;
    if (column.filter === 'select') {
      const cells = choicesOf(row, column).map(fold);
      if (!splitChoices(wanted).some((choice) => cells.includes(fold(choice)))) return false;
    } else if (column.filter === false) {
      continue;
    } else if (!matchesText(column.value(row), wanted)) return false;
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

/** Distinct non-empty values of a column, for a `select` filter (each of a multi-valued cell's own). */
export function distinctValues<T>(rows: readonly T[], column: ModelColumn<T>): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    for (const value of choicesOf(row, column)) seen.add(value);
  }
  return [...seen].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

/**
 * The choices a `select` filter offers, each with how many rows carry it, so
 * every filter on every table says what picking it would leave (the counts
 * the extensions screen's chips used to show, now in one place). Most common
 * first, then by name, the order Browse's chips always used.
 */
export function choiceCounts<T>(rows: readonly T[], column: ModelColumn<T>): Array<{ value: string; count: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const value of new Set(choicesOf(row, column))) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort(
      (a, b) =>
        b.count - a.count || a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' })
    );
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
