import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Home,
  Search,
  Film,
  History,
  Download,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Tv,
  type LucideIcon,
} from 'lucide-react';
import { useExtensionJobs } from './extensions/useExtensionJobs';
import { useIsDeveloper } from '../utils/ExperienceModeContext';
import { useLiveBeta } from '../utils/useLiveBeta';
import { useSidebarRows } from '../utils/useSidebarRows';
import { moveBeside, stepColumn } from '../utils/columnLayout';
import {
  canHideRow,
  DEFAULT_SIDEBAR_ROWS,
  dropSide,
  isDefaultSidebarRows,
  SIDEBAR_LABELS,
  withRowShown,
  type SidebarRow,
} from '../utils/sidebarRows';
import { useAppearance } from '../theme/AppearanceContext';
import type { SidebarDragResult } from '../theme/appearanceModel';
import { SidebarResizeHandle } from './SidebarResizeHandle';
import { StreamingServicePicker } from './StreamingServicePicker';
import appIconUrl from '../assets/app-icon.svg';
import { Button } from './ui';

interface NavItem {
  id: SidebarRow;
  icon: LucideIcon;
  /** A word beside the label, for a screen that is not finished. */
  tag?: string;
  badge?: number;
  activity?: number;
  warnBadge?: string;
}

/**
 * The `ott:` arm is a template literal rather than a fixed union because the
 * platform table is data. Adding ZEE5 to `cs3/ottPlatforms.ts` should add a
 * sidebar entry and a route, not require a second edit here that someone will
 * forget — which is how a platform ends up listed and unreachable.
 */
export type ActiveTab =
  | 'home'
  | 'search'
  | 'live'
  | 'library'
  | 'history'
  | 'downloads'
  | 'extensions'
  | 'settings'
  | `ott:${string}`;

/** What the sidebar needs to draw one streaming-service row. */
export interface SidebarOttPlatform {
  id: string;
  name: string;
  accent: string;
  availability: 'ready' | 'disabled' | 'missing';
  /** Declared adult (NSFW) by its provider — shown with an 18+ flag. */
  adult?: boolean;
  /** Pinned by the viewer; the list arrives with pinned rows first, in order. */
  pinned?: boolean;
  /** Mostly general content with some 18+ rows — badged, but no age warning. */
  mixedAdult?: boolean;
}

/**
 * The 18+ flag on a service row: sensitive content is disclosed before it is
 * opened. Outlined for a service that is general content with some 18+ rows.
 */
const AdultFlag: React.FC<{ partial?: boolean }> = ({ partial }) =>
  partial ? (
    <span
      className="adult-badge adult-badge--partial"
      title="Has some adult (18+) rows — hidden while adult content is off, otherwise shown after you confirm your age"
    >
      18+
    </span>
  ) : (
    <span className="adult-badge" title="Adult content (18+) — you will be asked to confirm your age">
      18+
    </span>
  );

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  downloadCount: number;
  missingComponentCount?: number;
  /** Whether search results are currently active on screen. */
  hasSearchResults?: boolean;
  /** Clears active search results from screen. */
  onClearResults?: () => void;
  /**
   * The streaming services, newest inventory first.
   *
   * Passed in rather than fetched here so the list refreshes when an install
   * changes it — the sidebar is mounted for the life of the app and would
   * otherwise show the state it saw at launch forever.
   */
  ottPlatforms?: SidebarOttPlatform[];
  /** Re-reads the list after the service picker changes it. */
  onOttPlatformsChanged?: () => void;
}

export const DEFAULT_SIDEBAR_PLATFORMS: SidebarOttPlatform[] = [
  {
    id: 'netflix',
    name: 'Netflix',
    accent: '#e50914',
    availability: 'missing',
  },
  {
    id: 'primevideo',
    name: 'Prime Video',
    accent: '#00a8e1',
    availability: 'missing',
  },
  {
    id: 'disney',
    name: 'Disney+',
    accent: '#113ccf',
    availability: 'missing',
  },
];

/** A menu opened near the bottom edge goes up instead of off it, and takes the keyboard. */
const keepOnScreen = (menu: HTMLDivElement | null) => {
  if (!menu) return;
  const over = menu.getBoundingClientRect().bottom - window.innerHeight + 8;
  if (over > 0) menu.style.top = `${menu.offsetTop - over}px`;
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
};

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  downloadCount,
  missingComponentCount = 0,
  hasSearchResults = false,
  onClearResults,
  ottPlatforms = [],
  onOttPlatformsChanged,
}) => {
  const isDeveloper = useIsDeveloper();
  /**
   * Services with nothing installed are collapsed behind a disclosure once some
   * services are available. On launch or when none are ready yet, all default
   * platforms are shown so the navigation list is never an empty void.
   */
  const [showUnavailable, setShowUnavailable] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const platformsList = ottPlatforms.length > 0 ? ottPlatforms : DEFAULT_SIDEBAR_PLATFORMS;
  const available = platformsList.filter((p) => p.availability !== 'missing');
  const unavailable = platformsList.filter((p) => p.availability === 'missing');

  /*
   * Find a service by typing. Matches the sidebar's own rows first, then every
   * other enabled service the extensions provide (read when the box opens),
   * which can be added and opened in one click.
   */
  const [searchOpen, setSearchOpen] = useState(false);
  const [serviceQuery, setServiceQuery] = useState('');
  const [allPlatforms, setAllPlatforms] = useState<SidebarOttPlatform[] | null>(null);
  useEffect(() => {
    if (!searchOpen) return;
    let live = true;
    setAllPlatforms(null);
    void window.cloudstream?.listAllOttPlatforms().then((response) => {
      if (live) setAllPlatforms((response?.platforms ?? []) as SidebarOttPlatform[]);
    });
    return () => {
      live = false;
    };
  }, [searchOpen]);

  const queryWords = serviceQuery.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const searching = searchOpen && queryWords.length > 0;
  const matchesService = (name: string) => {
    const folded = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    const compact = folded.replace(/ /g, '');
    // "net" finds Netflix; "primev" finds Prime Video; "disney plus" finds Disney+.
    return queryWords.every((q) => folded.split(' ').some((w) => w.startsWith(q)) || compact.includes(q));
  };
  const shownMatches = searching ? platformsList.filter((p) => matchesService(p.name)) : [];
  const shownIds = new Set(platformsList.map((p) => p.id));
  const extraMatches = searching
    ? (allPlatforms ?? []).filter(
        (p) => !shownIds.has(p.id) && p.availability !== 'missing' && matchesService(p.name)
      )
    : [];

  /*
   * Pinning. The main process owns the order and sends the list pinned-first;
   * `localPinned` only holds a change until that list comes back, so a drag
   * lands where it was dropped instead of snapping back for a moment.
   */
  const serverPinned = platformsList.filter((p) => p.pinned).map((p) => p.id);
  const [localPinned, setLocalPinned] = useState<string[] | null>(null);
  const serverPinnedKey = serverPinned.join('|');
  useEffect(() => setLocalPinned(null), [serverPinnedKey]);
  const pinnedIds = localPinned ?? serverPinned;
  // Right-click on a service row: Pin/Unpin and Remove. Remove only takes the
  // service out of the sidebar (its provider and extension stay enabled); the
  // picker can add it back.
  const [rowMenu, setRowMenu] = useState<{ kind: 'screen' | 'service'; id: string; name: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    // Consumed in capture, so the same Escape does not also go Back.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [rowMenu]);
  const [dragging, setDragging] = useState<string | null>(null);
  /** One of the sidebar's own rows being dragged; `dragging` is a pinned service. */
  const [draggedRow, setDraggedRow] = useState<SidebarRow | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const scrollIntervalRef = useRef<number | null>(null);

  const stopAutoScroll = useCallback(() => {
    if (scrollIntervalRef.current !== null) {
      window.clearInterval(scrollIntervalRef.current);
      scrollIntervalRef.current = null;
    }
  }, []);

  const handleNavDragOver = useCallback((e: React.DragEvent) => {
    if ((!dragging && !draggedRow) || !navRef.current) return;
    const nav = navRef.current;
    const rect = nav.getBoundingClientRect();
    const mouseY = e.clientY;
    const threshold = 40;
    const topZone = rect.top + threshold;
    const bottomZone = rect.bottom - threshold;

    if (mouseY < topZone) {
      const speed = Math.max(3, Math.min(15, (topZone - mouseY) / 2));
      if (!scrollIntervalRef.current) {
        scrollIntervalRef.current = window.setInterval(() => {
          if (navRef.current) {
            navRef.current.scrollTop -= speed;
          }
        }, 16);
      }
    } else if (mouseY > bottomZone) {
      const speed = Math.max(3, Math.min(15, (mouseY - bottomZone) / 2));
      if (!scrollIntervalRef.current) {
        scrollIntervalRef.current = window.setInterval(() => {
          if (navRef.current) {
            navRef.current.scrollTop += speed;
          }
        }, 16);
      }
    } else {
      stopAutoScroll();
    }
  }, [dragging, draggedRow, stopAutoScroll]);

  useEffect(() => {
    return () => stopAutoScroll();
  }, [stopAutoScroll]);

  const savePinned = async (next: string[]) => {
    setLocalPinned(next);
    const response = await window.cloudstream?.setOttPinnedPlatforms(next);
    if (!response?.ok) setLocalPinned(null);
    onOttPlatformsChanged?.();
  };
  const togglePin = (platformId: string) =>
    void savePinned(
      pinnedIds.includes(platformId)
        ? pinnedIds.filter((pid) => pid !== platformId)
        : [...pinnedIds, platformId]
    );
  /** Drops `from` into `to`'s place among the pinned rows. */
  const movePinned = (from: string, to: string) => {
    if (from === to || !pinnedIds.includes(from) || !pinnedIds.includes(to)) return;
    const next = pinnedIds.filter((pid) => pid !== from);
    const target = next.indexOf(to);
    const fromIndex = pinnedIds.indexOf(from);
    const toIndex = pinnedIds.indexOf(to);
    // Dragging down lands after the target, dragging up lands before it.
    next.splice(fromIndex < toIndex ? target + 1 : target, 0, from);
    void savePinned(next);
  };

  const byId = new Map(platformsList.map((p) => [p.id, p]));
  const pinnedRows = pinnedIds
    .map((pid) => byId.get(pid))
    .filter((p): p is SidebarOttPlatform => Boolean(p));

  // If there are no available platforms, always show unavailable platforms so
  // the streaming services section is never an empty void.
  const shouldShowUnavailable = showUnavailable || available.length === 0;

  const orderedRows = [
    ...pinnedRows,
    ...available.filter((p) => !pinnedIds.includes(p.id)),
    ...(shouldShowUnavailable ? unavailable.filter((p) => !pinnedIds.includes(p.id)) : []),
  ];

  const openService = async (platform: SidebarOttPlatform) => {
    if (!shownIds.has(platform.id)) {
      await window.cloudstream?.setOttPlatformEnabled(platform.id, true);
      onOttPlatformsChanged?.();
    }
    setActiveTab(`ott:${platform.id}`);
    setSearchOpen(false);
    setServiceQuery('');
  };
  const { snapshot: extensionJobs } = useExtensionJobs();
  const { sidebarLayout, toggleSidebar, preferences, updatePreferences } = useAppearance();
  /*
   * While the edge is being dragged, the sidebar draws the dragged state;
   * the preference is written once, on release.
   */
  const [resizePreview, setResizePreview] = useState<SidebarDragResult | null>(null);
  const layout = resizePreview?.layout ?? sidebarLayout;
  const expandedWidth = resizePreview?.width ?? preferences.sidebarWidth;
  const isCompact = layout === 'compact';

  // Opening a service that is not installed should not then hide the row that
  // is currently selected.
  useEffect(() => {
    if (activeTab.startsWith('ott:') && unavailable.some((p) => `ott:${p.id}` === activeTab)) {
      setShowUnavailable(true);
    }
  }, [activeTab, unavailable]);

  const [live] = useLiveBeta();
  const allItems: NavItem[] = [
    { id: 'home', icon: Home },
    { id: 'search', icon: Search },
    ...(live ? [{ id: 'live' as SidebarRow, icon: Tv, tag: 'Beta' }] : []),
    { id: 'library', icon: Film },
    { id: 'history', icon: History },
    { id: 'downloads', icon: Download, badge: downloadCount },
    {
      id: 'extensions',
      icon: Puzzle,
      // Installs keep going when the viewer leaves the screen, so the one
      // place that is always visible says so.
      activity: extensionJobs.running + extensionJobs.queued,
    },
    {
      id: 'settings',
      icon: Settings,
      warnBadge: missingComponentCount > 0 ? `${missingComponentCount}` : undefined,
    },
  ];
  /*
   * The viewer's own order. Drag, the right-click menu or Alt+Shift+Up/Down on
   * a row; nothing about it is drawn, and a click still only opens the screen.
   */
  const [rows, saveRows] = useSidebarRows();
  const navItems = rows.order
    .map((id) => allItems.find((item) => item.id === id))
    .filter((item): item is NavItem => item !== undefined && !rows.hidden.includes(item.id));
  const shownRows = navItems.map((item) => item.id);
  const hiddenItems = allItems.filter((item) => rows.hidden.includes(item.id));
  const stepRow = (id: SidebarRow, by: -1 | 1) => saveRows({ ...rows, order: stepColumn(rows.order, shownRows, id, by) as SidebarRow[] });
  const [rowTarget, setRowTarget] = useState<SidebarRow | null>(null);
  const endRowDrag = () => {
    stopAutoScroll();
    setDraggedRow(null);
    setRowTarget(null);
  };
  const menuRow = rowMenu?.kind === 'screen' ? (rowMenu.id as SidebarRow) : null;

  return (
    <aside
      className={[
        'sidebar',
        isCompact ? 'sidebar--compact' : '',
        resizePreview ? 'sidebar--resizing' : '',
      ].filter(Boolean).join(' ')}
      style={{
        // The dragged width; the CSS variable keeps anything else that reads
        // it in step.
        ['--sidebar-width-expanded' as string]: `${expandedWidth}px`,
        width: isCompact ? 'var(--sidebar-width-compact)' : 'var(--sidebar-width-expanded)',
        minWidth: isCompact ? 'var(--sidebar-width-compact)' : 'var(--sidebar-width-expanded)',
        position: 'relative',
        backgroundColor: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        padding: isCompact ? '1rem 0.45rem' : '1.25rem 1rem',
        gap: isCompact ? '1.25rem' : '2rem',
      }}
    >
      {/* Brand Header */}
      <div className="sidebar__header-row" style={{ paddingLeft: isCompact ? 0 : '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
          <img
            src={appIconUrl}
            alt="CloudStream"
            width={isCompact ? 32 : 38}
            height={isCompact ? 32 : 38}
            draggable={false}
            style={{
              width: isCompact ? '32px' : '38px',
              height: isCompact ? '32px' : '38px',
              borderRadius: '10px',
              flexShrink: 0,
            }}
          />
          {!isCompact && (
            <div className="sidebar-brand-text">
              <h1 style={{ fontSize: '1.05rem', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-main)' }}>
                CloudStream
              </h1>
              <span style={{ fontSize: '0.68rem', color: 'var(--text-subtle)', fontWeight: 600 }}>
                DESKTOP V1.0
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="sidebar__collapse-btn"
          onClick={toggleSidebar}
          title={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!isCompact}
        >
          {isCompact ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}
        </button>
      </div>

      {/* Nav List */}
      <nav
        ref={navRef}
        onDragOver={handleNavDragOver}
        style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', flex: 1, minHeight: 0, overflowY: 'auto' }}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const label = SIDEBAR_LABELS[item.id];
          return (
            <button
              key={item.id}
              className={[
                'nav-item',
                isActive ? 'nav-item--active' : '',
                draggedRow === item.id ? 'nav-item--dragging' : '',
                draggedRow && rowTarget === item.id ? `nav-item--drop-${dropSide(shownRows, draggedRow, item.id)}` : '',
              ].filter(Boolean).join(' ')}
              onClick={() => setActiveTab(item.id)}
              onKeyDown={(event) => {
                if (!event.altKey || !event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
                event.preventDefault();
                event.stopPropagation();
                stepRow(item.id, event.key === 'ArrowUp' ? -1 : 1);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setRowMenu({ kind: 'screen', id: item.id, name: label, x: event.clientX, y: event.clientY });
              }}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('application/x-sidebar-row', item.id);
                event.dataTransfer.effectAllowed = 'move';
                setDraggedRow(item.id);
              }}
              onDragOver={(event) => {
                if (!draggedRow) return;
                event.preventDefault();
                setRowTarget(item.id === draggedRow ? null : item.id);
              }}
              onDrop={(event) => {
                if (!draggedRow) return;
                event.preventDefault();
                const side = dropSide(shownRows, draggedRow, item.id);
                saveRows({ ...rows, order: moveBeside(rows.order, draggedRow, item.id, side) as SidebarRow[] });
                endRowDrag();
              }}
              onDragEnd={endRowDrag}
              title={isCompact ? label : undefined}
              aria-label={item.tag ? `${label}, ${item.tag}` : label}
              aria-current={isActive ? 'page' : undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: isCompact ? 'center' : 'space-between',
                padding: isCompact ? '0.62rem 0' : '0.62rem 0.9rem',
                borderRadius: 'var(--radius-md)',
                backgroundColor: isActive ? 'var(--accent-subtle)' : 'transparent',
                color: isActive ? 'var(--text-main)' : 'var(--text-muted)',
                border: '1px solid transparent',
                fontWeight: isActive ? 500 : 450,
                fontSize: 'var(--text-base)',
                cursor: 'pointer',
                transition: 'var(--transition)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                <Icon size={18} style={{ color: isActive ? 'var(--accent-light)' : 'inherit', flexShrink: 0 }} />
                <span className="sidebar-label">{label}</span>
              </div>
              {item.id === 'search' && hasSearchResults && onClearResults && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearResults();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation();
                      e.preventDefault();
                      onClearResults();
                    }
                  }}
                  title="Clear search results"
                  aria-label="Clear search results"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '3px 5px',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text-subtle)',
                    cursor: 'pointer',
                    transition: 'color 0.15s ease, background 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = '#ef4444';
                    e.currentTarget.style.background = 'rgba(239, 68, 68, 0.12)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = 'var(--text-subtle)';
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <Trash2 size={13} />
                </span>
              )}
              {item.tag && <span className="nav-badge nav-tag">{item.tag}</span>}
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className="nav-badge"
                  style={{
                    background: 'var(--accent-primary)',
                    color: 'var(--text-on-accent)',
                    fontSize: '0.7rem',
                    fontWeight: 600,
                    padding: '2px 7px',
                    borderRadius: 'var(--radius-full)',
                  }}
                >
                  {item.badge}
                </span>
              )}
              {item.activity !== undefined && item.activity > 0 && (
                <span
                  className="nav-badge"
                  title={`${item.activity} extension task${item.activity === 1 ? '' : 's'} running or waiting`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.25rem',
                    color: 'var(--accent-light)',
                    fontSize: '0.7rem',
                    fontWeight: 600,
                  }}
                >
                  <Loader2 size={12} className="spin" /> {item.activity}
                </span>
              )}
              {item.warnBadge && (
                <span
                  className="nav-badge"
                  style={{
                    background: 'var(--status-warning-bg)',
                    color: 'var(--status-warning)',
                    border: '1px solid var(--status-warning)',
                    fontSize: '0.68rem',
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-full)',
                  }}
                  title={`${item.warnBadge} component(s) need setup`}
                >
                  {item.warnBadge}
                </span>
              )}
            </button>
          );
        })}

        {/*
          Every service, as in the labelled list. It used to stop at six, so
          the rest could be neither seen nor scrolled to until the sidebar was
          expanded. The whole nav scrolls; the list just has to be all there.
        */}
        {platformsList.length > 0 && isCompact && (
          <div
            className="sidebar-ott-compact"
            role="group"
            aria-label="Streaming services"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.35rem',
              marginTop: '0.6rem',
              paddingTop: '0.6rem',
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            {orderedRows.map((platform) => {
              const isActive = activeTab === `ott:${platform.id}`;
              const mark = platform.name
                .split(/\s+/)
                .map((w) => w[0] ?? '')
                .join('')
                .slice(0, 2)
                .toUpperCase();
              return (
                <button
                  key={platform.id}
                  type="button"
                  className="sidebar-ott-item"
                  onClick={() => setActiveTab(`ott:${platform.id}`)}
                  title={platform.name}
                  aria-label={platform.name}
                  aria-current={isActive ? 'page' : undefined}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '38px',
                    height: '38px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid transparent',
                    backgroundColor: isActive ? 'var(--control-selected-bg)' : 'transparent',
                    cursor: 'pointer',
                  }}
                >
                  <span
                    className="sidebar-ott-mark"
                    style={{ '--ott-brand-accent': platform.accent } as React.CSSProperties}
                  >
                    {mark}
                  </span>
                </button>
              );
            })}
            <Button variant="ambient" iconOnly icon={SlidersHorizontal} className="sidebar-ott-item" onClick={() => setPickerOpen(true)} title="All streaming services" aria-label="All streaming services" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '38px', height: '34px', borderRadius: 'var(--radius-md)', border: '1px solid transparent', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', }} />
          </div>
        )}

        {platformsList.length > 0 && !isCompact && (
          <>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              margin: '1.1rem 0 0.35rem',
              paddingLeft: '0.9rem',
              fontSize: '0.66rem',
              fontWeight: 700,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: 'var(--text-subtle)',
            }}>
              <Button variant="ambient" iconOnly icon={Search} onClick={() => { setSearchOpen((open) => !open); setServiceQuery(''); }} title="Find a streaming service" aria-label="Find a streaming service" aria-expanded={searchOpen} style={{ background: 'none', border: 'none', color: searchOpen ? 'var(--accent-light)' : 'var(--text-subtle)', cursor: 'pointer', padding: 0, display: 'inline-flex', }} />
              <span style={{ flex: 1 }}>Streaming services</span>
              {onOttPlatformsChanged && (
                <Button variant="ambient" iconOnly icon={SlidersHorizontal} onClick={() => setPickerOpen(true)} title="Choose which services appear here" aria-label="Choose streaming services" style={{ background: 'none', border: 'none', color: 'var(--text-subtle)', cursor: 'pointer', padding: '0 0.4rem' }} />
              )}
            </div>

            {searchOpen && (
              <input
                autoFocus
                value={serviceQuery}
                onChange={(event) => setServiceQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setSearchOpen(false);
                    setServiceQuery('');
                  } else if (event.key === 'Enter') {
                    const first = shownMatches[0] ?? extraMatches[0];
                    if (first) void openService(first);
                  }
                }}
                placeholder="Type to find… e.g. net"
                aria-label="Find a streaming service"
                style={{
                  margin: '0 0.4rem 0.35rem',
                  padding: '0.4rem 0.6rem',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-card)',
                  color: '#fff',
                  fontSize: '0.8rem',
                }}
              />
            )}

            {(searching ? shownMatches : orderedRows).map((platform, index, list) => {
              const id: ActiveTab = `ott:${platform.id}`;
              const isActive = activeTab === id;
              const isPinned = pinnedIds.includes(platform.id);
              // A hairline under the last pinned row — the only mark the pinned
              // group gets, so the list stays as plain as it was.
              const lastPinned = isPinned && !pinnedIds.includes(list[index + 1]?.id ?? '');
              return (
                <div
                  key={platform.id}
                  className={[
                    'ott-side-row',
                    dropTarget === platform.id ? 'ott-side-row--drop' : '',
                    lastPinned && !searching ? 'ott-side-row--last-pinned' : '',
                    dragging === platform.id ? 'ott-side-row--dragging' : '',
                  ].join(' ')}
                  // Only pinned rows reorder, and only among themselves.
                  draggable={isPinned && !searching}
                  onContextMenu={(event) => {
                    if (!onOttPlatformsChanged) return;
                    event.preventDefault();
                    setRowMenu({ kind: 'service', id: platform.id, name: platform.name, x: event.clientX, y: event.clientY });
                  }}
                  onDragStart={(event) => {
                    event.stopPropagation();
                    event.dataTransfer.setData('application/x-ott-platform', platform.id);
                    event.dataTransfer.effectAllowed = 'move';
                    setDragging(platform.id);
                  }}
                  onDragOver={(event) => {
                    if (!dragging || !isPinned || dragging === platform.id) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setDropTarget(platform.id);
                  }}
                  onDragLeave={(event) => {
                    event.stopPropagation();
                    setDropTarget((t) => (t === platform.id ? null : t));
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    stopAutoScroll();
                    if (dragging) movePinned(dragging, platform.id);
                    setDragging(null);
                    setDropTarget(null);
                  }}
                  onDragEnd={(event) => {
                    event.stopPropagation();
                    stopAutoScroll();
                    setDragging(null);
                    setDropTarget(null);
                  }}
                >
                <button
                  onClick={() => setActiveTab(id)}
                  title={
                    platform.adult
                      ? `${platform.name} — adult content (18+)`
                      : platform.availability === 'ready'
                      ? platform.name
                      : platform.availability === 'disabled'
                        ? `${platform.name} — installed but switched off`
                        : `${platform.name} — not installed yet`
                  }
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.75rem',
                    padding: '0.55rem 0.9rem',
                    paddingRight: '1.9rem',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: isActive ? 'var(--control-selected-bg)' : 'transparent',
                    color: isActive ? 'var(--text-main)' : 'var(--text-muted)',
                    border: '1px solid transparent',
                    fontWeight: isActive ? 600 : 500,
                    fontSize: 'var(--text-base)',
                    cursor: 'pointer',
                    transition: 'var(--transition)',
                    // Dimmed rather than hidden: the row still says the service
                    // exists and is one click from working, which is the whole
                    // reason unavailable platforms are listed at all.
                    opacity: platform.availability === 'ready' ? 1 : 0.8,
                  }}
                >
                  <span
                    aria-hidden
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      flexShrink: 0,
                      background: platform.accent,
                      boxShadow: isActive ? `0 0 6px ${platform.accent}` : 'none',
                    }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, textAlign: 'left' }}>
                    {platform.name}
                  </span>
                  {platform.adult ? <AdultFlag /> : platform.mixedAdult ? <AdultFlag partial /> : null}
                </button>
                {onOttPlatformsChanged && (
                  <button
                    type="button"
                    className={`ott-side-pin${isPinned ? ' ott-side-pin--on' : ''}`}
                    onClick={() => togglePin(platform.id)}
                    title={isPinned ? `Unpin ${platform.name}` : `Pin ${platform.name} to the top`}
                    aria-label={isPinned ? `Unpin ${platform.name}` : `Pin ${platform.name} to the top`}
                    aria-pressed={isPinned}
                  >
                    {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
                  </button>
                )}
                </div>
              );
            })}

            {/* Enabled services that are not in the sidebar yet: one click adds
                and opens, so finding one never means a trip to the picker. */}
            {searching && extraMatches.length > 0 && (
              <>
                <div style={{ padding: '0.4rem 0.9rem 0.15rem', fontSize: '0.66rem', color: 'var(--text-subtle)' }}>
                  Not in sidebar — click to add
                </div>
                {extraMatches.map((platform) => (
                  <button
                    key={platform.id}
                    onClick={() => void openService(platform)}
                    title={`Add ${platform.name} to the sidebar and open it`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.75rem',
                      padding: '0.45rem 0.9rem',
                      borderRadius: 'var(--radius-md)',
                      background: 'transparent',
                      border: '1px dashed var(--border-color)',
                      color: 'var(--text-muted)',
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                    }}
                  >
                    <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: platform.accent }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, textAlign: 'left' }}>
                      {platform.name}
                    </span>
                    {platform.adult ? <AdultFlag /> : platform.mixedAdult ? <AdultFlag partial /> : null}
                    <Plus size={13} aria-hidden />
                  </button>
                ))}
              </>
            )}

            {searching && shownMatches.length === 0 && extraMatches.length === 0 && (
              <div style={{ padding: '0.35rem 0.9rem', fontSize: '0.75rem', color: 'var(--text-subtle)' }}>
                {allPlatforms === null ? 'Looking…' : `No enabled service matches “${serviceQuery.trim()}”`}
              </div>
            )}

            {!searching && unavailable.length > 0 && available.length > 0 && (
              <button
                onClick={() => setShowUnavailable((on) => !on)}
                style={{
                  marginTop: '0.15rem',
                  padding: '0.35rem 0.9rem',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-subtle)',
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                {shouldShowUnavailable
                  ? 'Hide services you have not added'
                  : `${unavailable.length} more available to add`}
              </button>
            )}
          </>
        )}
      </nav>

      {rowMenu && menuRow && (
        <div
          className="ott-side-menu"
          role="menu"
          aria-label={rowMenu.name}
          ref={keepOnScreen}
          style={{ position: 'fixed', left: rowMenu.x, top: rowMenu.y, zIndex: 10200 }}
          // Every item is one change, so the click that makes it also closes the menu.
          onClick={() => setRowMenu(null)}
        >
          <button type="button" role="menuitem" disabled={shownRows[0] === menuRow} onClick={() => stepRow(menuRow, -1)}>Move up</button>
          <button type="button" role="menuitem" disabled={shownRows.at(-1) === menuRow} onClick={() => stepRow(menuRow, 1)}>Move down</button>
          {canHideRow(menuRow) && (
            <button type="button" role="menuitem" onClick={() => saveRows(withRowShown(rows, menuRow, false))}>Hide</button>
          )}
          {hiddenItems.map((item) => (
            <button key={item.id} type="button" role="menuitem" onClick={() => saveRows(withRowShown(rows, item.id, true))}>
              Show {SIDEBAR_LABELS[item.id]}
            </button>
          ))}
          {!isDefaultSidebarRows(rows) && (
            <button type="button" role="menuitem" onClick={() => saveRows(DEFAULT_SIDEBAR_ROWS)}>Reset the sidebar</button>
          )}
        </div>
      )}

      {rowMenu?.kind === 'service' && onOttPlatformsChanged && (
        <div
          className="ott-side-menu"
          ref={keepOnScreen}
          role="menu"
          style={{ position: 'fixed', left: rowMenu.x, top: rowMenu.y, zIndex: 10200 }}
          onClick={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" onClick={() => { void togglePin(rowMenu.id); setRowMenu(null); }}>
            {pinnedIds.includes(rowMenu.id) ? 'Unpin' : 'Pin'}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              const { id } = rowMenu;
              setRowMenu(null);
              if (pinnedIds.includes(id)) await window.cloudstream?.setOttPinnedPlatforms(pinnedIds.filter((p) => p !== id));
              await window.cloudstream?.setOttPlatformEnabled(id, false);
              if (activeTab === `ott:${id}`) setActiveTab('home');
              onOttPlatformsChanged();
            }}
          >
            Remove
          </button>
        </div>
      )}

      {pickerOpen && onOttPlatformsChanged && (
        <StreamingServicePicker
          onClose={() => setPickerOpen(false)}
          onChanged={onOttPlatformsChanged}
        />
      )}

      {/*
        The renderer runs sandboxed (audit SEC-01). True, and meaningless to a
        viewer, who can do nothing with it — so it is a developer's status line.
      */}
      {isDeveloper && (
        <div className="sidebar__status" title="The window runs with Chromium's sandbox and context isolation">
          <ShieldCheck size={14} aria-hidden />
          <span className="sidebar-sandbox-label">Sandboxed renderer</span>
        </div>
      )}

      <SidebarResizeHandle
        layout={layout}
        width={expandedWidth}
        onPreview={setResizePreview}
        onCommit={(result) =>
          updatePreferences({ sidebarMode: result.layout, sidebarWidth: result.width })
        }
        onToggle={toggleSidebar}
      />
    </aside>
  );
};
