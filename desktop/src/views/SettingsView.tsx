import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import {
  AlertTriangle,
  Archive,
  Captions,
  Cpu,
  Crosshair,
  Download,
  EyeOff,
  FolderOpen,
  Globe,
  Globe2,
  HardDrive,
  Heart,
  Home,
  Info,
  Keyboard,
  Layers,
  List,
  Magnet,
  Play,
  RefreshCw,
  Scale,
  Search,
  SearchX,
  Shield,
  ShieldAlert,
  Sliders,
  Smartphone,
  Sparkles,
  UserRound,
  Wrench,
  Zap,
} from 'lucide-react';
import { InfoHint } from '../components/settings/InfoHint';
import { UnifiedComponentManager } from '../components/UnifiedComponentManager';
import { SourceSettings } from '../components/SourceSettings';
import { HomeSettings } from '../components/settings/HomeSettings';
import { SubtitleSettings } from '../components/settings/SubtitleSettings';
import { PrivacySettings } from '../components/settings/PrivacySettings';
import { PlayerSettings } from '../components/PlayerSettings';
import { ProviderRankingPanel } from '../components/settings/ProviderRankingPanel';
import { NetworkSettings } from '../components/NetworkSettings';
import { AdultContentSetting } from '../components/AdultContentSetting';
import { RegionSettings } from '../components/regions/RegionSettings';
import { SettingGroup, SettingRow, SettingsSection } from '../components/settings/SettingRow';
import { settingsLevelFor } from '../utils/experienceMode';
import { useExperienceMode, useSetExperienceMode } from '../utils/ExperienceModeContext';
import {
  SettingsLevelProvider,
  SettingsQueryProvider,
  type SettingsLevel,
} from '../components/settings/SettingsLevelContext';
import { useFlash } from '../utils/useFlash';
import { DiagnosticsPanel } from '../components/settings/DiagnosticsPanel';
import { StartupProfilePanel } from '../components/settings/StartupProfilePanel';
import { PlaybackTelemetryPanel } from '../components/settings/PlaybackTelemetryPanel';
import { CardStatusLegend } from '../components/settings/CardStatusLegend';
import { PlayerShortcutsPanel } from '../components/settings/PlayerShortcutsPanel';
import { ExtensionIssuesPanel } from '../components/settings/ExtensionIssuesPanel';
import { AboutPanel } from '../components/settings/AboutPanel';
import { AppUpdateSettings } from '../components/settings/AppUpdateSettings';
import { StoragePanel } from '../components/settings/StoragePanel';
import { BackupPanel } from '../components/settings/BackupPanel';
import { DeveloperPanel, SupportCard, SupportSettings } from '../components/settings/SupportPanels';
import { useSupportCardDismissed } from '../components/settings/useSupportCard';
import { Button, SearchInput, Select, Switch } from '../components/ui';

/**
 * `all` is a view, not a category.
 *
 * Every other tab answers one question and hides the rest, which is right for
 * changing a setting you already know the name of and wrong for the two other
 * things people do here: finding a setting they half-remember, and checking
 * what the app is currently configured to do. Both need one page. `all` renders
 * exactly the same groups the tabs do, in tab order, with a heading before each
 * — no second copy of any control, so the two views cannot disagree.
 */
type TabId =
  | 'all'
  | 'general'
  | 'player'
  | 'subtitles'
  | 'downloads'
  | 'privacy'
  | 'sources'
  | 'network'
  | 'storage'
  | 'components'
  | 'shortcuts'
  | 'advanced'
  | 'about';

interface SettingsViewProps {
  hasBinaries?: boolean;
  onOpenBinarySetup?: () => void;
  /** Which pane to open on, for a deep link from the application menu. */
  initialTab?: TabId;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ initialTab }) => {
  const [tab, setTab] = useState<TabId>(initialTab ?? 'general');

  /**
   * Simple by default, and remembered.
   *
   * The default matters more than the mechanism. Someone opening this screen
   * for the first time is being asked, implicitly, which of forty rows they are
   * supposed to have an opinion about — and the honest answer for most people
   * is about eight. Starting at Simple makes that the question; starting at
   * Everything makes it their problem.
   *
   * Stored in `localStorage` rather than the datastore because it is a property
   * of how this person reads a screen, not of how the app behaves, and it has
   * no business travelling in a backup to a machine somebody else uses.
   */
  /**
   * Derived from the app-wide mode rather than stored again here.
   *
   * This screen owned the switch first, under its own key. It is now one
   * question — "do you want to see how this is built" — asked once and answered
   * for the player, the source list and every error as well as for these rows.
   * Two stored values would have to agree about what technical means, and the
   * day they disagreed this screen and the player would be telling one person
   * two different things about the same preference.
   */
  const supportCard = useSupportCardDismissed();
  const mode = useExperienceMode();
  const setMode = useSetExperienceMode();
  const level: SettingsLevel = settingsLevelFor(mode);
  const changeLevel = (next: SettingsLevel) =>
    setMode(next === 'everything' ? 'developer' : 'standard');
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
  const [useLiveStreams, setUseLiveStreams] = useState(true);
  const [torrentMirrors, setTorrentMirrors] = useState(true);
  const [showTorrentAttachment, setShowTorrentAttachment] = useState(false);
  const { message: statusMessage, flash } = useFlash<string>(3000);
  const [missingComponentCount, setMissingComponentCount] = useState<number>(0);
  const [concurrency, setConcurrency] = useState<{
    value: number;
    min: number;
    max: number;
    def: number;
  } | null>(null);
  const [prefetchSources, setPrefetchSources] = useState(true);
  const [discoveryMode, setDiscoveryMode] = useState<'ranked' | 'all'>('all');

  useEffect(() => {
    void window.cloudstream?.getSetting?.('cs3_discovery_mode', 'all').then((value) => {
      setDiscoveryMode(value === 'ranked' ? 'ranked' : 'all');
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
    window.cloudstream
      ?.getSetting('use_live_streaming_sources', 'true')
      .then((value) => setUseLiveStreams(value !== 'false'));
    window.cloudstream
      ?.getSetting('torrent_http_metadata_cache', 'true')
      .then((value) => setTorrentMirrors(value !== 'false'));
    window.cloudstream
      ?.getSetting('show_torrent_attachment', 'false')
      .then((value) => setShowTorrentAttachment(value === 'true'));
    window.cloudstream?.getSearchConcurrency?.().then(setConcurrency);
    void checkComponentStatus();
  }, [checkComponentStatus]);


  const handleToggleLiveStreams = async (enabled: boolean) => {
    setUseLiveStreams(enabled);
    await window.cloudstream?.setSetting('use_live_streaming_sources', enabled);
    flash(enabled ? 'Live streaming sources enabled.' : 'Demo fallback mode active.');
  };

  const handleToggleTorrentMirrors = async (enabled: boolean) => {
    setTorrentMirrors(enabled);
    // The engine reads this key per magnet rather than at construction, so
    // there is nothing to restart and the confirmation can say so.
    await window.cloudstream?.setSetting('torrent_http_metadata_cache', enabled);
    flash(
      enabled
        ? 'Torrent details may be fetched from public mirrors.'
        : 'Torrent details will come from the swarm only.'
    );
  };

  const handleToggleTorrentAttachment = async (enabled: boolean) => {
    setShowTorrentAttachment(enabled);
    await window.cloudstream?.setSetting('show_torrent_attachment', enabled);
    window.dispatchEvent(
      new CustomEvent('cs3:settings-changed', {
        detail: { key: 'show_torrent_attachment', value: enabled },
      })
    );
    flash(
      enabled
        ? 'Torrent attachment button will appear when the search bar is empty.'
        : 'Torrent attachment button hidden from search bar.'
    );
  };

  useEffect(() => {
    void window.cloudstream?.getDeleteDownloadPreference().then((response) => {
      if (response?.ok) setDeletePreference(response.preference);
    });
    void window.cloudstream?.getDownloadConfirmPreference?.().then((response) => {
      if (response?.ok) setConfirmDownloads(response.preference);
    });
  }, []);

  const handleChangeConfirmPreference = async (preference: 'ask' | 'immediate') => {
    setConfirmDownloads(preference);
    await window.cloudstream?.setDownloadConfirmPreference?.(preference);
    flash(
      preference === 'ask'
        ? 'You will be shown what you are downloading before it starts.'
        : 'Downloads now start as soon as you press Download.'
    );
  };

  const handleChangeDeletePreference = async (
    preference: 'ask' | 'list-only' | 'list-and-file'
  ) => {
    setDeletePreference(preference);
    await window.cloudstream?.setDeleteDownloadPreference(preference);
    flash(
      preference === 'ask'
        ? 'You will be asked each time a download is deleted.'
        : preference === 'list-only'
          ? 'Deleting a download now removes it from the list and keeps the file.'
          : 'Deleting a download now removes it from the list and deletes the file.'
    );
  };

  const handleSelectDirectory = async (reset = false) => {
    const chosen = reset ? null : await window.cloudstream?.selectDirectory();
    if (!reset && !chosen) return;
    const answer = await window.cloudstream?.setDownloadDirectory?.(chosen ?? null);
    if (!answer) return;
    setDownloadDir(answer.directory);
    setDownloadDirIsDefault(reset);
    flash(answer.ok ? 'Download folder updated.' : `Could not use that folder: ${answer.error ?? 'not writable'}`);
  };

  const handleImportBackup = async () => {
    const selectedFile = await window.cloudstream?.selectDirectory();
    if (!selectedFile) return;
    const success = await window.cloudstream?.importBackup(selectedFile);
    flash(success ? 'Android backup imported.' : 'Could not import that backup.');
  };

  const handleConcurrency = async (value: number) => {
    const applied = await window.cloudstream?.setSearchConcurrency?.(value);
    if (applied) setConcurrency(applied);
  };

  /**
   * "Find a setting".
   *
   * A search spans every section, whatever tab is open: the point is to find a
   * setting without knowing which section it lives in. Rows and groups filter
   * themselves (`SettingRow`), whole panels declare their keywords
   * (`SettingsSection`), and the section headings are dropped while searching
   * because a heading over nothing reads as a failure to load.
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
  // left is decided inside each row, so this is the one place that sees all of it.
  useLayoutEffect(() => {
    setNothingFound(
      searching && !content.current?.querySelector('.setting-group, .settings-found')
    );
  }, [searching, query, level]);


  /** True on that tab, on the everything view, and for every section while searching. */
  const shows = (id: TabId) => searching || tab === id || tab === 'all';

  /*
   * Every page, in the order a viewer reaches for them: the everyday choices
   * first, then where content comes from, then the app's own housekeeping.
   * Each page carries one line saying what it is for; that line is the page's
   * heading, so nobody has to open a page to learn what is on it.
   */
  const pages: Array<{
    id: TabId;
    label: string;
    description: string;
    icon: React.ReactNode;
    badge?: React.ReactNode;
    /** Starts a captioned block in the side list. */
    caption?: string;
  }> = [
    {
      id: 'general',
      label: 'General',
      description: 'Search, the home screen and where your content comes from.',
      icon: <Sliders size={16} />,
    },
    {
      id: 'player',
      label: 'Playback',
      description: 'How videos play and which controls the player shows.',
      icon: <Play size={16} />,
    },
    {
      id: 'subtitles',
      label: 'Subtitles',
      description: 'How subtitles look while you watch.',
      icon: <Captions size={16} />,
    },
    {
      id: 'downloads',
      label: 'Downloads',
      description: 'Where downloads are saved and what happens when you start or remove one.',
      icon: <Download size={16} />,
    },
    {
      id: 'privacy',
      label: 'Privacy & safety',
      description: 'Incognito, adult content, and what the app keeps about you.',
      icon: <Shield size={16} />,
    },
    {
      id: 'sources',
      label: 'Sources',
      description: 'The torrent sites searched for you, and the quality you prefer.',
      icon: <Layers size={16} />,
      caption: 'Sources & connection',
    },
    {
      id: 'network',
      label: 'Connection',
      description: 'How the app reaches the internet, for when some sites will not load.',
      icon: <Globe size={16} />,
    },
    {
      id: 'storage',
      label: 'Storage & backup',
      description: 'Disk space the app uses, and a copy of your data to keep or move.',
      icon: <HardDrive size={16} />,
      caption: 'App',
    },
    {
      id: 'components',
      // What this page is for is checking the app has what it needs to play
      // and download, and installing it if not.
      label: 'Setup & repair',
      description: 'Check that everything needed to play and download is installed, and fix it if not.',
      icon: <Cpu size={16} />,
      badge:
        missingComponentCount > 0 ? (
          <span className="settings__nav-badge" title={`${missingComponentCount} missing`}>
            <AlertTriangle size={10} /> {missingComponentCount}
          </span>
        ) : undefined,
    },
    {
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      description: 'Keys you can press while a video is playing.',
      icon: <Keyboard size={16} />,
    },
    {
      id: 'advanced',
      label: 'Advanced',
      description: 'Technical details and tools for troubleshooting.',
      icon: <Wrench size={16} />,
    },
    {
      id: 'about',
      label: 'About',
      description: 'Version, updates, the people behind the app and how to support it.',
      icon: <Info size={16} />,
    },
  ];
  const pageFor = (id: TabId) => pages.find((page) => page.id === id);

  const open = (id: TabId) => {
    setQuery('');
    setTab(id);
    if (id === 'components') void checkComponentStatus();
  };

  /** The heading over a page, or over each section on the one-page view. */
  const sectionTitle = (id: TabId) => {
    if (searching) return null;
    const page = pageFor(id);
    if (!page) return null;
    if (tab === 'all') {
      return (
        <h3 className="settings__section" id={`settings-${id}`}>
          {page.label}
        </h3>
      );
    }
    return (
      <div className="settings__page-head">
        <h2>{page.label}</h2>
        <p>{page.description}</p>
      </div>
    );
  };

  return (
    <SettingsLevelProvider level={level}>
    <SettingsQueryProvider query={query.trim()}>
    <div className="settings">
      <header className="settings__head">
        <h2>Settings</h2>
      </header>

      <div className="settings__layout">
        {/*
          A column rather than a strip of tabs: a list down the side is the
          settings pattern every desktop app has taught people to read.
          Sticky, so it is there however far down a page goes.
        */}
        <nav className="settings__nav" aria-label="Settings sections">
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

          <div role="tablist" aria-orientation="vertical" className="settings__nav-list">
            {pages.map((entry) => (
              <React.Fragment key={entry.id}>
                {entry.caption && (
                  <div className="settings__nav-caption" role="presentation">
                    {entry.caption}
                  </div>
                )}
                <button
                  role="tab"
                  aria-selected={!searching && tab === entry.id}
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
            <div className="settings__nav-caption" role="presentation" />
            <button
              role="tab"
              aria-selected={!searching && tab === 'all'}
              className={`settings__nav-item${!searching && tab === 'all' ? ' settings__nav-item--on' : ''}`}
              onClick={() => open('all')}
            >
              <List size={16} />
              <span className="settings__nav-label">All settings on one page</span>
            </button>
          </div>

          {/*
            The level switch. It decides what the player, the source list and
            every error message say as well as which rows this screen shows, so
            it sits apart from the pages, quiet, with its meaning behind the ⓘ.
            Same stored value as Advanced → Show technical details.
          */}
          <div className="settings__nav-footer">
            <span className="settings__nav-footer-label">
              Technical details
              <InfoHint label="About technical details">
                {level === 'simple'
                  ? 'Off: the app shows what you are watching and hides how it got there. Every setting still applies. Turn this on to see diagnostics, source details and the technical settings.'
                  : 'On: diagnostics, provider and engine details, logs and the technical settings are shown everywhere in the app.'}
              </InfoHint>
            </span>
            <Switch
              checked={level === 'everything'}
              onChange={(checked) => changeLevel(checked ? 'everything' : 'simple')}
              label="Show technical details"
            />
          </div>
        </nav>

        <div className="settings__content" ref={content}>
      {searching ? (
        <p className="settings__find-note">
          Settings matching <strong>“{query.trim()}”</strong>
          {level === 'simple' ? ' (technical ones are hidden)' : ''}.
        </p>
      ) : null}
      {nothingFound ? (
        <div className="settings__find-empty">
          <SearchX size={20} />
          <span>Nothing matches “{query.trim()}”.</span>
          {level === 'simple' ? (
            <Button size="compact" onClick={() => changeLevel('everything')}>
              Search technical settings too
            </Button>
          ) : null}
        </div>
      ) : null}

      {statusMessage && (
        <div className="settings__flash" role="status">
          {statusMessage}
        </div>
      )}

      {/* Support first (requirement 105), on the screen Settings opens to, and
          one line tall. Hidden once dismissed; the same methods stay under About. */}
      {!searching && supportCard.dismissed === false && (tab === 'general' || tab === 'all') && (
        <SupportCard onDismiss={supportCard.dismiss} onShowMore={() => open('about')} />
      )}

      {shows('general') && (
        <>
          {sectionTitle('general')}
          <SettingGroup title="Search" icon={<Search size={16} />}>
            <SettingRow
              label="Find other copies"
              description="When something will not play, CloudStream looks for the same title on other sources."
              keywords="search mode discovery find more sources fallback sequential all providers"
              hint={
                <>
                  Best sources first asks them in ranked batches and stops once a verified copy is
                  found, which is usually much faster. Every source asks all of them, every time.
                  Nothing found this way starts playing by itself either way.
                </>
              }
            >
              <Select
                size="compact"
                aria-label="Find other copies"
                value={discoveryMode}
                onChange={(event) => {
                  const next = event.target.value === 'all' ? 'all' : 'ranked';
                  setDiscoveryMode(next);
                  void window.cloudstream?.setSetting?.('cs3_discovery_mode', next);
                }}
                options={[
                  { value: 'ranked', label: 'Best sources first' },
                  { value: 'all', label: 'Every source' },
                ]}
              />
            </SettingRow>

            {/*
              Opt-out rather than opt-in: the default is what makes Play feel
              instant. It is offered because opening a detail page is not a
              commitment to watch, and a metered connection should not pay for it.
            */}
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
              label="Providers searched at once"
              level="advanced"
              description="How many extension providers one search asks at the same time."
              hint={
                <>
                  Raising this past your processor’s core count mostly moves the queue rather than
                  removing it; lowering it helps on a slow connection, where many simultaneous
                  scrapes compete for the same bandwidth. Default is {concurrency?.def ?? 8}.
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
                    aria-label="Providers searched at once"
                  />
                  <span>{concurrency.value}</span>
                </div>
              )}
            </SettingRow>
          </SettingGroup>

          <SettingGroup
            title="Home screen"
            icon={<Home size={16} />}
            keywords="home catalogue catalog rows trending cinemeta anime anilist"
          >
            <HomeSettings />
          </SettingGroup>

          <SettingGroup
            title="Regions"
            icon={<Globe2 size={16} />}
            description="Where your films and shows come from. CloudStream sets up matching sources for each region you pick."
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
            icon={<Sparkles size={16} />}
            description="What the small labels on posters mean."
            keywords="badge poster card visited watched failed downloaded marks legend"
            collapsible
            defaultCollapsed
          >
            <CardStatusLegend />
          </SettingGroup>
        </>
      )}

      {shows('player') && (
        <>
          {sectionTitle('player')}
          <PlayerSettings />
        </>
      )}

      {shows('subtitles') && (
        <>
          {sectionTitle('subtitles')}
          <SubtitleSettings />
        </>
      )}

      {shows('downloads') && (
        <>
          {sectionTitle('downloads')}
          <SettingGroup title="Where downloads go" icon={<FolderOpen size={16} />}>
            <SettingRow
              label="Download folder"
              note={downloadDir}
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
          </SettingGroup>

          <SettingGroup title="Downloading" icon={<Download size={16} />}>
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
          </SettingGroup>

          <SettingGroup title="Download tools" icon={<Zap size={16} />} level="advanced">
            <SettingRow
              label="aria2c and yt-dlp"
              level="advanced"
              description="The programs that do the downloading. Installed and repaired under Setup & repair."
              hint={
                <>
                  <strong>aria2c</strong> is a multi-connection downloader; <strong>yt-dlp</strong> is
                  used when a source needs extracting first. Both are portable copies kept in the
                  app’s own folder.
                </>
              }
            >
              <Button size="compact" icon={Cpu} onClick={() => open('components')}>
                Open Setup &amp; repair
              </Button>
            </SettingRow>
          </SettingGroup>
        </>
      )}

      {shows('privacy') && (
        <>
          {sectionTitle('privacy')}
          <PrivacySettings
            adultContent={
              <SettingsSection keywords="adult nsfw 18 content mature hide show blur">
                <SettingGroup
                  title="Adult content"
                  icon={<EyeOff size={16} />}
                  description="Whether 18+ titles and extensions are offered, and how their artwork is shown."
                  keywords="adult nsfw 18 content mature hide show blur"
                >
                  <AdultContentSetting />
                </SettingGroup>
              </SettingsSection>
            }
          />
        </>
      )}

      {shows('sources') && (
        <>
          {sectionTitle('sources')}
          <SettingsSection keywords="sources indexers torrent torrents jackett prowlarr torznab stremio addon quality resolution 4k 1080p seeders filters hdr h264 hevc cam screener">
            <SourceSettings />
          </SettingsSection>
          {/* Which providers are worth asking, measured rather than assumed. */}
          <SettingsSection keywords="ranking rank providers score recommendations privacy analytics measurements pin never">
            <ProviderRankingPanel />
          </SettingsSection>
        </>
      )}

      {shows('network') && (
        <>
          {sectionTitle('network')}
          <SettingsSection keywords="connection network internet dns doh secure blocked isp resolver test reachable cloudflare google quad9">
            <NetworkSettings />
          </SettingsSection>

          {/*
            The mirror switch is here rather than in a config file because it
            is the one torrent behaviour that talks to a third party by name.
          */}
          <SettingGroup title="Torrents" icon={<Magnet size={16} />}>
            <SettingRow
              label="Open-torrent button in search"
              description="Adds a paperclip to the empty search bar for opening .torrent files. Dragging a file onto the window always works."
              keywords="torrent file attachment button search bar paperclip"
            >
              <Switch
                checked={showTorrentAttachment}
                onChange={(checked) => handleToggleTorrentAttachment(checked)}
                label="Open-torrent button in search"
              />
            </SettingRow>

            <SettingRow
              label="Fetch torrent details from public mirrors"
              level="advanced"
              description="Usually saves 5–30 seconds before a torrent starts playing."
              hint="Asks itorrents.org and btcache.me for a magnet's file list over HTTPS while the swarm is still being found. It sends them the infohash — the same identifier the DHT and every tracker already receive when you press Play. Turn it off to keep torrent activity to the BitTorrent network alone; startup is slower and nothing else changes."
            >
              <Switch
                checked={torrentMirrors}
                onChange={(checked) => handleToggleTorrentMirrors(checked)}
                label="Fetch torrent details from public mirrors"
              />
            </SettingRow>
          </SettingGroup>
        </>
      )}

      {shows('storage') && (
        <>
          {sectionTitle('storage')}
          <SettingGroup
            title="Storage"
            icon={<HardDrive size={16} />}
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
            icon={<Archive size={16} />}
            keywords="backup restore export import move machine file"
          >
            <BackupPanel />
          </SettingGroup>

          <SettingGroup title="Moving from the Android app" icon={<Smartphone size={16} />}>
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

      {shows('components') && (
        <>
          {sectionTitle('components')}
          <SettingsSection keywords="setup repair components install missing ffmpeg ffprobe mpv aria2 aria2c yt-dlp java runtime engine binaries">
            <UnifiedComponentManager />
          </SettingsSection>
        </>
      )}

      {shows('shortcuts') && (
        <>
          {sectionTitle('shortcuts')}
          <SettingsSection keywords="keyboard shortcuts keys hotkeys controls player space seek volume mute subtitles speed fullscreen episodes jump">
            <PlayerShortcutsPanel />
          </SettingsSection>
        </>
      )}

      {shows('advanced') && (
        <>
          {sectionTitle('advanced')}

          {/*
            The one group on this page that is deliberately basic: it is how a
            viewer turns technical details on, and a switch whose explanation is
            hidden until it is already on is not one anybody can decide about.
            Same stored value as the switch at the foot of the side list.
          */}
          <SettingGroup title="Technical details" icon={<Wrench size={16} />}>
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
          </SettingGroup>

          {/*
            The tally first, then the transcript: one says how many distinct
            things are wrong, the other what happened most recently. Shown only
            with technical details on: they are transcripts of the app's
            internals, and the first thing to ask for when something goes wrong.
          */}
          {level === 'everything' && (
            <SettingsSection keywords="diagnostics logs startup profile slow issues errors extension problems report playback sessions telemetry first frame stalls">
              <StartupProfilePanel />
              <PlaybackTelemetryPanel />
              <ExtensionIssuesPanel />
              <DiagnosticsPanel />
            </SettingsSection>
          )}

          <SettingGroup title="For developers" icon={<ShieldAlert size={16} />} level="advanced">
            <SettingRow
              label="Live streaming sources"
              description="Off replaces real sources with offline demo streams."
              hint="For developing without hitting third-party sites. Leave this on unless you are working on the app itself."
            >
              <Switch
                checked={useLiveStreams}
                onChange={(checked) => handleToggleLiveStreams(checked)}
                label="Live streaming sources"
              />
            </SettingRow>
          </SettingGroup>
        </>
      )}

      {shows('about') && (
        <>
          {sectionTitle('about')}
          <SettingGroup
            title="Support CloudStream"
            icon={<Heart size={16} />}
            keywords="support donate donation donations contribute tip sponsor upi buy me a coffee money pay cs3"
          >
            <SupportSettings
              cardDismissed={supportCard.dismissed === true}
              onRestoreCard={supportCard.restore}
            />
          </SettingGroup>

          <SettingGroup
            title="About the developer"
            icon={<UserRound size={16} />}
            keywords="developer author contact email github profile repository collaboration business feedback questions"
          >
            <DeveloperPanel />
          </SettingGroup>

          <SettingGroup title="Updates" icon={<RefreshCw size={16} />} keywords="app update version release beta stable">
            <AppUpdateSettings />
          </SettingGroup>

          {/*
            Reachable from a packaged build, where the repository's LICENSE and
            THIRD-PARTY-NOTICES.md are not. GPL-3.0 §6 asks that whoever has the
            binary can find the source; a notice nobody can open does not do it.
          */}
          <SettingGroup
            title="Licences"
            icon={<Scale size={16} />}
            keywords="about version licence license gpl open source third party notices"
          >
            <div id="settings-about">
              <AboutPanel />
            </div>
          </SettingGroup>
        </>
      )}
        </div>
      </div>
    </div>
    </SettingsQueryProvider>
    </SettingsLevelProvider>
  );
};
