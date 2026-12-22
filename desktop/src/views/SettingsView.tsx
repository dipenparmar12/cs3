import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  List,
  Crosshair,
  SearchX,
} from 'lucide-react';
import { UnifiedComponentManager } from '../components/UnifiedComponentManager';
import { SourceSettings } from '../components/SourceSettings';
import { ExtensionUpdateSettings } from '../components/settings/ExtensionUpdateSettings';
import { HomeSettings } from '../components/settings/HomeSettings';
import { ProviderRankingPanel } from '../components/settings/ProviderRankingPanel';
import { NetworkSettings } from '../components/NetworkSettings';
import { RegionSettings } from '../components/regions/RegionSettings';
import { SettingGroup, SettingRow, SettingsSection } from '../components/settings/SettingRow';
import {
  QuickSettingsPageContent,
  SETTINGS_PAGES,
  type SettingsPageId,
  type SettingsPageInfo,
} from '../components/settings/settingsPages';
import { useExperienceMode, useSetExperienceMode } from '../utils/ExperienceModeContext';
import { SettingsQueryProvider } from '../components/settings/SettingsLevelContext';
import { useFlash } from '../utils/useFlash';
import { tabAfterKey } from '../utils/tabKeys';
import { DiagnosticsPanel } from '../components/settings/DiagnosticsPanel';
import { StartupProfilePanel } from '../components/settings/StartupProfilePanel';
import { PlaybackTelemetryPanel } from '../components/settings/PlaybackTelemetryPanel';
import { MediaCompatibilityPanel } from '../components/settings/MediaCompatibilityPanel';
import { CardStatusLegend } from '../components/settings/CardStatusLegend';
import { PlayerShortcutsPanel } from '../components/settings/PlayerShortcutsPanel';
import { ExtensionIssuesPanel } from '../components/settings/ExtensionIssuesPanel';
import { AboutPanel } from '../components/settings/AboutPanel';
import { AppUpdateSettings } from '../components/settings/AppUpdateSettings';
import { StoragePanel } from '../components/settings/StoragePanel';
import { BackupPanel } from '../components/settings/BackupPanel';
import { DeveloperPanel, SupportCard, SupportSettings } from '../components/settings/SupportPanels';
import { useSupportCardDismissed } from '../components/settings/useSupportCard';
import { Button, Input, SearchInput, Select, Switch } from '../components/ui';
import { DEFAULT_DISCOVERY_MODE, DEFAULT_PROVIDER_LIMIT, DEFAULT_PROVIDER_ORDER, DISCOVERY_MODE_KEY, discoveryModeOf, INITIAL_PROVIDER_LIMIT, initialProviderLimit, PROVIDER_ORDER_KEY, providerOrderOf, type DiscoveryMode, type ProviderOrder } from '../types/api';
import { DOWNLOAD_CONCURRENCY_OPTIONS } from '../../electron/download/concurrency';

/**
 * The settings pages, in the order a viewer reaches for them.
 *
 * Organised around what someone is trying to do, not around how the app is
 * built: what Home shows, how videos play, where downloads go, where videos
 * come from, what the app keeps, and — in one place — everything for when
 * something is wrong (missing parts, sites that will not load, the reports a
 * bug needs). Connection and Advanced used to be pages of their own; both were
 * only ever opened because something was broken, so they live in Help & repair.
 *
 * `all` is a view, not a page: every page's groups, in order, with a heading
 * before each — no second copy of any control, so the two cannot disagree. It
 * is the first tab and the one Settings opens on; the others narrow it.
 */
export type SettingsTabId = 'all' | SettingsPageId;
type TabId = SettingsTabId;

interface SettingsViewProps {
  hasBinaries?: boolean;
  onOpenBinarySetup?: () => void;
  /** Which pane to open on, for a deep link from the application menu. */
  initialTab?: TabId;
}

/** A page's name and purpose (`settingsPages.tsx`), plus anything live it shows. */
interface Page extends SettingsPageInfo {
  badge?: React.ReactNode;
}

/** The nearest ancestor that scrolls: the app's viewport, or a dialog body. */
function scrollerOf(node: HTMLElement | null): HTMLElement | null {
  for (let at = node?.parentElement ?? null; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ initialTab }) => {
  const [tab, setTab] = useState<TabId>(initialTab ?? 'all');
  const supportCard = useSupportCardDismissed();
  /**
   * The app-wide "Show technical details" switch. It no longer decides which
   * settings exist on this screen — every setting is always reachable, the
   * fine-tuning ones under each group's More options (`settingsLevel.ts`). It
   * still decides what the player, the source lists and every error message
   * say, so it lives in Help & repair, beside the reports it is for.
   */
  const mode = useExperienceMode();
  const setMode = useSetExperienceMode();

  /** The real folder, asked of the main process — no longer a placeholder string. */
  const [downloadDir, setDownloadDir] = useState('');
  const [downloadDirIsDefault, setDownloadDirIsDefault] = useState(true);
  useEffect(() => {
    void window.cloudstream?.getDownloadDirectory?.().then((answer) => {
      if (!answer?.ok) return;
      setDownloadDir(answer.directory);
      setDownloadDirIsDefault(answer.isDefault);
    });
  }, []);
  /**
   * The delete-behaviour preference, resettable here.
   *
   * This is the only way back to being asked once "remember my choice" has been
   * ticked — a preference that can only be set from inside a dialog the user has
   * opted out of seeing is one they cannot undo.
   */
  const [deletePreference, setDeletePreference] = useState<'ask' | 'list-only' | 'list-and-file'>(
    'ask'
  );
  /**
   * Whether pressing Download asks first.
   *
   * `immediate` by default and deliberately unlike the delete preference above:
   * that one guards something unrecoverable, this one guards a transfer the
   * queue can cancel. The reason to turn it on is not safety, it is that every
   * row in a source list reads "Download" while committing to wildly different
   * files — so the prompt is where size, language, release and destination
   * become visible before the bytes start.
   */
  const [confirmDownloads, setConfirmDownloads] = useState<'ask' | 'immediate'>('immediate');
  const [downloadsAtOnce, setDownloadsAtOnce] = useState<number | null>(null);
  const [useLiveStreams, setUseLiveStreams] = useState(true);
  const { message: statusMessage, flash } = useFlash<string>(3000);
  const [missingComponentCount, setMissingComponentCount] = useState<number>(0);
  const [concurrency, setConcurrency] = useState<{
    value: number;
    min: number;
    max: number;
    def: number;
  } | null>(null);
  const [prefetchSources, setPrefetchSources] = useState(true);
  const [discoveryMode, setDiscoveryMode] = useState<DiscoveryMode>(DEFAULT_DISCOVERY_MODE);
  const [providerLimit, setProviderLimit] = useState(String(DEFAULT_PROVIDER_LIMIT));
  const [providerOrder, setProviderOrder] = useState<ProviderOrder>(DEFAULT_PROVIDER_ORDER);

  const saveProviderLimit = (value: string) => {
    const next = String(initialProviderLimit(value));
    setProviderLimit(next);
    void window.cloudstream?.setSetting(INITIAL_PROVIDER_LIMIT, next);
  };

  useEffect(() => {
    void window.cloudstream?.getSetting(INITIAL_PROVIDER_LIMIT, '').then((value) => {
      setProviderLimit(String(initialProviderLimit(value)));
    });
    void window.cloudstream?.getSetting?.(DISCOVERY_MODE_KEY, DEFAULT_DISCOVERY_MODE).then((value) => {
      setDiscoveryMode(discoveryModeOf(value));
    });
    void window.cloudstream?.getSetting?.(PROVIDER_ORDER_KEY, DEFAULT_PROVIDER_ORDER).then((value) => {
      setProviderOrder(providerOrderOf(value));
    });
  }, []);

  useEffect(() => {
    void window.cloudstream?.getSourcePrefetchSetting?.().then((response) => {
      if (response?.ok) setPrefetchSources(response.enabled);
    });
  }, []);

  const checkComponentStatus = useCallback(async () => {
    try {
      const res = await window.cloudstream?.getComponentStatus?.();
      if (res && typeof res.missingCount === 'number') {
        setMissingComponentCount(res.missingCount);
      }
    } catch {
      // Best effort
    }
  }, []);

  useEffect(() => {
    void window.cloudstream
      ?.getSetting('use_live_streaming_sources', 'true')
      .then((value) => setUseLiveStreams(value !== 'false'));
    void window.cloudstream?.getSearchConcurrency?.().then(setConcurrency);
    void checkComponentStatus();
  }, [checkComponentStatus]);

  useEffect(() => {
    void window.cloudstream?.getDeleteDownloadPreference().then((response) => {
      if (response?.ok) setDeletePreference(response.preference);
    });
    void window.cloudstream?.getDownloadConfirmPreference?.().then((response) => {
      if (response?.ok) setConfirmDownloads(response.preference);
    });
    void window.cloudstream?.getDownloadConcurrency?.().then((response) => {
      if (response?.ok) setDownloadsAtOnce(response.concurrency);
    });
  }, []);

  // The series download panel sets the same value; the main process clamps it.
  const handleChangeDownloadsAtOnce = async (value: number) => {
    setDownloadsAtOnce(value);
    const reply = await window.cloudstream?.setDownloadConcurrency?.(value);
    if (reply?.ok) setDownloadsAtOnce(reply.concurrency);
  };

  /*
   * Changes save as they are made, and the control shows its new state, so a
   * toast that repeats the control ("Downloads now start straight away") is
   * noise. Toasts are kept for outcomes the screen cannot show by itself: a
   * folder that could not be used, a backup that would not import.
   */
  const handleChangeConfirmPreference = async (preference: 'ask' | 'immediate') => {
    setConfirmDownloads(preference);
    await window.cloudstream?.setDownloadConfirmPreference?.(preference);
  };

  const handleChangeDeletePreference = async (
    preference: 'ask' | 'list-only' | 'list-and-file'
  ) => {
    setDeletePreference(preference);
    await window.cloudstream?.setDeleteDownloadPreference(preference);
  };

  const handleSelectDirectory = async (reset = false) => {
    const chosen = reset ? null : await window.cloudstream?.selectDirectory();
    if (!reset && !chosen) return;
    const answer = await window.cloudstream?.setDownloadDirectory?.(chosen ?? null);
    if (!answer) return;
    setDownloadDir(answer.directory);
    setDownloadDirIsDefault(reset);
    if (!answer.ok) flash(`Could not use that folder: ${answer.error ?? 'it cannot be written to'}.`);
  };

  const handleImportBackup = async () => {
    const selectedFile = await window.cloudstream?.selectDirectory();
    if (!selectedFile) return;
    const success = await window.cloudstream?.importBackup(selectedFile);
    flash(success ? 'Android backup imported.' : 'Could not import that backup. Check it is a CloudStream .txt backup.');
  };

  const handleConcurrency = async (value: number) => {
    const applied = await window.cloudstream?.setSearchConcurrency?.(value);
    if (applied) setConcurrency(applied);
  };

  /**
   * "Find a setting".
   *
   * A search spans every page, whatever page is open: the point is to find a
   * setting without knowing where it lives. Rows and groups filter themselves
   * (`SettingRow`), whole panels declare their keywords (`SettingsSection`),
   * and every page's matches sit under that page's name with a way to open it,
   * so a result also teaches where the setting lives.
   */
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const content = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [nothingFound, setNothingFound] = useState(false);

  useEffect(() => {
    const focusSearch = () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener('cs3:focus-settings-search', focusSearch);
    return () => window.removeEventListener('cs3:focus-settings-search', focusSearch);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Read from the DOM after the rows have filtered themselves: which rows are
  // left is decided inside each row, so this is the one place that sees all of
  // it. The same three things decide whether a page's results are drawn
  // (`.settings--searching` rules in sources.css). Panels that load their
  // values first draw their rows later, so the answer is read again whenever
  // the content changes while a search is open; read once, "Nothing matches"
  // stood above the very row it said was missing.
  useLayoutEffect(() => {
    const root = content.current;
    const check = () =>
      setNothingFound(
        searching &&
          !root?.querySelector('.setting-row, .setting-group[data-matched], .settings-found')
      );
    check();
    if (!searching || !root) return undefined;
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [searching, query]);

  /** True on that page, on the one-page view, and for every page while searching. */
  const shows = (id: TabId) => searching || tab === id || tab === 'all';

  const pages: Page[] = SETTINGS_PAGES.map((entry) =>
    entry.id === 'help' && missingComponentCount > 0
      ? {
          ...entry,
          badge: (
            <span
              className="settings__nav-badge"
              title={`${missingComponentCount} part${missingComponentCount === 1 ? '' : 's'} missing`}
            >
              <AlertTriangle size={10} aria-hidden /> {missingComponentCount}
              <span className="sr-only"> missing</span>
            </span>
          ),
        }
      : entry
  );
  const pageFor = (id: TabId) => pages.find((page) => page.id === id);
  const tabs: Array<Omit<Page, 'id' | 'description'> & { id: TabId }> = [
    { id: 'all', label: 'All settings', icon: <List size={16} /> },
    ...pages,
  ];

  const open = (id: TabId) => {
    setQuery('');
    setTab(id);
    if (id === 'help') void checkComponentStatus();
    // The view scrolls inside the app's viewport, not inside this content
    // column: `content.scrollTo` did nothing, so a page picked from the header
    // while far down the last one opened scrolled to the same depth.
    scrollerOf(content.current)?.scrollTo?.({ top: 0 });
  };

  /** Arrow keys, Home and End move between the tabs; Tab goes on to the settings. */
  const onTabKey = (event: React.KeyboardEvent) => {
    const next = tabAfterKey(tabs.map((entry) => entry.id), tab, event.key);
    if (next === null) return;
    event.preventDefault();
    open(next);
    document.getElementById(`settings-tab-${next}`)?.focus();
  };

  // A new search starts at the top of its results, for the same reason.
  useEffect(() => {
    if (searching) scrollerOf(content.current)?.scrollTo?.({ top: 0 });
  }, [searching]);

  /**
   * The header's height, as a CSS variable, so the All settings section titles
   * stick just below it and a jump to a heading is not hidden under it.
   */
  const root = useRef<HTMLDivElement | null>(null);
  const nav = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const header = nav.current;
    const host = root.current;
    if (!header || !host) return undefined;
    const apply = () => host.style.setProperty('--settings-nav-h', `${header.offsetHeight}px`);
    apply();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(apply);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  /**
   * The heading over a page. On the one-page view it is a section heading;
   * while searching it names the page a match lives on and opens it, so a
   * result answers "where is this" as well as "what is this".
   */
  const pageHeading = (id: TabId) => {
    const page = pageFor(id);
    if (!page) return null;
    if (searching) {
      return (
        <h2 className="settings__result-page">
          <button type="button" onClick={() => open(page.id)}>
            {page.label}
            <ChevronRight size={14} aria-hidden />
          </button>
        </h2>
      );
    }
    if (tab === 'all') {
      return (
        <h2 className="settings__section">{page.label}</h2>
      );
    }
    return (
      <div className="settings__page-head">
        <h2>{page.label}</h2>
        <p>{page.description}</p>
      </div>
    );
  };

  /** One page's content, wrapped so a search can drop a page with no matches. */
  const page = (id: Exclude<TabId, 'all'>, children: React.ReactNode) =>
    shows(id) ? (
      <section className="settings__page" data-page={id} aria-label={pageFor(id)?.label}>
        {pageHeading(id)}
        {children}
      </section>
    ) : null;

  return (
    <SettingsQueryProvider query={query.trim()}>
    <div ref={root} className={`settings${searching ? ' settings--searching' : ''}`}>
      <div className="settings__layout">
        {/*
          One strip of tabs above the page, not a second sidebar (2026-12-17).
          Sticky, so it is there however far down a page goes.
        */}
        <nav ref={nav} className="settings__nav" aria-label="Settings">
          <header className="settings__head">
            <h2>Settings</h2>
            <p>Changes save automatically.</p>
          </header>
          <SearchInput
            ref={searchInputRef}
            className="settings__find"
            variant="compact"
            label="Find a setting"
            placeholder="Find a setting"
            shortcut="Ctrl F"
            value={query}
            onChange={setQuery}
          />

          <div
            role="tablist"
            aria-label="Settings pages"
            className="settings__nav-list"
            onKeyDown={onTabKey}
          >
            {tabs.map((entry) => (
              <React.Fragment key={entry.id}>
                {entry.divider && <div className="settings__nav-divider" role="presentation" />}
                <button
                  type="button"
                  role="tab"
                  id={`settings-tab-${entry.id}`}
                  aria-selected={!searching && tab === entry.id}
                  aria-controls="settings-panel"
                  tabIndex={tab === entry.id ? 0 : -1}
                  className={`settings__nav-item${
                    !searching && tab === entry.id ? ' settings__nav-item--on' : ''
                  }`}
                  onClick={() => open(entry.id)}
                >
                  {entry.icon}
                  <span className="settings__nav-label">{entry.label}</span>
                  {entry.badge}
                </button>
              </React.Fragment>
            ))}
          </div>
        </nav>

        <div
          ref={content}
          id="settings-panel"
          role="tabpanel"
          aria-label={searching ? 'Settings found' : undefined}
          aria-labelledby={searching ? undefined : `settings-tab-${tab}`}
          className="settings__content"
        >
      {searching ? (
        <p className="settings__find-note" role="status">
          {nothingFound ? null : (
            <>
              Settings matching <strong>“{query.trim()}”</strong>, by page.
            </>
          )}
        </p>
      ) : null}
      {nothingFound ? (
        <div className="settings__find-empty" role="status">
          <SearchX size={22} aria-hidden />
          <strong>Nothing matches “{query.trim()}”.</strong>
          <span>Try another word, such as “subtitle size”, “download folder” or “blocked sites”.</span>
          <Button size="compact" onClick={() => setQuery('')}>
            Clear the search
          </Button>
        </div>
      ) : null}

      {statusMessage && (
        <div className="settings__flash" role="status">
          {statusMessage}
        </div>
      )}

      {/* Support first (requirement 105), on the tab Settings opens to, and
          one line tall. Hidden once dismissed; the same methods stay under About. */}
      {!searching && supportCard.dismissed === false && tab === 'all' && (
        <SupportCard onDismiss={supportCard.dismiss} onShowMore={() => open('about')} />
      )}

      {page(
        'general',
        <>
          <SettingGroup
            title="Home screen"
            keywords="home catalogue catalog rows trending banner surprise random cinemeta anime anilist continue watching"
          >
            <HomeSettings />
          </SettingGroup>

          <SettingGroup
            title="Regions"
            description="Where your films and shows come from."
            hint="Adding a region sets up its repositories, extensions and providers in the background. Removing one never deletes anything, and anything you switched on or off yourself keeps your choice."
            keywords="region country language india global asia europe repositories extensions providers onboarding"
          >
            <RegionSettings />
          </SettingGroup>

          {/*
            What the marks on a poster mean. Reference, not a choice, so it
            starts folded. It also carries the only control over the visit
            ledger, the one list this app keeps of what somebody has looked at.
          */}
          <SettingGroup
            title="Marks on posters"
            description="What the small labels on posters mean."
            keywords="badge poster card visited watched failed downloaded marks legend label"
            collapsible
            defaultCollapsed
          >
            <CardStatusLegend />
          </SettingGroup>
        </>
      )}

      {page('appearance', <QuickSettingsPageContent id="appearance" />)}

      {page('player', <QuickSettingsPageContent id="player" />)}

      {page('subtitles', <QuickSettingsPageContent id="subtitles" />)}

      {page(
        'downloads',
        <SettingGroup title="Downloading" keywords="downloads offline save">
          <SettingRow
            label="Download folder"
            description={downloadDirIsDefault ? 'Where new downloads are saved. This is the default folder.' : 'Where new downloads are saved.'}
            note={downloadDir || undefined}
            keywords="location path directory save"
            hint="Existing downloads stay where they are; this only affects new ones."
          >
            {!downloadDirIsDefault && (
              <Button size="compact" variant="ambient" onClick={() => void handleSelectDirectory(true)}>
                Use default
              </Button>
            )}
            <Button size="compact" onClick={() => void handleSelectDirectory()}>
              Change…
            </Button>
          </SettingRow>

          <SettingRow
            label="When you press Download"
            description="Start straight away, or first see the size, language and where it will be saved."
            keywords="confirm ask before downloading"
            hint={
              <>
                Every source is labelled "Download", but they are not the same download: one
                release can be sixteen gigabytes and another nine hundred megabytes of the same
                film, in different languages. Asking first lets you check and back out.
              </>
            }
          >
            <Select
              size="compact"
              value={confirmDownloads}
              onChange={(e) =>
                void handleChangeConfirmPreference(e.target.value as 'ask' | 'immediate')
              }
              aria-label="When you press Download"
              options={[
                { value: 'immediate', label: 'Start straight away' },
                { value: 'ask', label: 'Show me the details first' },
              ]}
            />
          </SettingRow>

          <SettingRow
            label="Downloads at once"
            description="How many files download at the same time. The rest wait their turn."
            keywords="parallel concurrent simultaneous queue one by one series episodes"
            hint="Also set from a series' Download episodes panel. One at a time finishes each episode sooner; more at once can be faster overall on a quick connection."
          >
            <Select
              size="compact"
              value={downloadsAtOnce === null ? '' : String(downloadsAtOnce)}
              disabled={downloadsAtOnce === null}
              onChange={(e) => void handleChangeDownloadsAtOnce(Number(e.target.value))}
              aria-label="Downloads at once"
              options={
                downloadsAtOnce === null
                  ? [{ value: '', label: '…' }]
                  : DOWNLOAD_CONCURRENCY_OPTIONS
              }
            />
          </SettingRow>

          <SettingRow
            label="When you remove a download"
            description="Removing it from the list can also delete the file from your computer."
            keywords="delete behaviour file keep"
            hint={
              <>
                Deleting the file cannot be undone, so by default you are asked. If you ticked
                "remember my choice" in that prompt, this is where you change it back.
              </>
            }
          >
            <Select
              size="compact"
              value={deletePreference}
              onChange={(e) =>
                void handleChangeDeletePreference(
                  e.target.value as 'ask' | 'list-only' | 'list-and-file'
                )
              }
              aria-label="When you remove a download"
              options={[
                { value: 'ask', label: 'Ask me each time' },
                { value: 'list-only', label: 'Keep the file' },
                { value: 'list-and-file', label: 'Delete the file too' },
              ]}
            />
          </SettingRow>

          <SettingRow
            label="Download programs"
            level="advanced"
            description="The two programs that do the downloading. Checked and installed in Help & repair."
            keywords="aria2c yt-dlp tools binaries"
            hint={
              <>
                <strong>aria2c</strong> is a multi-connection downloader; <strong>yt-dlp</strong> is
                used when a source needs extracting first. Both are portable copies kept in the
                app’s own folder.
              </>
            }
          >
            <Button size="compact" onClick={() => open('help')}>
              Open Help &amp; repair
            </Button>
          </SettingRow>
        </SettingGroup>
      )}

      {page(
        'sources',
        <>
          <SettingGroup
            title="Finding videos"
            keywords="search mode discovery fallback prefetch preload"
          >
            <SettingRow
              label="Get ready to play in advance"
              description="Looks for sources while you read a title’s page, so Play starts sooner."
              keywords="load sources while you read prefetch preload metered data"
              hint={
                <>
                  Results are reused until they expire, and pressing Play during the search joins
                  it rather than starting a second one, so this never costs more than one search.
                  Turn it off on a metered connection; Play then starts the search itself.
                </>
              }
            >
              {/*
                Opt-out rather than opt-in: the default is what makes Play feel
                instant. It is offered because opening a detail page is not a
                commitment to watch, and a metered connection should not pay for it.
              */}
              <Switch
                checked={prefetchSources}
                onChange={async (checked) => {
                  const response = await window.cloudstream?.setSourcePrefetchSetting?.(checked);
                  if (response?.ok) setPrefetchSources(response.enabled);
                }}
                label="Get ready to play in advance"
              />
            </SettingRow>

            <SettingRow
              label="Initial provider limit"
              description="How many providers to check before you scroll for more."
              keywords="search providers limit infinite scrolling first batch"
            >
              <div className="settings__slider">
                <Select
                  size="compact"
                  aria-label="Initial provider limit"
                  value={providerLimit === 'all' ? 'all' : 'limited'}
                  options={[
                    { value: 'limited', label: 'Up to' },
                    { value: 'all', label: 'All enabled providers' },
                  ]}
                  onChange={(event) => saveProviderLimit(event.target.value === 'all' ? 'all' : String(DEFAULT_PROVIDER_LIMIT))}
                />
                {providerLimit !== 'all' && (
                  <Input
                    type="number" size="compact" min={1} step={1}
                    aria-label="Maximum providers per initial search"
                    value={providerLimit}
                    onChange={(event) => setProviderLimit(event.target.value)}
                    onBlur={(event) => saveProviderLimit(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                  />
                )}
              </div>
            </SettingRow>

            <SettingRow
              label="Find other copies"
              description="Choose how CloudStream looks for alternative playback sources."
              keywords="search mode discovery find more sources fallback sequential all providers"
              hint={
                <>
                  Every source (the default) asks all your enabled providers. Best sources first
                  asks providers in small groups, following Provider order, and stops at the first one
                  that works; you can keep looking when more providers are available.
                </>
              }
            >
              <Select
                size="compact"
                aria-label="Find other copies"
                value={discoveryMode}
                onChange={(event) => {
                  const next = discoveryModeOf(event.target.value);
                  setDiscoveryMode(next);
                  void window.cloudstream?.setSetting?.(DISCOVERY_MODE_KEY, next);
                }}
                options={[
                  { value: 'all', label: 'Every source' },
                  { value: 'ranked', label: 'Best sources first' },
                ]}
              />
            </SettingRow>

            <SettingRow
              label="Provider order"
              description="Which providers get asked first when CloudStream looks for a title or its sources."
              keywords="shuffle random order providers first same providers rotate"
              hint={
                <>
                  Shuffle (the default) mixes the order on every search, so the same few providers
                  don’t always answer first. Your order keeps the order of your extensions. Providers
                  you chose to always prefer still go first, and never-use ones last. When “Put
                  the best sources first” is on, the scores decide instead.
                </>
              }
            >
              <Select
                size="compact"
                aria-label="Provider order"
                value={providerOrder}
                onChange={(event) => {
                  const next = providerOrderOf(event.target.value);
                  setProviderOrder(next);
                  void window.cloudstream?.setSetting?.(PROVIDER_ORDER_KEY, next);
                }}
                options={[
                  { value: 'shuffle', label: 'Shuffle every search' },
                  { value: 'configured', label: 'Your order' },
                ]}
              />
            </SettingRow>

            <SettingRow
              label="Sources searched at once"
              level="advanced"
              description="How many provider searches can run at the same time across the app."
              keywords="providers concurrency parallel"
              hint={
                <>
                  Raising this past your processor’s core count mostly moves the queue rather than
                  removing it; lowering it helps on a slow connection, where many simultaneous
                  searches compete for the same bandwidth. Default is {concurrency?.def ?? 8}.
                </>
              }
            >
              {concurrency && (
                <div className="settings__slider">
                  <input
                    type="range"
                    min={concurrency.min}
                    max={concurrency.max}
                    step={1}
                    value={concurrency.value}
                    onChange={(event) => handleConcurrency(Number(event.target.value))}
                    aria-label="Sources searched at once"
                  />
                  <span>{concurrency.value}</span>
                </div>
              )}
            </SettingRow>
          </SettingGroup>

          <ExtensionUpdateSettings />

          <SourceSettings />

          {/* Which providers are worth asking, measured rather than assumed. */}
          <ProviderRankingPanel />
        </>
      )}

      {page('privacy', <QuickSettingsPageContent id="privacy" />)}

      {page(
        'storage',
        <>
          <SettingGroup
            title="Storage"
            keywords="storage cache temp temporary disk space folder location downloads clear"
          >
            <StoragePanel />
          </SettingGroup>

          {/*
            Your data, in one file, and the way back from one. Above the
            Android import, which is a different job: moving between the phone
            app and this one.
          */}
          <SettingGroup
            title="Back up and restore"
            keywords="backup restore export import move machine file"
          >
            <BackupPanel />
          </SettingGroup>

          <SettingGroup title="Moving from the Android app" keywords="android phone migrate">
            <SettingRow
              label="Import an Android backup"
              description="Brings over watch history, bookmarks and settings from CloudStream on your phone."
              keywords="android migration import phone txt"
              hint="Reads a CloudStream Android .txt backup. Existing entries with the same key are overwritten; device-specific values such as tokens and cache paths are skipped."
            >
              <Button size="compact" onClick={handleImportBackup}>
                Choose file…
              </Button>
            </SettingRow>
          </SettingGroup>
        </>
      )}

      {page(
        'help',
        <>
          <SettingsSection keywords="setup repair components install missing ffmpeg ffprobe mpv aria2 aria2c yt-dlp java runtime engine binaries parts">
            <UnifiedComponentManager />
          </SettingsSection>

          <NetworkSettings />

          {/*
            The switch that decides what the rest of the app says about itself.
            Here, beside the reports it is for, rather than at the foot of the
            page list: it no longer changes which settings exist, and someone
            asked by a developer to "turn on technical details" is already on
            this page.
          */}
          <SettingGroup
            title="Technical details"
            keywords="developer mode diagnostics inspector"
          >
            <SettingRow
              label="Show technical details"
              description="Adds diagnostics, logs and source details across the app. Nothing is switched off either way."
              keywords="developer mode"
              hint={
                'On, the app adds the provider and repository behind every source, the playback ' +
                'engine and codec decisions, swarm and peer counts, source rankings with their ' +
                'reasons, the extension runtime logs and the provider inspector — and every error ' +
                'keeps its original text instead of a plain summary.'
              }
            >
              <Switch
                checked={mode === 'developer'}
                onChange={(checked) => setMode(checked ? 'developer' : 'standard')}
                label="Show technical details"
              />
            </SettingRow>
            {mode === 'developer' && (
              <SettingRow
                label="UI inspector"
                description="Ctrl+Shift+C, or Alt+click anything."
                hint="Point at any part of the app to see the component that draws it, its source file and line, its place in the component tree, its props and state. Copy inspection puts a self-contained reference on the clipboard for an AI coding agent. Source locations are available when the app runs from source (bun run dev)."
                keywords="inspector component source file debug ui element react"
              >
                <Button
                  size="compact"
                  icon={Crosshair}
                  onClick={() => window.dispatchEvent(new CustomEvent('cs3:ui-inspector'))}
                >
                  Inspect
                </Button>
              </SettingRow>
            )}
            <SettingRow
              label="Live streaming sources"
              level="advanced"
              description="Off replaces every real source with offline demo videos."
              keywords="demo offline developers testing"
              hint="For working on the app without reaching third-party sites. Leave this on unless you are developing CloudStream itself."
            >
              <Switch
                checked={useLiveStreams}
                onChange={(checked) => {
                  setUseLiveStreams(checked);
                  void window.cloudstream?.setSetting('use_live_streaming_sources', checked);
                }}
                label="Live streaming sources"
              />
            </SettingRow>
          </SettingGroup>

          {/*
            Folded, so ffmpeg and mpv are only asked when someone opens it.
            The answer is cached in the main process until either binary
            changes, so opening it again is instant.
          */}
          <SettingGroup
            title="Media compatibility"
            description="Which file types, codecs, subtitles and streaming formats CloudStream can play on this computer, and what is missing."
            keywords="codec codecs format formats container mkv mp4 hevc h265 av1 vvc dolby atmos truehd dts hdr dolby vision subtitles pgs drm widevine protocol rtsp ffmpeg mpv decoder hardware"
            collapsible
            defaultCollapsed
          >
            <MediaCompatibilityPanel />
          </SettingGroup>

          {/*
            The tally first, then the transcript: one says how many distinct
            things are wrong, the other what happened most recently. Folded:
            they are the first thing to ask for when something goes wrong and
            the last thing anyone reads otherwise.
          */}
          <SettingGroup
            title="Reports for troubleshooting"
            description="What to send with a bug report: startup times, recent playback, extension problems and the app’s log."
            keywords="diagnostics logs startup profile slow issues errors extension problems report playback sessions telemetry first frame stalls bug"
            collapsible
            defaultCollapsed
          >
            <StartupProfilePanel />
            <PlaybackTelemetryPanel />
            <ExtensionIssuesPanel />
            <DiagnosticsPanel />
          </SettingGroup>
        </>
      )}

      {page('shortcuts', <PlayerShortcutsPanel />)}

      {page(
        'about',
        <>
          <SettingGroup
            title="Support CloudStream"
            keywords="support donate donation donations contribute tip sponsor upi buy me a coffee money pay cs3"
          >
            <SupportSettings
              cardDismissed={supportCard.dismissed === true}
              onRestoreCard={supportCard.restore}
            />
          </SettingGroup>

          <SettingGroup
            title="About the developer"
            keywords="developer author contact email github profile repository collaboration business feedback questions"
          >
            <DeveloperPanel />
          </SettingGroup>

          <SettingGroup title="Updates" keywords="app update version release beta stable">
            <AppUpdateSettings />
          </SettingGroup>

          {/*
            Reachable from a packaged build, where the repository's LICENSE and
            THIRD-PARTY-NOTICES.md are not. GPL-3.0 §6 asks that whoever has the
            binary can find the source; a notice nobody can open does not do it.
          */}
          <SettingGroup
            title="Licences"
            keywords="about version licence license gpl open source third party notices"
          >
            <div id="settings-about">
              <AboutPanel />
            </div>
          </SettingGroup>
          <SettingGroup
            title="Disclaimer"
            description="Use at your own risk. Read this before you use the app."
            keywords="disclaimer terms liability responsibility risk warranty piracy legal sources content"
          >
            <div className="settings-disclaimer">
              <p>CloudStream 3 Desktop is provided “as is”, without warranty of any kind.</p>
              <ul>
                <li>It is a player and an engine. It hosts, stores and distributes no films, series or other content. Sources you add or enable are run by independent third parties, and this project does not vet or endorse them.</li>
                <li>Do not use it to access, copy or share content you have no legal right to. You are responsible for the sources you add and for the laws where you live.</li>
                <li>The developers and contributors are not liable for any loss, damage, claim or consequence of using the app or any source it connects to. You use it entirely at your own risk.</li>
                <li>This is an independent community project, not affiliated with CloudStream, Android, Google, Microsoft or any content provider named in the app.</li>
              </ul>
              <p>If you do not accept these terms, do not use, build or distribute this software.</p>
            </div>
          </SettingGroup>
        </>
      )}
        </div>
      </div>
    </div>
    </SettingsQueryProvider>
  );
};
