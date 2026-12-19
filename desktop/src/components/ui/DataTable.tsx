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
 *
 * In the table view the viewer arranges the columns (`useColumnLayout`): drag
 * a heading (or press and hold it) to move its column anywhere, drag a
 * heading's edge to resize it, double-click the edge to fit the contents,
 * and collapse a column to a narrow strip from its menu (⋯ beside the heading,
 * or a right-click on it). Order, widths and collapsed columns are remembered
 * per `name` too; Columns › Reset columns puts them back.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowLeftToLine, ArrowRight, ArrowRightToLine, ArrowUp, ChevronDown, ChevronRight, ChevronsUpDown, Columns3,
  EyeOff, Info, FoldHorizontal, GripVertical, LayoutGrid, List as ListIcon, ListFilter, MoreHorizontal, MoveHorizontal, RotateCcw,
  Table2, TextSearch, UnfoldHorizontal, X,
} from 'lucide-react';
import { Button } from './Button';
import { Checkbox } from './Choice';
import { SearchInput } from './Field';
import { FacetMenu } from '../FacetMenu';
import { Menu, type MenuItem } from './Menu';
import { PopoverPortal } from './PopoverPortal';
import { useDismissable } from '../../utils/useDismissable';
import { CHECK_COLUMN_PX, useColumnLayout } from './useColumnLayout';
import { profileStorage } from '../../utils/profileStorage';
import {
  choiceCounts,
  filterRows,
  resolveFilters,
  invertSelection,
  joinChoices,
  splitChoices,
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
  /** A flag or icon for each choice of a `select` filter, drawn in its menu. */
  choiceIcon?: (value: string) => React.ReactNode;
  /** Track width in the list view (a CSS grid track). Defaults to an equal share. */
  listWidth?: string;
  /**
   * The screen's own control for this column, used in place of the table's
   * filter: Browse filters by language through its own menu, which also
   * narrows its details panel. `place` says where it is drawn: `chips` (the
   * Filters row) or `header` (the small filter button beside the column's
   * heading in the table view; pass `trigger="icon"` to `FacetMenu`).
   */
  filterControl?: (place: 'chips' | 'header') => React.ReactNode;
}

/** Clicks on a control inside a row or card belong to the control, not the row. */
const INTERACTIVE = 'button, a, input, select, textarea, label, [role="switch"], [role="checkbox"], [role="menu"], [role="listbox"]';
const isInteractive = (target: EventTarget | null) =>
  target instanceof Element && target.closest(INTERACTIVE) !== null;

/**
 * A free-text column filter, drawn as a chip like every other filter (or, beside
 * a column heading, as the same small filter button a list column has): the
 * text box opens under it. A box sitting permanently in the Filters row read as
 * a second search field — the first thing a viewer asked to be removed — while
 * a chip says what it narrows ("Providers contains…") and stays one row high.
 */
const TextFacet: React.FC<{
  label: string;
  value: string;
  numeric?: boolean;
  iconOnly?: boolean;
  onChange: (next: string) => void;
}> = ({ label, value, numeric, iconOnly, onChange }) => {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, wrapper, close, [panel]);
  const active = value.trim() !== '';
  return (
    <div className={iconOnly ? 'facet facet--icon' : 'facet'} ref={wrapper}>
      {iconOnly ? (
        <button
          ref={trigger}
          type="button"
          className={`facet__icon-trigger${active ? ' facet__icon-trigger--active' : ''}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={active ? `${label} filter: ${value}` : `Filter ${label.toLowerCase()}`}
          title={active ? `${label}: ${value}` : `Filter ${label.toLowerCase()}`}
          onClick={() => setOpen((on) => !on)}
        >
          <ListFilter size={12} aria-hidden />
        </button>
      ) : (
        <button
          ref={trigger}
          type="button"
          className={`facet__trigger${active ? ' facet__trigger--active' : ''}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          title={`Filter ${label.toLowerCase()} by text`}
          onClick={() => setOpen((on) => !on)}
        >
          <span className="facet__icon"><TextSearch size={12} aria-hidden /></span>
          <span className="facet__value">{active ? `${label}: ${value}` : label}</span>
          {active ? (
            <span
              className="facet__clear"
              role="button"
              tabIndex={-1}
              aria-label={`Clear ${label} filter`}
              onClick={(event) => {
                event.stopPropagation();
                onChange('');
              }}
            >
              <X size={11} />
            </span>
          ) : (
            <ChevronDown size={12} />
          )}
        </button>
      )}
      {open ? (
        <PopoverPortal
          anchor={trigger}
          align="start"
          className="facet__menu facet__menu--text"
          role="dialog"
          aria-label={`Filter ${label}`}
          ref={panel}
        >
          <SearchInput
            variant="compact"
            autoFocus
            label={numeric ? `${label}: a number or a comparison` : `${label} contains`}
            placeholder={numeric ? `${label}: e.g. >2 or 1-5` : `${label} contains…`}
            value={value}
            onChange={onChange}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || (event.key === 'Escape' && !value)) {
                event.preventDefault();
                setOpen(false);
                trigger.current?.focus();
              }
            }}
          />
        </PopoverPortal>
      ) : null}
    </div>
  );
};

export type TableView = 'table' | 'list' | 'cards';
const VIEW_LABEL: Record<TableView, { label: string; icon: typeof Table2 }> = {
  cards: { label: 'Cards', icon: LayoutGrid },
  list: { label: 'List', icon: ListIcon },
  table: { label: 'Table', icon: Table2 },
};

/** Cards / List / Table, one control for every screen that offers the three. */
export const ViewSwitch: React.FC<{
  value: TableView;
  onChange: (view: TableView) => void;
  views?: readonly TableView[];
}> = ({ value, onChange, views = ['cards', 'list', 'table'] }) => (
  <div className="ext-view-switch" role="group" aria-label="View">
    {views.map((view) => {
      const { label, icon: Icon } = VIEW_LABEL[view];
      return (
        <button
          key={view}
          type="button"
          aria-pressed={value === view}
          title={`${label} view`}
          onClick={() => onChange(view)}
        >
          <Icon size={13} aria-hidden /> {label}
        </button>
      );
    })}
  </div>
);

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
  /** Which of the three views to offer. Default: all. */
  views?: readonly TableView[];
  /** Controlled view (the screen draws the switch itself). */
  view?: TableView;
  onViewChange?: (view: TableView) => void;
  /** The screen draws the switch elsewhere. */
  hideViewSwitch?: boolean;
  /**
   * The screen does the searching itself (Browse reaches through a repository
   * into its extensions and providers). The table draws the same search box,
   * bound to the screen's text, and does not search its rows a second time —
   * so every table still shows exactly one search field.
   */
  search?: { value: string; onChange: (next: string) => void; label?: string };
  /** Filters the screen applies itself, drawn first in the Filters row, beside the column filters. */
  filterControls?: React.ReactNode;
  /** How many of those are set, so the Filters button counts them too. */
  filterCount?: number;
  /** Clears them, from "Clear search and filters". */
  onClearFilters?: () => void;
  /** How many rows there were before the screen's own filtering, for "12 of 40". */
  total?: number;
  /** Replaces the generated card. */
  renderCard?: (row: T) => React.ReactNode;
  /**
   * What a row holds, drawn under it when the viewer opens it (table and list
   * views): a disclosure arrow sits before the row's name. A repository opens
   * onto its extensions, an extension onto its sources.
   */
  renderExpanded?: (row: T) => React.ReactNode;
  /** Whether a row has anything to open. Defaults to every row. */
  canExpand?: (row: T) => boolean;
  /** The disclosure's words for one row, e.g. "Show the extensions in Hexated". */
  expandLabel?: (row: T, open: boolean) => string;
  /** Words on the ⓘ button that opens a row's details. Defaults to "View details". */
  detailsLabel?: string;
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
  views = ['cards', 'list', 'table'],
  view: controlledView,
  onViewChange,
  hideViewSwitch,
  search,
  filterControls,
  filterCount = 0,
  onClearFilters,
  total,
  renderCard,
  renderExpanded,
  canExpand,
  expandLabel,
  detailsLabel = 'View details',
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
  const readPart = useCallback((part: string) => read(name, part), [name]);
  const writePart = useCallback((part: string, value: string | null) => write(name, part, value), [name]);
  const labelOf = useCallback(
    (id: string) => columns.find((c) => c.id === id)?.label || 'Actions',
    [columns]
  );
  const [sort, setSort] = useState<Sort | null>(() =>
    readSort(read(name, 'sort'), ids, defaultSort)
  );
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [showFilters, setShowFilters] = useState(() => read(name, 'filters') === '1');
  const [ownView, setOwnView] = useState<TableView>(() => {
    const saved = read(name, 'view') as TableView | null;
    return saved && views.includes(saved) ? saved : 'table';
  });
  const view = controlledView ?? ownView;
  const chooseView = (next: TableView) => {
    setOwnView(next);
    write(name, 'view', next);
    onViewChange?.(next);
  };
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const scroller = useRef<HTMLDivElement | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const layout = useColumnLayout({ ids, shown: visible, labelOf, read: readPart, write: writePart, scroller });

  const shownColumns = columns.filter((c) => visible.includes(c.id));
  // The table view draws the columns in the viewer's order; list and cards keep the screen's own.
  const tableColumns = layout.order
    .map((id) => columns.find((c) => c.id === id))
    .filter((c): c is DataColumn<T> => c !== undefined && visible.includes(c.id));
  // The name cell opens the row wherever its column has been moved to.
  const titleId = shownColumns[0]?.id;
  // A screen that searches for itself hands over its text; the rows are already searched.
  const searchText = search ? search.value : query;
  const ownQuery = search ? '' : query;
  const allRows = total ?? rows.length;

  // Every column gets a filter: the kind its definition names, or one worked out from its values.
  const resolved = useMemo(() => resolveFilters<T, DataColumn<T>>(columns, rows), [columns, rows]);
  const processed = useMemo(
    () => sortRows(filterRows(rows, resolved, ownQuery, filters), resolved, sort),
    [rows, resolved, ownQuery, filters, sort]
  );
  const keys = useMemo(() => processed.map(rowKey), [processed, rowKey]);
  const pickable = useMemo(
    () => processed.filter((row) => !rowDisabled?.(row)).map(rowKey),
    [processed, rowDisabled, rowKey]
  );
  const picked = useMemo(() => selectionWithin(selected, pickable), [selected, pickable]);
  const hiddenPicked = selected.size - picked.length;
  const activeFilters = Object.values(filters).filter(Boolean).length + filterCount;

  useEffect(() => setLimit(PAGE), [searchText, filters, sort, rows.length]);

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
      // Only the table's own search and filters: the screen's are the screen's to clear.
      if (query || Object.values(filters).some(Boolean)) {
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

  const toggleExpanded = useCallback((key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const expandable = (row: T) => Boolean(renderExpanded) && (canExpand ? canExpand(row) : true);
  /** The arrow before a row's name; an empty slot of the same width keeps names aligned. */
  const disclosure = (row: T, key: string) => {
    if (!renderExpanded) return null;
    if (!expandable(row)) return <span className="dt__disclose dt__disclose--none" aria-hidden="true" />;
    const open = expanded.has(key);
    const words = expandLabel?.(row, open) ?? (open ? 'Hide what this holds' : 'Show what this holds');
    return (
      <button
        type="button"
        className={`dt__disclose${open ? ' dt__disclose--open' : ''}`}
        aria-expanded={open}
        aria-label={words}
        title={words}
        onClick={() => toggleExpanded(key)}
      >
        <ChevronRight size={14} aria-hidden />
      </button>
    );
  };
  /** The ⓘ after a row's name: the same details the name opens, found without guessing the name is a link. */
  const infoButton = (row: T) =>
    onRowClick ? (
      <button
        type="button"
        className="dt__info"
        aria-label={detailsLabel}
        title={detailsLabel}
        onClick={() => onRowClick(row)}
      >
        <Info size={13} aria-hidden />
      </button>
    ) : null;

  const columnItems: MenuItem[] = [
    {
      heading: 'Columns',
      label: 'Show default columns',
      onSelect: () => {
        setVisible(ids.filter((id) => defaults.includes(id) || locked.includes(id)));
        write(name, 'cols', null);
      },
    },
    ...layout.order.map((id) => columns.find((c) => c.id === id)).filter((c): c is DataColumn<T> => c !== undefined).map(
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
    {
      label: 'Fit columns to contents',
      icon: MoveHorizontal,
      separatorBefore: true,
      onSelect: layout.fitAll,
    },
    {
      label: 'Reset columns',
      description: 'Original order and widths',
      icon: RotateCcw,
      disabled: !layout.customised,
      onSelect: layout.reset,
    },
  ];

  /** The ⋯ beside a heading (a right-click on the heading opens it too). */
  const columnMenu = (column: DataColumn<T>, index: number) => {
    const label = labelOf(column.id);
    const first = index === 0;
    const last = index === tableColumns.length - 1;
    const folded = layout.isCollapsed(column.id);
    const items: MenuItem[] = [
      { heading: label, label: 'Move left', icon: ArrowLeft, disabled: first, trailing: 'Alt+Shift+←', onSelect: () => layout.move(column.id, -1, true) },
      { label: 'Move right', icon: ArrowRight, disabled: last, trailing: 'Alt+Shift+→', onSelect: () => layout.move(column.id, 1, true) },
      { label: 'Move to start', icon: ArrowLeftToLine, disabled: first, onSelect: () => layout.move(column.id, 'start', true) },
      { label: 'Move to end', icon: ArrowRightToLine, disabled: last, onSelect: () => layout.move(column.id, 'end', true) },
      { label: 'Fit to contents', icon: MoveHorizontal, separatorBefore: true, disabled: folded, onSelect: () => layout.fit(column.id) },
      folded
        ? { label: 'Expand column', icon: UnfoldHorizontal, onSelect: () => layout.expand(column.id) }
        : { label: 'Collapse column', icon: FoldHorizontal, onSelect: () => layout.collapse(column.id) },
      {
        label: 'Hide column',
        icon: EyeOff,
        disabled: column.locked,
        onSelect: () => chooseColumns(visible.filter((id) => id !== column.id)),
      },
      { label: 'Reset columns', icon: RotateCcw, separatorBefore: true, disabled: !layout.customised, onSelect: layout.reset },
    ];
    return (
      <span className="dt__colmenu">
        <Menu
          label={`${label} column`}
          align="start"
          items={items}
          trigger={(props) => (
            <button
              {...props}
              type="button"
              className="dt__colmenu-trigger"
              aria-label={`${label} column options`}
              title="Move, resize or hide this column (or right-click the heading)"
            >
              <MoreHorizontal size={13} aria-hidden />
            </button>
          )}
        />
      </span>
    );
  };

  const setFilter = (id: string, value: string) => setFilters((f) => ({ ...f, [id]: value }));
  const filterControl = (column: DataColumn<T>, place: 'chips' | 'header' = 'chips') => {
    if (column.filterControl) return column.filterControl(place);
    if (column.filter === 'select') {
      return (
        <FacetMenu
          multiple
          label={column.label}
          trigger={place === 'header' ? 'icon' : 'chip'}
          value={splitChoices(filters[column.id] ?? '')}
          onChange={(values) => setFilter(column.id, joinChoices(values))}
          options={choiceCounts(rows, column).map(({ value, count }) => ({
            value,
            label: value,
            count,
            icon: column.choiceIcon?.(value),
          }))}
        />
      );
    }
    if (column.filter !== 'text') return null;
    const numeric = rows.some((row) => typeof column.value(row) === 'number');
    return (
      <TextFacet
        iconOnly={place === 'header'}
        label={column.label}
        numeric={numeric}
        value={filters[column.id] ?? ''}
        onChange={(next) => setFilter(column.id, next)}
      />
    );
  };
  /*
   * Filters are about rows, not columns, so every filterable column offers its
   * filter whether or not it is shown: Language is there on every tab even
   * where its column starts hidden.
   */
  const filterable = resolved.filter((c) => c.filterControl || c.filter);
  // In the table view a shown column filters from the button beside its heading, as it sorts
  // from the heading itself; the Filters row keeps the screen's own menus and hidden columns.
  const inHeading = (column: DataColumn<T>) => view === 'table' && visible.includes(column.id);
  const chipColumns = filterable.filter((c) => !inHeading(c));
  const hasFilters = filterControls != null || chipColumns.length > 0;
  const clearAll = () => {
    setQuery('');
    setFilters({});
    search?.onChange('');
    onClearFilters?.();
  };
  const nothingMatches = `No ${noun} match. Clear the search or filters.`;

  const shown = processed.slice(0, limit);
  /*
   * List and card views: the first column is the title, right-aligned columns
   * (switches, actions) sit at the trailing edge, everything else between.
   * The list is one grid whose rows share its tracks (subgrid), so a switch is
   * in the same place on every row however long the name before it is.
   */
  const [titleColumn, ...restColumns] = shownColumns;
  const listMiddle = restColumns.filter((column) => column.align !== 'right');
  const listTrailing = restColumns.filter((column) => column.align === 'right');
  const listTemplate = [
    selectable ? 'auto' : null,
    'minmax(10rem, 1.6fr)',
    ...listMiddle.map((column) => column.listWidth ?? 'minmax(0, 1fr)'),
    onRowClick ? 'auto' : null,
    ...listTrailing.map(() => 'auto'),
  ]
    .filter(Boolean)
    .join(' ');
  const colSpan = tableColumns.length + (selectable ? 1 : 0) + (layout.sized ? 1 : 0);

  return (
    <div className="dt">
      <span className="dt__sr" role="status" aria-live="polite">{layout.announcement}</span>
      {layout.overlay}
      <div className="dt__bar">
        <SearchInput
          className="dt__search"
          value={searchText}
          onChange={search ? search.onChange : setQuery}
          label={search?.label ?? searchLabel ?? `Search ${noun}`}
          variant="compact"
          meta={searchText ? `${processed.length} of ${allRows}` : undefined}
        />
        <span className="dt__spacer" />
        {toolbar}
        {hasFilters ? <Button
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
        </Button> : null}
        {view === 'table' ? <Menu
          label="Choose columns"
          items={columnItems}
          trigger={(props) => (
            <Button {...props} size="compact" variant="ambient" icon={Columns3} title="Choose which columns to show">
              Columns
            </Button>
          )}
        /> : null}
        {hideViewSwitch || views.length < 2 ? null : <ViewSwitch value={view} onChange={chooseView} views={views} />}
      </div>

      {showFilters && hasFilters ? (
        <div className="dt__facets">
          {filterControls}
          {chipColumns.map((column) => (
            <React.Fragment key={column.id}>{filterControl(column)}</React.Fragment>
          ))}
        </div>
      ) : null}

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

      {view === 'table' ? (
      <div className="dt__scroll" ref={scroller}>
        <table
          ref={layout.table}
          className={`dt__table${layout.sized ? ' dt__table--sized' : ''}${layout.dragging ? ' dt__table--dragging' : ''}`}
          style={layout.sized ? { minWidth: layout.minWidth(Boolean(selectable)) } : undefined}
        >
          {layout.sized ? (
            <colgroup>
              {selectable ? <col className="dt__col-check" style={{ width: CHECK_COLUMN_PX }} /> : null}
              {tableColumns.map((column) => (
                <col key={column.id} data-col={column.id} style={{ width: layout.widthOf(column.id) }} />
              ))}
              <col className="dt__col-fill" />
            </colgroup>
          ) : null}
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
              {tableColumns.map((column, index) => {
                const active = sort?.by === column.id;
                const sortable = column.sortable !== false;
                const own = filterable.find((f) => f.id === column.id);
                const folded = layout.isCollapsed(column.id);
                const label = labelOf(column.id);
                const cls = [
                  'dt__col',
                  column.align === 'right' ? 'dt__right' : '',
                  layout.dragging === column.id ? 'dt__col--dragging' : '',
                  layout.moved === column.id ? 'dt__col--moved' : '',
                  folded ? 'dt__col--collapsed' : '',
                ].filter(Boolean).join(' ');
                return (
                  <th
                    key={column.id}
                    {...layout.headProps(column.id)}
                    style={!layout.sized && column.width ? { width: column.width } : undefined}
                    className={cls}
                    aria-sort={active ? (sort?.order === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {folded ? (
                      <button
                        type="button"
                        className="dt__expand"
                        aria-label={`Expand ${label} column`}
                        title={`${label}: click to expand, drag to move`}
                        onClick={() => layout.expand(column.id)}
                      >
                        <UnfoldHorizontal size={13} aria-hidden />
                      </button>
                    ) : (
                      <span className="dt__th">
                        <span className="dt__grip" aria-hidden="true" title="Drag to move this column">
                          <GripVertical size={12} />
                        </span>
                        {sortable ? (
                          <button
                            type="button"
                            className="dt__head"
                            onClick={() => toggleSort(column)}
                            title={`Sort by ${label}. Drag to move the column.`}
                          >
                            <span className="dt__label">{column.label}</span>
                            {active ? (
                              sort?.order === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />
                            ) : (
                              <ChevronsUpDown size={12} className="dt__idle" aria-hidden />
                            )}
                          </button>
                        ) : (
                          <span className="dt__label">{column.label}</span>
                        )}
                        {own ? filterControl(own, 'header') : null}
                        {columnMenu(column, index)}
                      </span>
                    )}
                    {folded ? null : <div {...layout.resizeProps(column.id)} />}
                  </th>
                );
              })}
              {layout.sized ? <th className="dt__fill" aria-hidden="true" /> : null}
            </tr>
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
              const open = expanded.has(key) && expandable(row);
              return (
                <React.Fragment key={key}>
                <tr data-row-key={key} className={`${cls}${open ? ' dt__row--expanded' : ''}`}>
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
                  {tableColumns.map((column) => {
                    const folded = layout.isCollapsed(column.id);
                    const content = folded ? null : column.render ? column.render(row) : (column.value(row) ?? '—');
                    const cellClass = [
                      column.align === 'right' ? 'dt__right' : '',
                      layout.dragging === column.id ? 'dt__cell--dragging' : '',
                      folded ? 'dt__cell--collapsed' : '',
                    ].filter(Boolean).join(' ');
                    return (
                      <td key={column.id} className={cellClass || undefined}>
                        {column.id === titleId && !folded && (onRowClick || renderExpanded) ? (
                          <span className="dt__title-cell">
                            {disclosure(row, key)}
                            {onRowClick ? (
                              <button type="button" className="dt__open" onClick={() => onRowClick(row)}>
                                {content}
                              </button>
                            ) : (
                              <span className="dt__title-text">{content}</span>
                            )}
                            {infoButton(row)}
                          </span>
                        ) : (
                          content
                        )}
                      </td>
                    );
                  })}
                  {layout.sized ? <td className="dt__fill" /> : null}
                </tr>
                {open ? (
                  <tr className="dt__expansion">
                    <td colSpan={Math.max(colSpan, 1)}>
                      <div className="dt__expansion-body">{renderExpanded?.(row)}</div>
                    </td>
                  </tr>
                ) : null}
                </React.Fragment>
              );
            })}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={Math.max(colSpan, 1)} className="dt__empty">
                  {allRows === 0 ? (emptyMessage ?? `No ${noun}.`) : nothingMatches}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      ) : (
        <div className="dt__scroll" ref={scroller}>
          {shown.length === 0 ? (
            <p className="dt__empty">
              {allRows === 0 ? (emptyMessage ?? `No ${noun}.`) : nothingMatches}
            </p>
          ) : (
            <ul
              className={view === 'cards' ? 'dt__cards' : 'dt__list'}
              style={view === 'list' ? { gridTemplateColumns: listTemplate } : undefined}
            >
              {shown.map((row) => {
                const key = rowKey(row);
                const disabled = rowDisabled?.(row) ?? false;
                const cls = [
                  view === 'cards' ? 'dt__card' : 'dt__item',
                  view === 'cards' && renderCard ? 'dt__card--custom' : '',
                  onRowClick ? 'dt__clickable' : '',
                  picked.includes(key) ? 'dt__row--picked' : '',
                  activeKey === key ? 'dt__row--active' : '',
                  flash === key ? 'dt__row--flash' : '',
                  rowClassName?.(row) ?? '',
                ].filter(Boolean).join(' ');
                const cell = (column: DataColumn<T>) =>
                  column.render ? column.render(row) : (column.value(row) ?? '—');
                const title = titleColumn ? cell(titleColumn) : null;
                const check = selectable ? (
                  disabled ? (
                    <span className="dt__check-gap" />
                  ) : (
                    <Checkbox
                      checked={selected.has(key)}
                      onChange={(on) => toggleRow(key, on)}
                      label={<span className="dt__sr">Select row</span>}
                    />
                  )
                ) : null;
                const details = onRowClick ? (
                  <Button
                    size="compact"
                    variant="ambient"
                    iconOnly
                    icon={Info}
                    className="dt__peek"
                    aria-label={detailsLabel}
                    title={detailsLabel}
                    onClick={() => onRowClick(row)}
                  />
                ) : null;
                const open = view === 'list' && expanded.has(key) && expandable(row);
                return (
                  <li
                    key={key}
                    data-row-key={key}
                    className={cls}
                    // The whole row or card opens it; its own controls keep their clicks.
                    // Clicks inside a portal (a menu or dialog opened from the row) bubble
                    // here through React too, so only clicks inside the row's own DOM count.
                    onClick={onRowClick ? (event) => {
                      if (!event.currentTarget.contains(event.target as Node) || isInteractive(event.target)) return;
                      // What the row holds is its own table, not part of the row's face.
                      if (event.target instanceof Element && event.target.closest('.dt__item-expansion')) return;
                      onRowClick(row);
                    } : undefined}
                  >
                    {renderCard && view === 'cards' ? (
                      <>
                        {check}
                        {renderCard(row)}
                      </>
                    ) : view === 'list' ? (
                      <>
                        {selectable ? <span className="dt__item-cell dt__item-cell--check">{check}</span> : null}
                        <span className="dt__item-title">
                          {disclosure(row, key)}
                          {onRowClick ? (
                            <button type="button" className="dt__open" onClick={() => onRowClick(row)}>{title}</button>
                          ) : title}
                        </span>
                        {listMiddle.map((column) => (
                          <span key={column.id} className="dt__item-cell" title={column.label}>
                            {cell(column)}
                          </span>
                        ))}
                        {onRowClick ? <span className="dt__item-cell dt__item-cell--end">{details}</span> : null}
                        {listTrailing.map((column) => (
                          <span key={column.id} className="dt__item-cell dt__item-cell--end">
                            {cell(column)}
                          </span>
                        ))}
                        {open ? <div className="dt__item-expansion">{renderExpanded?.(row)}</div> : null}
                      </>
                    ) : (
                      <>
                        <div className="dt__card-head">
                          {check}
                          <div className="dt__item-title">
                            {onRowClick ? (
                              <button type="button" className="dt__open" onClick={() => onRowClick(row)}>{title}</button>
                            ) : title}
                          </div>
                          {listTrailing.map((column) => (
                            <span key={column.id} className="dt__card-end">{cell(column)}</span>
                          ))}
                        </div>
                        <dl className="dt__card-facts">
                          {listMiddle.map((column) => (
                            <React.Fragment key={column.id}>
                              <dt>{column.label}</dt>
                              <dd>{cell(column)}</dd>
                            </React.Fragment>
                          ))}
                        </dl>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className="dt__foot">
        <span>
          {processed.length === allRows ? `${allRows} ${noun}` : `${processed.length} of ${allRows} ${noun}`}
        </span>
        {processed.length > limit ? (
          <Button size="compact" variant="ambient" onClick={() => setLimit((n) => n + PAGE)}>
            Show {Math.min(PAGE, processed.length - limit)} more
          </Button>
        ) : null}
        {activeFilters > 0 || searchText ? (
          <Button size="compact" variant="ambient" onClick={clearAll}>
            Clear search and filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
