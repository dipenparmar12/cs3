import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, Globe, RotateCcw, XCircle,
} from 'lucide-react';
import { InfoHint } from './settings/InfoHint';
import { Button } from './ui';

/**
 * DNS settings, written for someone who does not know what DNS is.
 *
 * This exists because of one specific, very common failure: an ISP that blocks
 * torrent-site lookups makes every indexer fail at once, and the app has no way
 * to tell that apart from being offline. The test button is the important half
 * — it names which hosts are unreachable, which is what turns "nothing works"
 * into a diagnosis someone can act on.
 *
 * The technical framing stays out of the primary copy. "Private DNS" and a list
 * of provider names is what a viewer can decide about; DoH URI templates are in
 * the details line for the people who want them.
 */

type DnsMode = 'system' | 'automatic' | 'secure';

interface DnsPreset {
  id: string;
  name: string;
  description: string;
  servers: string[];
  /** Blocks some domains as well as resolving; shown apart from the rest. */
  filtered?: boolean;
}

interface Settings {
  dnsMode: DnsMode;
  dnsServers: string[];
}

interface TestResult {
  name: string;
  /** `indexer` rows come from the user's own source configuration. */
  kind: 'catalogue' | 'indexer';
  /** False for an indexer switched off in Settings → Sources. */
  enabled: boolean;
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
}

export const NetworkSettings: React.FC = () => {
  const [settings, setSettings] = useState<Settings>({ dnsMode: 'system', dnsServers: [] });
  const [presets, setPresets] = useState<DnsPreset[]>([]);
  const [testing, setTesting] = useState(false);
  const [results, setResults] = useState<TestResult[] | null>(null);
  const [custom, setCustom] = useState('');

  useEffect(() => {
    window.cloudstream?.getNetworkSettings?.().then((response) => {
      setSettings(response.settings);
      setPresets(response.presets);
      // Only shown as "custom" when it is not one of the named presets.
      const known = response.presets.some(
        (preset) => preset.servers[0] === response.settings.dnsServers[0]
      );
      if (!known && response.settings.dnsServers[0]) setCustom(response.settings.dnsServers[0]);
    });
  }, []);

  const save = useCallback(async (next: Partial<Settings>) => {
    const applied = await window.cloudstream?.setNetworkSettings?.(next);
    if (applied) setSettings(applied);
    // The previous verdict describes the old resolver, so it stops being true
    // the moment the resolver changes.
    setResults(null);
  }, []);

  const runTest = async () => {
    setTesting(true);
    try {
      const response = await window.cloudstream?.testNetwork?.();
      setResults(response?.results ?? []);
    } finally {
      setTesting(false);
    }
  };

  const activeServer = settings.dnsServers[0] ?? '';
  const usingPrivate = settings.dnsMode !== 'system';
  const blocked = results?.filter((r) => !r.ok) ?? [];


  return (
    <section className="setting-group">
      <header className="setting-group__header">
        <h3 className="setting-group__head">
          <span className="setting-group__icon">
            <Globe size={16} />
          </span>
          <span>Blocked sites</span>
          <InfoHint label="About the connection settings">
            This changes who turns website names into addresses (DNS). Encrypted lookups through
            Cloudflare or Google get past most internet-provider blocks. Test first to see whether
            that is the problem.
          </InfoHint>
        </h3>
        <p className="setting-group__description">
          If searches keep finding nothing, your internet provider may be blocking the sites
          CloudStream looks in. Switching to a private lookup service usually fixes it.
        </p>
      </header>
      <div className="setting-group__body netset">
        <div className="setting-row">
          <div className="setting-row__label">
            <span className="setting-row__title">Check the connection</span>
            <span className="setting-row__description">
              Tries every site CloudStream uses and shows which ones cannot be reached.
            </span>
          </div>
          <div className="setting-row__control">
            <Button size="compact" icon={CheckCircle2} loading={testing} onClick={runTest} disabled={testing}>
              {testing ? 'Testing…' : 'Test'}
            </Button>
          </div>
        </div>
          {results && (
        <div className={`netset__verdict${blocked.length > 0 ? ' netset__verdict--bad' : ''}`}>
          {blocked.length === 0 ? (
            <p>
              <CheckCircle2 size={14} /> All {results.length} sites reachable. DNS is not your
              problem.
            </p>
          ) : (
            <p>
              <AlertTriangle size={14} /> {blocked.length} of {results.length} sites could not be
              reached
              {!usingPrivate && ' — try turning on private DNS below'}.
            </p>
          )}

          {/* Unreachable first: a list of green ticks buries the one red line
              that is the entire reason someone opened this. */}
          <ul className="netset__results">
            {[...results]
              .sort((a, b) => Number(a.ok) - Number(b.ok))
              .map((result) => (
                <li key={result.name}>
                  {result.ok ? (
                    <CheckCircle2 size={12} className="netset__ok" />
                  ) : (
                    <XCircle size={12} className="netset__bad" />
                  )}
                  <span className="netset__host">
                    {result.name}
                    {result.kind === 'indexer' && !result.enabled && (
                      <span className="netset__off" title="Switched off in Settings → Sources">
                        off
                      </span>
                    )}
                  </span>
                  <span className="netset__detail">
                    {result.ok ? `${result.status} · ${result.latencyMs} ms` : result.error}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}

      <div className="netset__choices">
        <button
          className={`netset__choice${!usingPrivate ? ' netset__choice--on' : ''}`}
          onClick={() => save({ dnsMode: 'system' })}
        >
          <span className="netset__radio">{!usingPrivate && <Check size={11} strokeWidth={3} />}</span>
          <span>
            <strong>Use my system settings</strong>
            <em>Whatever Windows is already configured to use. The default.</em>
          </span>
        </button>

        {presets
          .filter((preset) => !preset.filtered)
          .map((preset) => {
            const on = usingPrivate && activeServer === preset.servers[0];
            return (
              <button
                key={preset.id}
                className={`netset__choice${on ? ' netset__choice--on' : ''}`}
                onClick={() => save({ dnsMode: 'automatic', dnsServers: preset.servers })}
              >
                <span className="netset__radio">{on && <Check size={11} strokeWidth={3} />}</span>
                <span>
                  <strong>{preset.name}</strong>
                  <em>{preset.description}</em>
                </span>
              </button>
            );
          })}
      </div>

      {/*
        Filtering resolvers are kept behind a fold, not mixed in above.
        This setting exists because something is blocking sites; offering a
        resolver that blocks sites as an equal-weight fix would be a good way to
        turn one problem into two that look identical.
      */}
      {presets.some((preset) => preset.filtered) && (
        <details className="netset__advanced">
          <summary>Filtering resolvers</summary>
          <p className="netset__note">
            These also block malware and ad domains — which can itself make a site unreachable.
          </p>
          <div className="netset__choices">
            {presets
              .filter((preset) => preset.filtered)
              .map((preset) => {
                const on = usingPrivate && activeServer === preset.servers[0];
                return (
                  <button
                    key={preset.id}
                    className={`netset__choice${on ? ' netset__choice--on' : ''}`}
                    onClick={() => save({ dnsMode: 'automatic', dnsServers: preset.servers })}
                  >
                    <span className="netset__radio">
                      {on && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span>
                      <strong>{preset.name}</strong>
                      <em>{preset.description}</em>
                    </span>
                  </button>
                );
              })}
          </div>
        </details>
      )}

      <details className="netset__advanced">
        <summary>More options</summary>

        <p className="netset__note">
          DNS over HTTPS, for searching, metadata and providers. Torrent peers still use the
          system resolver.
        </p>

        <label className="netset__field">
          <span>Custom DoH server</span>
          <div className="netset__row">
            <input
              type="text"
              value={custom}
              placeholder="https://example.com/dns-query"
              onChange={(event) => setCustom(event.target.value)}
            />
            <Button
              size="compact"
              disabled={!custom.trim().startsWith('https://')}
              onClick={() => save({ dnsMode: 'automatic', dnsServers: [custom.trim()] })}
            >
              Use
            </Button>
          </div>
        </label>

        <label className="netset__toggle">
          <input
            type="checkbox"
            checked={settings.dnsMode === 'secure'}
            disabled={settings.dnsServers.length === 0}
            onChange={(event) =>
              save({ dnsMode: event.target.checked ? 'secure' : 'automatic' })
            }
          />
          <span>
            <strong>Never fall back to plain DNS</strong>
            <em>
              Strict mode. This is the only setting that actually defeats a
              provider-level block — and the only one that can leave the app
              unable to reach anything if the server above is unavailable.
            </em>
          </span>
        </label>

        <Button
          size="compact"
          variant="ambient"
          icon={RotateCcw}
          className="netset__reset"
          onClick={() => {
            setCustom('');
            void save({ dnsMode: 'system', dnsServers: [] });
          }}
        >
          Restore system default
        </Button>
      </details>
      </div>
    </section>
  );
};
