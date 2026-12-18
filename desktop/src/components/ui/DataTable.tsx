/**
 * The app's table: global search, per-column filters, sortable headings,
 * choose-your-columns, and row selection with Select all / Invert / Clear.
 *
 * One table for every list a person has to manage in bulk (extensions,
 * repositories, the catalogue, hidden items), so each reads and behaves alike.
 * The rules (sorting, searching, filtering, selection) are pure and tested in
 * `utils/tableModel.ts`; this file only draws them.
 *
 * The table scrolls inside itself with a sticky header, so a long list never
 * depends on the page around it having a scrollbar. Column choice, sort and
 * filter visibility are remembered per `name` for the viewer's profile.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3, ListFilter, X } from 'lucide-react';
import { Button } from './Button';
import { Checkbox } from './Choice';
import { SearchInput, Select } from './Field';
import { Menu, type MenuItem } from './Menu';
import { profileStorage } from '../../utils/profileStorage';
import {
  distinctValues,
  filterRows,
  invertSelection,
  nextSort,
  readSort,
  readVisibleColumns,
  selectionWithin,
  sortRows,
  type ModelColumn,
  type Sort,
} from '../../utils/tableModel';

export interface DataColumn<T> extends ModelColumn<T> {
  label: string;
  render?: (row: T) => React.ReactNode;
  /** Shown unless the viewer hides it. Defaults to true. */
  defaultVisible?: boolean;
  /** Cannot be hidden (the name column). */
  locked?: boolean;
  align?: 'right';
  width?: string;
  /** Sort by this heading. Defaults to true. */
  sortable?: boolean;
}

const PAGE = 200;
const PREFIX = 'cs3.table.';

function read(name: string, part: string): string | null {
  try {
    return profileStorage.getItem(`${PREFIX}${name}.${part}`);
  } catch {
    return null;
  }
}
function write(name: string, part: string, value: string | null): void {
  try {
    if (value === null) profileStorage.removeItem(`${PREFIX}${name}.${part}`);
    else profileStorage.setItem(`${PREFIX}${name}.${part}`, value);
  } catch {
    // Storage refused: the choice lasts until the screen is left.
  }
}

export interface DataTableProps<T> {
  /** Storage name: one table, one remembered layout. */
  name: string;
  rows: readonly T[];
  rowKey: (row: T) => string;
  columns: readonly DataColumn<T>[];
  /** Adds a tick column and the selection bar. */
  selectable?: boolean;
  /** Actions for the ticked rows, drawn in the selection bar. */
  bulkActions?: (selected: T[], clear: () => void) => React.ReactNode;
  /** Extra controls on the right of the search row. */
  toolbar?: React.ReactNode;
  searchLabel?: string;
  /** Opening a row (usually the inspector). Name cells call it. */
  onRowClick?: (row: T) => void;
  activeKey?: string | null;
  /** Scroll to a row and flash it. A new `token` re-triggers it. */
  reveal?: { key: string; token: number } | null;
  /** Row can't be ticked (a job holds it). */
  rowDisabled?: (row: T) => boolean;
  rowClassName?: (row: T) => string | undefined;
  defaultSort?: Sort | null;
  emptyMessage?: React.ReactNode;
  /** Wording for the count, e.g. "extensions". */
  noun?: string;
}

export function DataTable<T>({
  name,
  rows,
  rowKey,
  columns,
  selectable,
  bulkActions,
  toolbar,
  searchLabel,
  onRowClick,
  activeKey,
  reveal,
  rowDisabled,
  rowClassName,
  defaultSort = null,
  emptyMessage,
  noun = 'rows',
}: DataTableProps<T>) {
  const ids = useMemo(() => columns.map((c) => c.id), [columns]);
  const locked = useMemo(() => columns.filter((c) => c.locked).map((c) => c.id), [columns]);
  const defaults = useMemo(
    () => columns.filter((c) => c.defaultVisible !== false).map((c) => c.id),
    [columns]
  );

  const [visible, setVisible] = useState<string[]>(() =>
    readVisibleColumns(read(name, 'cols'), ids, locked, defaults)
  );
  const [sort, setSort] = useState<Sort | null>(() =>
    readSort(read(name, 'sort'), ids, defaultSort)
  );
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [showFilters, setShowFilters] = useState(() => read(name, 'filters') === '1');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const scroller = useRef<HTMLDivElement | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const shownColumns = columns.filter((c) => visible.includes(c.id));

  const processed = useMemo(
    () => sortRows(filterRows(rows, columns, query, filters), columns, sort),
    [rows, columns, query, filters, sort]
  );
  const keys = useMemo(() => processed.map(rowKey), [processed, rowKey]);
  const pickable = useMemo(
    () => processed.filter((row) => !rowDisabled?.(row)).map(rowKey),
    [processed, rowDisabled, rowKey]
  );
  const picked = useMemo(() => selectionWithin(selected, pickable), [selected, pickable]);
  const hiddenPicked = selected.size - picked.length;
  const activeFilters = Object.values(filters).filter(Boolean).length;

  useEffect(() => setLimit(PAGE), [query, filters, sort, rows.length]);

  const toggleSort = useCallback(
    (column: DataColumn<T>) => {
      const next = nextSort(sort, column.id, column.first ?? 'asc', defaultSort);
      setSort(next);
      write(name, 'sort', next ? JSON.stringify(next) : null);
    },
    [sort, defaultSort, name]
  );

  const chooseColumns = (next: string[]) => {
    const withLocked = ids.filter((id) => next.includes(id) || locked.includes(id));
    setVisible(withLocked);
    write(name, 'cols', JSON.stringify(withLocked));
  };

  // A reveal widens the page far enough to hold the row, scrolls to it, and flashes it.
  useEffect(() => {
    if (!reveal) return;
    const index = keys.indexOf(reveal.key);
    if (index < 0) {
      // The row exists but the viewer's search or filters hide it: showing it wins.
      if (query || activeFilters > 0) {
        setQuery('');
        setFilters({});
      }
      return;
    }
    if (index >= limit) {
      setLimit(index + 20);
      return;
    }
    setFlash(reveal.key);
    const frame = requestAnimationFrame(() => {
      const node = scroller.current?.querySelector<HTMLElement>(
        `[data-row-key="${CSS.escape(reveal.key)}"]`
      );
      node?.scrollIntoView({ block: 'center' });
    });
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [reveal?.token, reveal?.key, keys, limit]);

  const toggleRow = (key: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const clear = useCallback(() => setSelected(new Set()), []);
  const allPicked = pickable.length > 0 && picked.length === pickable.length;
  const pickedRows = useMemo(() => {
    const set = new Set(picked);
    return processed.filter((row) => set.has(rowKey(row)));
  }, [processed, picked, rowKey]);

  const columnItems: MenuItem[] = [
    {
      heading: 'Columns',
      label: 'Show default columns',
      onSelect: () => {
        setVisible(ids.filter((id) => defaults.includes(id) || locked.includes(id)));
        write(name, 'cols', null);
      },
    },
    ...columns.map(
      (column, index): MenuItem => ({
        label: column.label,
        checked: visible.includes(column.id),
        keepOpen: true,
        disabled: column.locked,
        separatorBefore: index === 0,
        onSelect: () =>
          chooseColumns(
            visible.includes(column.id)
              ? visible.filter((id) => id !== column.id)
              : [...visible, column.id]
          ),
      })
    ),
  ];

  const shown = processed.slice(0, limit);
  const colSpan = shownColumns.length + (selectable ? 1 : 0);

  return (
    <div className="dt">
      <div className="dt__bar">
        <SearchInput
          className="dt__search"
          value={query}
          onChange={setQuery}
          label={searchLabel ?? `Search ${noun}`}
          variant="compact"
          meta={query ? `${processed.length} of ${rows.length}` : undefined}
        />
        <span className="dt__spacer" />
        {toolbar}
        <Button
          size="compact"
          variant={showFilters || activeFilters > 0 ? 'default' : 'ambient'}
          icon={ListFilter}
          aria-pressed={showFilters}
          onClick={() => {
            setShowFilters((on) => {
              write(name, 'filters', on ? null : '1');
              return !on;
            });
          }}
          title="Filter by column"
        >
          Filters{activeFilters > 0 ? ` · ${activeFilters}` : ''}
        </Button>
        <Menu
          label="Choose columns"
          items={columnItems}
          trigger={(props) => (
            <Button {...props} size="compact" variant="ambient" icon={Columns3} title="Choose which columns to show">
              Columns
            </Button>
          )}
        />
      </div>

      {selectable && selected.size > 0 ? (
        <div className="dt__selection" role="status">
          <strong>{picked.length} selected</strong>
          {hiddenPicked > 0 ? <span className="dt__muted">{hiddenPicked} hidden by filters, not included</span> : null}
          <Button size="compact" variant="ambient" onClick={() => setSelected(new Set(pickable))} disabled={allPicked}>
            Select all {pickable.length}
          </Button>
          <Button size="compact" variant="ambient" onClick={() => setSelected(invertSelection(selected, pickable))}>
            Invert
          </Button>
          <span className="dt__spacer" />
          {bulkActions ? bulkActions(pickedRows, clear) : null}
          <Button size="compact" variant="ambient" iconOnly icon={X} aria-label="Clear selection" onClick={clear} />
        </div>
      ) : null}

      <div className="dt__scroll" ref={scroller}>
        <table className="dt__table">
          <thead>
            <tr>
              {selectable ? (
                <th className="dt__check">
                  <Checkbox
                    checked={allPicked}
                    indeterminate={picked.length > 0 && !allPicked}
                    onChange={(on) => setSelected(on ? new Set(pickable) : new Set())}
                    label={<span className="dt__sr">Select all {pickable.length} shown</span>}
                    disabled={pickable.length === 0}
                  />
                </th>
              ) : null}
              {shownColumns.map((column) => {
                const active = sort?.by === column.id;
                const sortable = column.sortable !== false;
                return (
                  <th
                    key={column.id}
                    style={column.width ? { width: column.width } : undefined}
                    className={column.align === 'right' ? 'dt__right' : undefined}
                    aria-sort={active ? (sort?.order === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {sortable ? (
                      <button type="button" className="dt__head" onClick={() => toggleSort(column)}>
                        {column.label}
                        {active ? (
                          sort?.order === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />
                        ) : (
                          <ChevronsUpDown size={12} className="dt__idle" aria-hidden />
                        )}
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                );
              })}
            </tr>
            {showFilters ? (
              <tr className="dt__filters">
                {selectable ? <th /> : null}
                {shownColumns.map((column) => (
                  <th key={column.id}>
                    {column.filter === 'select' ? (
                      <Select
                        size="compact"
                        aria-label={`Filter ${column.label}`}
                        value={filters[column.id] ?? ''}
                        onChange={(event) => setFilters((f) => ({ ...f, [column.id]: event.target.value }))}
                        options={[
                          { value: '', label: 'All' },
                          ...distinctValues(rows, column).map((value) => ({ value, label: value })),
                        ]}
                      />
                    ) : column.filter === 'text' ? (
                      <input
                        className="dt__filter"
                        value={filters[column.id] ?? ''}
                        placeholder="Filter"
                        aria-label={`Filter ${column.label}`}
                        onChange={(event) => setFilters((f) => ({ ...f, [column.id]: event.target.value }))}
                      />
                    ) : null}
                  </th>
                ))}
              </tr>
            ) : null}
          </thead>
          <tbody>
            {shown.map((row) => {
              const key = rowKey(row);
              const disabled = rowDisabled?.(row) ?? false;
              const cls = [
                'dt__row',
                picked.includes(key) ? 'dt__row--picked' : '',
                activeKey === key ? 'dt__row--active' : '',
                flash === key ? 'dt__row--flash' : '',
                rowClassName?.(row) ?? '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <tr key={key} data-row-key={key} className={cls}>
                  {selectable ? (
                    <td className="dt__check">
                      {disabled ? null : (
                        <Checkbox
                          checked={selected.has(key)}
                          onChange={(on) => toggleRow(key, on)}
                          label={<span className="dt__sr">Select row</span>}
                        />
                      )}
                    </td>
                  ) : null}
                  {shownColumns.map((column, index) => {
                    const content = column.render ? column.render(row) : (column.value(row) ?? '—');
                    return (
                      <td key={column.id} className={column.align === 'right' ? 'dt__right' : undefined}>
                        {index === 0 && onRowClick ? (
                          <button type="button" className="dt__open" onClick={() => onRowClick(row)}>
                            {content}
                          </button>
                        ) : (
                          content
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={Math.max(colSpan, 1)} className="dt__empty">
                  {rows.length === 0
                    ? (emptyMessage ?? `No ${noun}.`)
                    : `No ${noun} match. Clear the search or filters.`}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="dt__foot">
        <span>
          {processed.length === rows.length
            ? `${rows.length} ${noun}`
            : `${processed.length} of ${rows.length} ${noun}`}
        </span>
        {processed.length > limit ? (
          <Button size="compact" variant="ambient" onClick={() => setLimit((n) => n + PAGE)}>
            Show {Math.min(PAGE, processed.length - limit)} more
          </Button>
        ) : null}
        {activeFilters > 0 || query ? (
          <Button
            size="compact"
            variant="ambient"
            onClick={() => {
              setQuery('');
              setFilters({});
            }}
          >
            Clear search and filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
