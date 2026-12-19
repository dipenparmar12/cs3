import React, { useCallback, useEffect, useState } from 'react';
import { useFlash } from '../utils/useFlash';
import {
  Plus, Trash2, Loader2, CheckCircle2, XCircle, RotateCcw, RefreshCw,
  Activity, ChevronDown, ChevronUp,
} from 'lucide-react';
import type {
  IndexerConfig, IndexerHealth, SourcePreferences,
} from '../types/torrent';
import { IndexerKind, Resolution } from '../types/torrent';
import { useReveal } from '../utils/ExperienceModeContext';
import { InfoHint } from './settings/InfoHint';
import { SettingGroup, SettingRow } from './settings/SettingRow';
import { useSettingsQuery } from './settings/SettingsLevelContext';
import { useSettingCollapse } from './settings/useSettingCollapse';
import { Button, Input, Select, Switch } from './ui';

/**
 * Settings → Sources.
 *
 * Two things live here because they are the two levers that decide whether the
 * app finds anything: *which* indexers are queried, and *how* results are
 * filtered. Both were previously only reachable by editing the datastore by
 * hand, which meant a user whose indexers were blocked had no way to recover.
 */

const RESOLUTION_OPTIONS: Array<{ value: Resolution; label: string }> = [
  { value: Resolution.UHD_4K, label: '4K (2160p)' },
  { value: Resolution.FHD, label: '1080p' },
  { value: Resolution.HD, label: '720p' },
  { value: Resolution.SD, label: '480p' },
  { value: Resolution.Unknown, label: 'No minimum' },
];

interface TestState {
  running: boolean;
  ok?: boolean;
  message?: string;
}

/**
 * Sites that failed on every test run this was checked against (timeouts, name
 * not resolved, HTTP 404) and are switched off. They are tucked behind "Show
 * hidden sites" rather than removed, so they come back with one click once a
 * site returns or the viewer's network allows it. A site the viewer switched on
 * is never hidden. EXT Torrents is deliberately not listed: it stays in view.
 */
const HIDDEN_BY_DEFAULT: ReadonlySet<string> = new Set([
  'nyaa', 'bitsearch', 'therarbg', 'comet', 'knightcrawler', 'yts', 'animetosho',
]);

export const SourceSettings: React.FC = () => {
  const technical = useReveal('technical');
  const [configs, setConfigs] = useState<IndexerConfig[]>([]);
  const [health, setHealth] = useState<IndexerHealth[]>([]);
  const [prefs, setPrefs] = useState<SourcePreferences | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const { message: status, flash: setStatus } = useFlash<string>(3500);

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('http://127.0.0.1:9117');
  const [newKey, setNewKey] = useState('');

  const [addonName, setAddonName] = useState('');
  const [addonUrl, setAddonUrl] = useState('');

  /**
   * The site list starts folded behind its summary and remembers being
   * opened. A search opens it, so a match inside it is never hidden.
   */
  const searching = useSettingsQuery() !== '';
  const [sitesCollapsed, toggleSites] = useSettingCollapse('torrent-site-list', true);

  const [torrentMirrors, setTorrentMirrors] = useState(true);
  const [showTorrentAttachment, setShowTorrentAttachment] = useState(false);
  useEffect(() => {
    void window.cloudstream
      ?.getSetting('torrent_http_metadata_cache', 'true')
      .then((value) => setTorrentMirrors(value !== 'false'));
    void window.cloudstream
      ?.getSetting('show_torrent_attachment', 'false')
      .then((value) => setShowTorrentAttachment(value === 'true'));
  }, []);

  // The engine reads this key per magnet rather than at construction, so
  // there is nothing to restart; the switch itself is the confirmation.
  const toggleTorrentMirrors = async (enabled: boolean) => {
    setTorrentMirrors(enabled);
    await window.cloudstream?.setSetting('torrent_http_metadata_cache', enabled);
  };

  const toggleTorrentAttachment = async (enabled: boolean) => {
    setShowTorrentAttachment(enabled);
    await window.cloudstream?.setSetting('show_torrent_attachment', enabled);
    window.dispatchEvent(
      new CustomEvent('cs3:settings-changed', {
        detail: { key: 'show_torrent_attachment', value: enabled },
      })
    );
  };

  const refresh = useCallback(async () => {
    if (!window.cloudstream) return;
    const [c, h, p] = await Promise.all([
      window.cloudstream.getIndexerConfigs(),
      window.cloudstream.getIndexerHealth(),
      window.cloudstream.getSourcePreferences(),
    ]);
    setConfigs(c);
    setHealth(h);
    setPrefs(p);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const flash = (message: string) => {
    setStatus(message);
  };

  const toggleIndexer = async (config: IndexerConfig) => {
    if (!window.cloudstream) return;
    const next = await window.cloudstream.saveIndexerConfig({
      ...config,
      enabled: !config.enabled,
    });
    setConfigs(next);
  };

  const testIndexer = async (config: IndexerConfig) => {
    if (!window.cloudstream) return;
    setTests((t) => ({ ...t, [config.id]: { running: true } }));
    const result = await window.cloudstream.testIndexer(config);
    setTests((t) => ({
      ...t,
      [config.id]: { running: false, ok: result.ok, message: result.message },
    }));
    refresh();
  };


  const [showHidden, setShowHidden] = useState(false);
  const isTucked = (c: IndexerConfig) => HIDDEN_BY_DEFAULT.has(c.id) && !c.enabled;
  const tuckedCount = configs.filter(isTucked).length;
  const shownConfigs = showHidden ? configs : configs.filter((c) => !isTucked(c));

  const [testingAll, setTestingAll] = useState(false);
  const [testingProgress, setTestingProgress] = useState<{ done: number; total: number } | null>(null);

  const enabledCount = configs.filter((c) => c.enabled).length;
  const allEnabled = shownConfigs.length > 0 && shownConfigs.every((c) => c.enabled);
  const noneEnabled = enabledCount === 0;

  const toggleAll = async (enabled: boolean) => {
    const api = window.cloudstream;
    if (!api || configs.length === 0) return;
    const shownIds = new Set(shownConfigs.map((c) => c.id));
    const next = configs.map((c) => (shownIds.has(c.id) ? { ...c, enabled } : c));
    setConfigs(next);
    if (api.saveIndexerConfigs) {
      await api.saveIndexerConfigs(next);
    } else {
      for (const c of next) {
        await api.saveIndexerConfig(c);
      }
    }
    flash(enabled ? `All ${configs.length} sites switched on.` : `All ${configs.length} sites switched off.`);
  };

  const testAllIndexers = async () => {
    const api = window.cloudstream;
    if (!api || shownConfigs.length === 0 || testingAll) return;
    setTestingAll(true);
    setTestingProgress({ done: 0, total: shownConfigs.length });

    setTests((prev) => {
      const next = { ...prev };
      for (const c of shownConfigs) {
        next[c.id] = { running: true };
      }
      return next;
    });

    let okCount = 0;
    let failCount = 0;
    let completed = 0;

    const queue = [...shownConfigs];
    const worker = async () => {
      while (queue.length > 0) {
        const config = queue.shift();
        if (!config) break;
        try {
          const result = await api.testIndexer(config);
          if (result.ok) okCount++;
          else failCount++;
          setTests((t) => ({
            ...t,
            [config.id]: { running: false, ok: result.ok, message: result.message },
          }));
        } catch (err) {
          failCount++;
          setTests((t) => ({
            ...t,
            [config.id]: {
              running: false,
              ok: false,
              message: (err as Error).message || 'Test failed',
            },
          }));
        }
        completed++;
        setTestingProgress({ done: completed, total: shownConfigs.length });
      }
    };

    // Every site is its own host, so they do not compete: three at a time made a
    // list with a dozen dead sites cost a dozen 20 s timeouts divided by three.
    const concurrency = Math.min(12, shownConfigs.length);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    setTestingAll(false);
    setTestingProgress(null);
    await refresh();

    if (failCount === 0) {
      flash(`All ${okCount} sites answered.`);
    } else {
      flash(`Tested ${completed} sites: ${okCount} answered, ${failCount} could not be reached.`);
    }
  };

  const removeIndexer = async (id: string) => {
    if (!window.cloudstream) return;
    setConfigs(await window.cloudstream.removeIndexerConfig(id));
    flash('Source removed.');
  };

  const addTorznab = async () => {
    if (!window.cloudstream || !newUrl.trim()) return;
    const id = `torznab-${Date.now()}`;
    const config: IndexerConfig = {
      id,
      name: newName.trim() || 'Jackett / Prowlarr',
      kind: IndexerKind.Torznab,
      enabled: true,
      baseUrl: newUrl.trim(),
      apiKey: newKey.trim(),
      indexerSlug: 'all',
    };
    setConfigs(await window.cloudstream.saveIndexerConfig(config));
    setNewName('');
    setNewKey('');
    flash('Source added. Testing it now.');
    testIndexer(config);
  };

  const addStremioAddon = async () => {
    if (!window.cloudstream || !addonUrl.trim()) return;
    const config: IndexerConfig = {
      id: `stremio-${Date.now()}`,
      name: addonName.trim() || 'Stremio addon',
      kind: IndexerKind.Stremio,
      enabled: true,
      // A manifest URL is what addon sites hand out; the adapter trims it.
      baseUrl: addonUrl.trim(),
    };
    setConfigs(await window.cloudstream.saveIndexerConfig(config));
    setAddonName('');
    setAddonUrl('');
    flash('Addon added. Testing it now.');
    testIndexer(config);
  };

  /** Built-ins cannot be removed, only disabled; user-added entries can be deleted. */
  const isUserAdded = (config: IndexerConfig) =>
    config.kind === IndexerKind.Torznab || config.kind === IndexerKind.Stremio;

  const updatePrefs = async (patch: Partial<SourcePreferences>) => {
    if (!window.cloudstream || !prefs) return;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await window.cloudstream.saveSourcePreferences(patch);
  };

  const healthFor = (id: string) => health.find((h) => h.id === id);

  return (
    <>
      {/*
        Quality first: it is the lever most people reach for here, and it
        applies to every source. The torrent sites are a list of twenty
        switches most viewers never touch, so they sit behind a summary.
      */}
      {prefs && (
        <SettingGroup
          title="Quality"
          description="Which torrent copies are offered, and which come first."
          keywords="quality filters resolution 4k 1080p seeders hdr h264 hevc cam screener"
          storageKey="sources-quality"
        >
          <SettingRow
            label="Preferred quality"
            description="Shown first when there is a choice."
            keywords="resolution preferred"
          >
            <Select
              size="compact"
              aria-label="Preferred quality"
              value={String(prefs.preferredResolution)}
              onChange={(e) => updatePrefs({ preferredResolution: Number(e.target.value) as Resolution })}
              options={RESOLUTION_OPTIONS.filter((o) => o.value > 0).map((o) => ({ value: String(o.value), label: o.label }))}
            />
          </SettingRow>

          <SettingRow
            label="Lowest quality allowed"
            description="Anything below this is hidden."
            keywords="minimum quality resolution"
          >
            <Select
              size="compact"
              aria-label="Lowest quality allowed"
              value={String(prefs.minResolution)}
              onChange={(e) => updatePrefs({ minResolution: Number(e.target.value) as Resolution })}
              options={RESOLUTION_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
            />
          </SettingRow>

          <SettingRow
            label="Hide cinema recordings"
            description="Copies filmed in a cinema (CAM, TS, screener). Usually unwatchable."
            keywords="cam ts screener rips low quality"
          >
            <Switch
              checked={prefs.excludeLowQualitySources}
              onChange={(checked) => updatePrefs({ excludeLowQualitySources: checked })}
              label="Hide cinema recordings"
            />
          </SettingRow>

          <SettingRow
            label="Prefer the most compatible format"
            description="Turn on if some videos will not play."
            keywords="prefer h264 hevc x265 codec compatibility"
            hint="Ranks H.264 releases above HEVC/x265, which some computers cannot decode."
          >
            <Switch
              checked={prefs.preferH264}
              onChange={(checked) => updatePrefs({ preferH264: checked })}
              label="Prefer the most compatible format"
            />
          </SettingRow>

          <SettingRow
            label="Searches finding nothing?"
            description="Removes the lowest quality, minimum seeders and cinema-recording filters."
            keywords="loosen filters widen reset empty no results"
          >
            <Button
              size="compact"
              icon={RotateCcw}
              onClick={async () => {
                await updatePrefs({
                  minSeeders: 0,
                  minResolution: Resolution.Unknown,
                  excludeLowQualitySources: false,
                });
                flash('Filters loosened. Search again.');
              }}
            >
              Loosen filters
            </Button>
          </SettingRow>

          <SettingRow
            label="Prefer HDR"
            level="advanced"
            description="Brighter, richer picture. Only useful on an HDR screen."
            keywords="hdr high dynamic range"
          >
            <Switch
              checked={prefs.preferHDR}
              onChange={(checked) => updatePrefs({ preferHDR: checked })}
              label="Prefer HDR"
            />
          </SettingRow>

          <SettingRow
            label="Minimum seeders"
            level="advanced"
            description="Hides torrents shared by fewer people than this. Few seeders means slow or stuck."
            keywords="seeders peers minimum"
          >
            <Input
              size="compact"
              type="number"
              min={0}
              className="settings__number"
              aria-label="Minimum seeders"
              value={prefs.minSeeders}
              onChange={(e) => updatePrefs({ minSeeders: Math.max(0, Number(e.target.value)) })}
            />
          </SettingRow>
        </SettingGroup>
      )}

      {/*
        Both explanations say the same thing; only one of them requires knowing
        what an indexer is or why a domain would rotate. The named sites and the
        Jackett/Prowlarr route stay in the technical version because that is who
        they are for.
      */}
      <SettingGroup
        title="Torrent sites"
        description="Searched when your extensions have nothing to play."
        keywords="places searched indexers torrent sites jackett prowlarr torznab stremio addon magnet"
        storageKey="sources-torrent-sites"
        hint={
          technical ? (
            <>
              Indexers are searched in parallel and their results are merged and deduplicated.
              The ones enabled by default answer on stable hosts and work on most networks;
              per-site indexers (1337x, BitSearch, TheRARBG, YTS, EZTV, Nyaa) rotate domains and
              are blocked by many ISPs, so they ship disabled — enable them if your connection is
              unfiltered. For full control, run <strong>Jackett</strong> or{' '}
              <strong>Prowlarr</strong> locally and add it below.
            </>
          ) : (
            <>Sites that are on work on most connections. Turn one on if searches come back empty.</>
          )
        }
      >
        <SettingRow
          label="Sites searched"
          description={
            configs.length === 0
              ? 'Reading the list…'
              : noneEnabled
                ? 'None are switched on, so only your extensions are searched.'
                : `${enabledCount} of ${shownConfigs.length} switched on.`
          }
          note={
            testingAll && testingProgress ? (
              <span className="indexer-toolbar__progress" aria-live="polite">
                <Loader2 className="spin" size={13} />
                Testing {testingProgress.done} of {testingProgress.total}…
              </span>
            ) : undefined
          }
          keywords="indexers list test check working blocked"
        >
          <Button
            size="compact"
            icon={Activity}
            loading={testingAll}
            onClick={testAllIndexers}
            disabled={configs.length === 0 || testingAll}
            title="Checks every site at once"
          >
            {testingAll ? 'Testing…' : 'Test all'}
          </Button>
          <Button
            size="compact"
            variant="ambient"
            aria-expanded={!sitesCollapsed}
            aria-controls="settings-torrent-site-list"
            icon={sitesCollapsed ? ChevronDown : ChevronUp}
            onClick={toggleSites}
          >
            {sitesCollapsed ? 'Show sites' : 'Hide sites'}
          </Button>
        </SettingRow>

        {!sitesCollapsed && (
          <div id="settings-torrent-site-list" className="indexer-panel">
            <div className="indexer-toolbar">
              <div className="indexer-toolbar__actions">
                <Button
                  size="compact"
                  variant="ambient"
                  onClick={() => toggleAll(true)}
                  disabled={configs.length === 0 || allEnabled}
                >
                  Turn all on
                </Button>
                <Button
                  size="compact"
                  variant="ambient"
                  onClick={() => toggleAll(false)}
                  disabled={configs.length === 0 || noneEnabled}
                >
                  Turn all off
                </Button>
                {tuckedCount > 0 && (
                  <Button
                    size="compact"
                    variant="ambient"
                    aria-pressed={showHidden}
                    onClick={() => setShowHidden((v) => !v)}
                    title="Sites that did not answer in testing and are switched off"
                  >
                    {showHidden ? 'Hide unreachable sites' : `Show ${tuckedCount} hidden sites`}
                  </Button>
                )}
                <Button size="compact" variant="ambient" icon={RefreshCw} onClick={refresh} title="Read the sites’ status again">
                  Refresh
                </Button>
              </div>
            </div>

            <ul className="indexer-list">
              {shownConfigs.map((config) => {
                const h = healthFor(config.id);
                const test = tests[config.id];
                return (
                  <li key={config.id} className="indexer-row">
                    <Switch
                      checked={config.enabled}
                      onChange={() => toggleIndexer(config)}
                      label={config.name}
                      stateLabel={null}
                    />
                    <div className="indexer-row__text">
                      <span className="indexer-row__name">
                        {config.name}
                        {config.kind === IndexerKind.Torznab && <span className="badge badge--muted">Torznab</span>}
                        {config.kind === IndexerKind.Stremio && (
                          <span className="badge badge--muted">Stremio addon</span>
                        )}
                      </span>
                      <span className="indexer-row__status">
                        {test?.running && (
                          <span className="muted">
                            <Loader2 className="spin" size={12} /> Testing…
                          </span>
                        )}
                        {!test?.running && test?.ok === true && (
                          <span className="health-strong">
                            <CheckCircle2 size={12} /> {test.message}
                          </span>
                        )}
                        {!test?.running && test?.ok === false && (
                          <span className="error-text">
                            <XCircle size={12} /> {test.message}
                          </span>
                        )}
                        {!test && h?.isCircuitOpen && (
                          <span className="error-text">Paused after repeated failures</span>
                        )}
                        {!test && !h?.isCircuitOpen && h?.lastError && (
                          <span className="muted">Last error: {h.lastError}</span>
                        )}
                        {!test && h?.lastOk && !h.lastError && (
                          <span className="muted">
                            Working · {h.lastResultCount ?? 0} results
                            {technical ? ` · ${h.lastLatencyMs ?? 0} ms` : ''}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="indexer-row__actions">
                      <Button size="compact" variant="ambient" onClick={() => testIndexer(config)}>
                        Test
                      </Button>
                      {isUserAdded(config) && (
                        <Button
                          size="compact"
                          variant="ambient"
                          iconOnly
                          icon={Trash2}
                          onClick={() => removeIndexer(config.id)}
                          aria-label={`Remove ${config.name}`}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {/*
              Folded away: both forms are for people who already run the thing
              they name, and two always-open forms were most of this section for
              everyone else.
            */}
            <details className="indexer-add-wrap" open={searching || undefined}>
              <summary>
                <Plus size={14} /> Add your own source
              </summary>
              <div className="indexer-add">
                <h4>
                  Jackett / Prowlarr
                  <InfoHint label="About Jackett and Prowlarr">
                    One entry reaches every indexer that instance is configured with, and inherits its
                    proxy and CAPTCHA handling.
                  </InfoHint>
                </h4>
                <div className="indexer-add__fields">
                  <Input size="compact" aria-label="Name (optional)" placeholder="Name (optional)" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  <Input size="compact" aria-label="Address" placeholder="http://127.0.0.1:9117" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} />
                  <Input size="compact" aria-label="API key" placeholder="API key" value={newKey} onChange={(e) => setNewKey(e.target.value)} />
                  <Button size="compact" icon={Plus} onClick={addTorznab} disabled={!newUrl.trim()}>
                    Add
                  </Button>
                </div>
              </div>

              <div className="indexer-add">
                <h4>
                  Stremio addon
                  <InfoHint label="About Stremio addons">
                    Any Stremio stream addon works — Torrentio with your own tracker selection,
                    Jackettio, Comet, a self-hosted MediaFusion, or one configured with a debrid
                    account. Paste the addon URL (the manifest URL is fine). Addons are looked up by
                    IMDb id, so they only answer for titles with catalogue metadata.
                  </InfoHint>
                </h4>
                <div className="indexer-add__fields">
                  <Input size="compact" aria-label="Addon name (optional)" placeholder="Name (optional)" value={addonName} onChange={(e) => setAddonName(e.target.value)} />
                  <Input
                    size="compact"
                    aria-label="Addon address"
                    placeholder="https://torrentio.strem.fun/providers=yts,eztv"
                    value={addonUrl}
                    onChange={(e) => setAddonUrl(e.target.value)}
                  />
                  <Button size="compact" icon={Plus} onClick={addStremioAddon} disabled={!addonUrl.trim()}>
                    Add
                  </Button>
                </div>
              </div>
            </details>
          </div>
        )}

        <SettingRow
          label="Open-torrent button in search"
          description="Adds a button to open .torrent files from the search bar."
          keywords="torrent file attachment button search bar paperclip"
        >
          <Switch
            checked={showTorrentAttachment}
            onChange={(checked) => void toggleTorrentAttachment(checked)}
            label="Open-torrent button in search"
          />
        </SettingRow>

        {/*
          The mirror switch is a setting rather than a config file because it
          is the one torrent behaviour that talks to a third party by name.
        */}
        <SettingRow
          label="Fetch torrent details from public mirrors"
          level="advanced"
          description="Usually saves 5–30 seconds before a torrent starts playing."
          keywords="itorrents btcache metadata magnet faster privacy"
          hint="Asks itorrents.org and btcache.me for a magnet's file list over HTTPS while the swarm is still being found. It sends them the infohash — the same identifier the DHT and every tracker already receive when you press Play. Turn it off to keep torrent activity to the BitTorrent network alone; startup is slower and nothing else changes."
        >
          <Switch
            checked={torrentMirrors}
            onChange={(checked) => void toggleTorrentMirrors(checked)}
            label="Fetch torrent details from public mirrors"
          />
        </SettingRow>
      </SettingGroup>

      {status && (
        <div className="settings__flash" role="status">
          {status}
        </div>
      )}
    </>
  );
};
