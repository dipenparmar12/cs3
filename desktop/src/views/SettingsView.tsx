import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Crosshair,
  MoreHorizontal,
  SearchX,
} from 'lucide-react';
import { UnifiedComponentManager } from '../components/UnifiedComponentManager';
import { SourceSettings } from '../components/SourceSettings';
import { HomeSettings } from '../components/settings/HomeSettings';
import { ProviderRankingPanel } from '../components/settings/ProviderRankingPanel';
import { NetworkSettings } from '../components/NetworkSettings';
import { RegionsSetting } from '../components/regions/RegionSettings';
import { LiveBetaSetting } from '../components/live/LiveBeta';
import { SourceSearchSettings } from '../components/settings/SourceSearchSettings';
import { SettingFold, SettingGroup, SettingRow } from '../components/settings/SettingRow';
import {
  QuickSettingsPageContent,
  SETTINGS_PAGES,
  type SettingsPageId,
  type SettingsPageInfo,
} from '../components/settings/settingsPages';
import { useExperienceMode, useSetExperienceMode } from '../utils/ExperienceModeContext';
import { SettingsQueryProvider } from '../components/settings/SettingsLevelContext';
import { CHANGED_QUERY } from '../components/settings/settingsSearch';
import { useSettingCollapse } from '../components/settings/useSettingCollapse';
import { useFlash } from '../utils/useFlash';
import { tabAfterKey } from '../utils/tabKeys';
import { DiagnosticsPanel } from '../components/settings/DiagnosticsPanel';
import { StartupProfilePanel } from '../components/settings/StartupProfilePanel';
import { PlaybackTelemetryPanel } from '../components/settings/PlaybackTelemetryPanel';
import { MediaCompatibilityPanel } from '../components/settings/MediaCompatibilityPanel';
import { CardStatusLegend } from '../components/settings/CardStatusLegend';
import { PlayerShortcutsFold, PlayerShortcutsPanel } from '../components/settings/PlayerShortcutsPanel';
import { ExtensionIssuesPanel } from '../components/settings/ExtensionIssuesPanel';
import { AboutPanel } from '../components/settings/AboutPanel';
import { AppUpdateSettings } from '../components/settings/AppUpdateSettings';
import { StoragePanel } from '../components/settings/StoragePanel';
import { DataCareRows } from '../components/backup/DataCareRows';
import { DeveloperPanel, SupportCard, SupportSettings } from '../components/settings/SupportPanels';
import { useSupportCardDismissed } from '../components/settings/useSupportCard';
import { Button, Menu, SearchInput, Select, Switch } from '../components/ui';
import { DEFAULT_DOWNLOAD_CONCURRENCY, DOWNLOAD_CONCURRENCY_OPTIONS } from '../../electron/download/concurrency';

/**
 * The settings pages, in the order a viewer reaches for them.
 *
 * Organised around what someone is trying to do, not around how the app is
 * built: what Home shows, how videos play, where downloads go, where videos
 * come from, what the app keeps, and — in one place — everything for when
 * something is wrong (missing parts, sites that will not load, the reports a
 * bug needs). Connection and Advanced used to be pages of their own; both were
 * only ever opened because something was broken, so they live in Help.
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
  /** Parts of the app that need setting up, as the sidebar counts them. */
  missingComponentCount?: number;
  /** Which pane to open on, for a deep link from the application menu. */
  initialTab?: TabId;
}

/** A page's name and purpose (`settingsPages.tsx`), plus anything live it shows. */
interface Page extends SettingsPageInfo {
  badge?: React.ReactNode;
}

const Disclaimer: React.FC = () => (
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
);

/** The nearest ancestor that scrolls: the app's viewport, or a dialog body. */
function scrollerOf(node: HTMLElement | null): HTMLElement | null {
  for (let at = node?.parentElement ?? null; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ initialTab, missingComponentCount = 0 }) => {
  const [tab, setTab] = useState<TabId>(initialTab ?? 'all');
  const supportCard = useSupportCardDismissed();
  /**
   * The app-wide "Show technical details" switch. It no longer decides which
   * settings exist on this screen — every setting is always reachable, the
   * fine-tuning ones under each group's More options (`settingsLevel.ts`). It
   * still decides what the player, the source lists and every error message
   * say, so it lives in Help, beside the reports it is for.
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
  useEffect(() => {
    void window.cloudstream
      ?.getSetting('use_live_streaming_sources', 'true')
      .then((value) => setUseLiveStreams(value !== 'false'));
  }, []);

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
  const changeLiveStreams = (on: boolean) => {
    setUseLiveStreams(on);
    void window.cloudstream?.setSetting('use_live_streaming_sources', on);
  };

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



  /**
   * "Find a setting".
   *
   * A search spans every page, whatever page is open: the point is to find a
   * setting without knowing where it lives. Rows and groups filter themselves
   * (`SettingRow`, `SettingFold`), and every page's matches sit under that page's name with a way to open it,
   * so a result also teaches where the setting lives.
   */
  const [typed, setTyped] = useState('');
  // "Only what I changed" is a search too, with the field left empty.
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
  const [changedCount, setChangedCount] = useState(0);
  const [unexplained, toggleExplained] = useSettingCollapse('explanations', true);
  const query = onlyChanged ? CHANGED_QUERY : typed.trim();
  const searching = query !== '';
  const setQuery = (next: string) => {
    setTyped(next);
    setOnlyChanged(false);
    setResettingAll(false);
  };
  const showChanged = (reset: boolean) => {
    setTyped('');
    setOnlyChanged(true);
    setResettingAll(reset);
  };
  /** Every setting on the page by its own Reset, so what is listed is what is reset. */
  const resetAll = async () => {
    for (const button of content.current?.querySelectorAll<HTMLButtonElement>('.setting-row__reset') ?? []) {
      button.click();
      // A setting saved together with others reads what the last one left.
      await new Promise((done) => setTimeout(done));
    }
    setResettingAll(false);
    flash('Every setting is back to its default.');
  };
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
    const check = () => {
      setNothingFound(
        searching &&
          !root?.querySelector('.setting-row, .setting-group[data-matched]')
      );
      setChangedCount(root?.querySelectorAll('.setting-row__reset').length ?? 0);
    };
    check();
    if (!searching || !root) return undefined;
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [searching, query]);

  /** All settings, read rather than searched: reference pages show as one line each. */
  const overview = tab === 'all' && !searching;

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
  const tabs: Array<Pick<Page, 'label' | 'badge'> & { id: TabId }> = [
    { id: 'all', label: 'All settings' },
    ...pages,
  ];

  const open = (id: TabId) => {
    setQuery('');
    setTab(id);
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
    // The tab already says it; a screen reader still gets page, group in order.
    return <h2 className="sr-only">{page.label}</h2>;
  };

  /** One page's content, wrapped so a search can drop a page with no matches. */
  const page = (id: Exclude<TabId, 'all'>, children: React.ReactNode) =>
    shows(id) ? (
      <section className="settings__page" data-page={id} aria-label={pageFor(id)?.label}>
        {pageHeading(id)}
        <div className="settings__groups">{children}</div>
      </section>
    ) : null;

  return (
    <SettingsQueryProvider query={query} explain={!unexplained}>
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
            value={typed}
            onChange={setQuery}
          />
          <Menu
            label="Settings options"
            items={[
              { label: 'Only what I changed', onSelect: () => showChanged(false) },
              { label: 'Explain every setting', checked: !unexplained, onSelect: toggleExplained },
              { label: 'Reset everything…', separatorBefore: true, onSelect: () => showChanged(true) },
            ]}
            trigger={(props) => (
              <Button {...props} size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label="Settings options" />
            )}
          />

          <div
            role="tablist"
            aria-label="Settings pages"
            className="settings__nav-list"
            onKeyDown={onTabKey}
          >
            {tabs.map((entry) => (
              <React.Fragment key={entry.id}>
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
      {onlyChanged ? (
        <div className="settings__changed" role="status">
          <span>
            <strong>
              {changedCount === 0
                ? 'Nothing changed: every setting is at its default.'
                : resettingAll
                  ? `Reset ${changedCount === 1 ? 'this setting' : `these ${changedCount} settings`}?`
                  : `Only what I changed: ${changedCount} ${changedCount === 1 ? 'setting' : 'settings'}`}
            </strong>{' '}
            {resettingAll && changedCount > 0 && 'Your library, history and extensions stay as they are.'}
          </span>
          {resettingAll && changedCount > 0 && (
            <Button size="compact" variant="destructive" onClick={() => void resetAll()}>
              Reset all
            </Button>
          )}
          <Button size="compact" onClick={() => setQuery('')}>
            {resettingAll && changedCount > 0 ? 'Cancel' : 'Show all'}
          </Button>
        </div>
      ) : searching ? (
        <p className="settings__find-note" role="status">
          {nothingFound ? null : (
            <>
              Settings matching <strong>“{query}”</strong>, by page.
            </>
          )}
        </p>
      ) : null}
      {nothingFound && !onlyChanged ? (
        <div className="settings__find-empty" role="status">
          <SearchX size={22} aria-hidden />
          <strong>Nothing matches “{query}”.</strong>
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
            title="Home"
            keywords="home screen catalogue catalog rows trending banner surprise random cinemeta anime anilist continue watching"
          >
            <HomeSettings />
            <RegionsSetting />
            {/* Also carries the only control over the visit ledger, the one
                list this app keeps of what somebody has looked at. */}
            <SettingFold
              label="Marks on posters"
              description="What the small labels on posters mean."
              keywords="badge poster card visited watched failed downloaded marks legend label"
            >
              <CardStatusLegend />
            </SettingFold>
          </SettingGroup>
          <LiveBetaSetting />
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
            onReset={!downloadDirIsDefault && (() => void handleSelectDirectory(true))}
            description={downloadDirIsDefault ? 'Where new downloads are saved. This is the default folder.' : 'Where new downloads are saved.'}
            note={downloadDir || undefined}
            keywords="downloads folder location path directory save open"
            hint="Existing downloads stay where they are; this only affects new ones."
          >
            <Button
              size="compact"
              variant="ambient"
              onClick={() => void window.cloudstream?.openStorageLocation?.('downloads')}
            >
              Open
            </Button>
            <Button size="compact" onClick={() => void handleSelectDirectory()}>
              Change…
            </Button>
          </SettingRow>

          <SettingRow
            label="When you press Download"
            onReset={confirmDownloads !== 'immediate' && (() => void handleChangeConfirmPreference('immediate'))}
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
            onReset={downloadsAtOnce !== null && downloadsAtOnce !== DEFAULT_DOWNLOAD_CONCURRENCY && (() => void handleChangeDownloadsAtOnce(DEFAULT_DOWNLOAD_CONCURRENCY))}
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
            onReset={deletePreference !== 'ask' && (() => void handleChangeDeletePreference('ask'))}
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
            description="The two programs that do the downloading. Checked and installed in Help."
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
              Open Help
            </Button>
          </SettingRow>
        </SettingGroup>
      )}

      {page(
        'sources',
        <>
          <SourceSearchSettings />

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
            title="Back up, restore and reset"
            keywords="backup restore export import move machine file reset factory fresh start over"
          >
            <DataCareRows />
            <SettingRow
              label="Import an Android backup"
              description="Brings over watch history, bookmarks and settings from CloudStream on your phone."
              keywords="android migration moving from the android app migrate import phone txt"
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
          <UnifiedComponentManager />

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
              onReset={mode === 'developer' && (() => setMode('standard'))}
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
              onReset={!useLiveStreams && (() => changeLiveStreams(true))}
              level="advanced"
              description="Off replaces every real source with offline demo videos."
              keywords="demo offline developers testing"
              hint="For working on the app without reaching third-party sites. Leave this on unless you are developing CloudStream itself."
            >
              <Switch
                checked={useLiveStreams}
                onChange={changeLiveStreams}
                label="Live streaming sources"
              />
            </SettingRow>

            {/*
              Closed, so ffmpeg and mpv are only asked when someone opens it.
              The answer is cached in the main process until either binary
              changes, so opening it again is instant.
            */}
            <SettingFold
              label="Media compatibility"
              description="Which file types, codecs, subtitles and streaming formats CloudStream can play on this computer, and what is missing."
              keywords="codec codecs format formats container mkv mp4 hevc h265 av1 vvc dolby atmos truehd dts hdr dolby vision subtitles pgs drm widevine protocol rtsp ffmpeg mpv decoder hardware"
            >
              <MediaCompatibilityPanel />
            </SettingFold>

            {/*
              The tally first, then the transcript: one says how many distinct
              things are wrong, the other what happened most recently. Folded:
              they are the first thing to ask for when something goes wrong and
              the last thing anyone reads otherwise.
            */}
            <SettingFold
              label="Reports for troubleshooting"
              description="What to send with a bug report: startup times, recent playback, extension problems and the app’s log."
              keywords="diagnostics logs startup profile slow issues errors extension problems report playback sessions telemetry first frame stalls bug"
            >
              <StartupProfilePanel />
              <PlaybackTelemetryPanel />
              <ExtensionIssuesPanel />
              <DiagnosticsPanel />
            </SettingFold>
          </SettingGroup>
        </>
      )}

      {page(
        'shortcuts',
        overview ? (
          <SettingGroup title="Shortcuts" hideTitle>
            <PlayerShortcutsFold />
          </SettingGroup>
        ) : (
          <PlayerShortcutsPanel />
        )
      )}

      {page(
        'about',
        overview ? (
          <SettingGroup title="About" hideTitle>
            <AppUpdateSettings brief />
            <SettingFold label="Support CloudStream">
              <SupportSettings
                cardDismissed={supportCard.dismissed === true}
                onRestoreCard={supportCard.restore}
              />
            </SettingFold>
            <SettingFold label="About the developer">
              <DeveloperPanel />
            </SettingFold>
            <SettingFold label="Licences and disclaimer">
              <AboutPanel />
              <Disclaimer />
            </SettingFold>
          </SettingGroup>
        ) : (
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
            <AboutPanel />
          </SettingGroup>
          <SettingGroup
            title="Disclaimer"
            description="Use at your own risk. Read this before you use the app."
            keywords="disclaimer terms liability responsibility risk warranty piracy legal sources content"
          >
            <Disclaimer />
          </SettingGroup>
        </>
        )
      )}
        </div>
      </div>
    </div>
    </SettingsQueryProvider>
  );
};
