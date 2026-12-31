import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { SettingGroup, SettingRow } from './settings/SettingRow';
import { Button, Input, Select, Switch } from './ui';
import {
  DNS_CHOICE_CUSTOM,
  DNS_CHOICE_RECOMMENDED,
  DNS_CHOICE_SYSTEM,
  dnsChoiceFor,
  isDohAddress,
  settingsForChoice,
  type DnsMode,
} from '../utils/dnsChoice';

/**
 * DNS settings, written for someone who does not know what DNS is.
 *
 * This exists because of one specific, very common failure: an ISP that blocks
 * torrent-site lookups makes every indexer fail at once, and the app has no way
 * to tell that apart from being offline. The test button is the important half
 * — it names which hosts are unreachable, which is what turns "nothing works"
 * into a diagnosis someone can act on.
 *
 * One menu, not a column of eleven radio cards: the choice is one value, and
 * the out-of-the-box entry is named as such (`utils/dnsChoice.ts`). Services
 * that filter are grouped apart, and strict mode and a hand-typed address are
 * under More options.
 */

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
  const [settings, setSettings] = useState<Settings | null>(null);
  const [presets, setPresets] = useState<DnsPreset[]>([]);
  const [testing, setTesting] = useState(false);
  const [results, setResults] = useState<TestResult[] | null>(null);
  const [custom, setCustom] = useState('');
  /** Custom picked in the menu, before an address has been typed and used. */
  const [choosingCustom, setChoosingCustom] = useState(false);

  useEffect(() => {
    void window.cloudstream?.getNetworkSettings?.().then((response) => {
      setSettings(response.settings);
      setPresets(response.presets);
      if (dnsChoiceFor(response.settings, response.presets) === DNS_CHOICE_CUSTOM) {
        setCustom(response.settings.dnsServers[0] ?? '');
      }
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

  const stored = settings ? dnsChoiceFor(settings, presets) : DNS_CHOICE_RECOMMENDED;
  const choice = choosingCustom ? DNS_CHOICE_CUSTOM : stored;
  const usingPrivate = settings !== null && settings.dnsMode !== 'system';
  const blocked = results?.filter((r) => !r.ok) ?? [];
  const chosenPreset = presets.find((preset) => preset.id === choice);

  const choose = (value: string) => {
    if (!settings) return;
    if (value === DNS_CHOICE_CUSTOM) {
      setChoosingCustom(true);
      return;
    }
    setChoosingCustom(false);
    const next = settingsForChoice(value, settings, presets);
    if (next) void save(next);
  };

  const applyCustom = () => {
    if (!settings) return;
    const next = settingsForChoice(DNS_CHOICE_CUSTOM, settings, presets, custom);
    if (!next) return;
    setChoosingCustom(false);
    void save(next);
  };

  const choiceNote =
    choice === DNS_CHOICE_RECOMMENDED
      ? 'Encrypted, through Cloudflare and Google. Uses your computer’s settings if neither answers.'
      : choice === DNS_CHOICE_SYSTEM
        ? 'Whatever your computer or router is set to use. Not encrypted.'
        : choice === DNS_CHOICE_CUSTOM
          ? 'An encrypted lookup service you name yourself.'
          : chosenPreset?.description;

  const customInvalid = custom.trim() !== '' && !isDohAddress(custom);

  return (
    <SettingGroup
      title="Sites that will not load"
      description="If searches keep finding nothing, your internet provider may be blocking the sites CloudStream uses. Test first, then try another lookup service."
      keywords="connection network internet dns doh secure blocked isp resolver test reachable cloudflare google quad9 mullvad"
      storageKey="connection-dns"
      hint="Every website name has to be turned into an address before it can load. Many internet providers block sites at that step. An encrypted lookup service skips your provider’s, which gets past most blocks. It applies to searches, catalogues and sources; torrent peers still use your computer’s own lookup."
    >
      <SettingRow
        label="Check the connection"
        description="Tries every site CloudStream uses and shows which ones cannot be reached."
        keywords="test reachable diagnose"
      >
        <Button size="compact" icon={CheckCircle2} loading={testing} onClick={runTest} disabled={testing}>
          {testing ? 'Testing…' : 'Test'}
        </Button>
      </SettingRow>

      {results && (
        <div
          className={`netset__verdict${blocked.length > 0 ? ' netset__verdict--bad' : ''}`}
          role="status"
        >
          {results.length === 0 ? (
            <p>
              <AlertTriangle size={14} /> The test could not run. Check that you are online.
            </p>
          ) : blocked.length === 0 ? (
            <p>
              <CheckCircle2 size={14} /> All {results.length} sites answered. Blocking is not the
              problem.
            </p>
          ) : (
            <p>
              <AlertTriangle size={14} /> {blocked.length} of {results.length} sites could not be
              reached.
              {usingPrivate
                ? ' Try another lookup service below, then test again.'
                : ' Choose an encrypted lookup service below, then test again.'}
            </p>
          )}

          {/* Unreachable first: a list of green ticks buries the one red line
              that is the entire reason someone opened this. */}
          {results.length > 0 && (
            <ul className="netset__results">
              {[...results]
                .sort((a, b) => Number(a.ok) - Number(b.ok))
                .map((result) => (
                  <li key={result.name}>
                    {result.ok ? (
                      <CheckCircle2 size={12} className="netset__ok" aria-label="Reachable" />
                    ) : (
                      <XCircle size={12} className="netset__bad" aria-label="Unreachable" />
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
                      {result.ok ? `${result.latencyMs} ms` : result.error}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      <SettingRow
        label="Look up sites with"
        onReset={choice !== DNS_CHOICE_RECOMMENDED && (() => choose(DNS_CHOICE_RECOMMENDED))}
        description="The service that finds where each website lives."
        note={choiceNote}
        keywords="dns resolver private lookup provider encrypted"
      >
        <Select
          size="compact"
          aria-label="Look up sites with"
          value={choice}
          disabled={settings === null}
          onChange={(event) => choose(event.target.value)}
        >
          <option value={DNS_CHOICE_RECOMMENDED}>Recommended</option>
          <option value={DNS_CHOICE_SYSTEM}>My computer’s settings</option>
          <optgroup label="Encrypted, one service">
            {presets
              .filter((preset) => !preset.filtered)
              .map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
          </optgroup>
          {/*
            Filtering resolvers are grouped apart, not mixed in above. This
            setting exists because something is blocking sites; offering a
            resolver that blocks sites as an equal-weight fix would turn one
            problem into two that look identical.
          */}
          {presets.some((preset) => preset.filtered) && (
            <optgroup label="Encrypted, also blocks some sites">
              {presets
                .filter((preset) => preset.filtered)
                .map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
            </optgroup>
          )}
          <option value={DNS_CHOICE_CUSTOM}>An address I enter…</option>
        </Select>
      </SettingRow>

      <SettingRow
        label="Your own lookup service"
        level={choice === DNS_CHOICE_CUSTOM ? 'basic' : 'advanced'}
        description="The https address of a DNS-over-HTTPS service."
        note={customInvalid ? 'That needs to be an https:// address.' : undefined}
        keywords="custom doh server address url"
      >
        <div className="netset__row">
          <Input
            size="compact"
            type="url"
            value={custom}
            placeholder="https://example.com/dns-query"
            aria-label="Your own lookup service"
            aria-invalid={customInvalid || undefined}
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') applyCustom();
            }}
          />
          <Button size="compact" disabled={!isDohAddress(custom)} onClick={applyCustom}>
            Use
          </Button>
        </div>
      </SettingRow>

      <SettingRow
        label="Never fall back to my computer’s settings"
        onReset={settings?.dnsMode === 'secure' && (() => void save({ dnsMode: 'automatic' }))}
        level="advanced"
        description="Gets past a block completely, but if the service above stops answering, nothing will load."
        unavailable={!usingPrivate && 'Needs an encrypted lookup service chosen above.'}
        keywords="strict secure mode fallback plain dns"
      >
        <Switch
          checked={settings?.dnsMode === 'secure'}
          onChange={(checked) => void save({ dnsMode: checked ? 'secure' : 'automatic' })}
          label="Never fall back to my computer’s settings"
        />
      </SettingRow>
    </SettingGroup>
  );
};
