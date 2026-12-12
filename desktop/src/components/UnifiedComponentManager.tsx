import React, { useState, useEffect, useCallback } from 'react';
import { useFlash } from '../utils/useFlash';
import {
  Cpu,
  Download,
  CheckCircle2,
  AlertCircle,
  Trash2,
  CheckSquare,
  Square,
  Loader2,
  Info,
  MoreHorizontal,
  ShieldCheck,
  Zap,
  Wrench,
} from 'lucide-react';
import { InfoHint } from './settings/InfoHint';
import { Button, Menu, Switch } from './ui';
import type { SystemRuntimeStatus, RuntimeProgress } from '../../electron/cs3/runtimeProvisioner';
import type { ManagedToolName, ToolOrigin, ToolResolution } from '../../electron/platform/toolResolver';

function originLabel(origin: ToolOrigin | undefined): string {
  switch (origin) {
    case 'system':
      return 'System Native';
    case 'bundled':
      return 'Included with app';
    case 'toolchain':
      return 'Dev Toolchain';
    case 'app-managed':
      return 'App Managed';
    default:
      return 'Not Installed';
  }
}

function formatBinaryDetail(res: ToolResolution | undefined, fallbackInstalled: boolean): string {
  if (!res) return fallbackInstalled ? 'Ready' : 'Not Installed';
  if (res.origin === 'missing' || !res.path) return 'Not Installed';
  return `${originLabel(res.origin)} (${res.path})`;
}

export interface ComponentSuiteState {
  runtime: SystemRuntimeStatus | null;
  binaries: {
    aria2: boolean;
    ytdlp: boolean;
    ffmpeg: boolean;
    ffprobe: boolean;
    mpv?: boolean;
    bundled?: { ffmpeg: boolean; ffprobe: boolean; mpv: boolean };
    origins?: Record<ManagedToolName, ToolResolution>;
  } | null;
  tests: {
    runtime?: { ok: boolean; version?: string; error?: string };
    aria2?: { ok: boolean; version?: string; error?: string };
    ytdlp?: { ok: boolean; version?: string; error?: string };
    ffmpeg?: { ok: boolean; version?: string; error?: string };
    ffprobe?: { ok: boolean; version?: string; error?: string };
  };
}

export const UnifiedComponentManager: React.FC = () => {
  const [suiteState, setSuiteState] = useState<ComponentSuiteState>({
    runtime: null,
    binaries: null,
    tests: {},
  });

  const [selected, setSelected] = useState<Set<'runtime' | 'downloads' | 'media'>>(
    new Set(['runtime', 'downloads', 'media'])
  );

  const [activeProgress, setActiveProgress] = useState<{
    component: string;
    step: string;
    message: string;
    percent: number;
    error?: string;
  } | null>(null);

  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const [openDisclosures, setOpenDisclosures] = useState<Record<string, boolean>>({});
  const [preferBundled, setPreferBundled] = useState(false);
  const [envOverride, setEnvOverride] = useState(false);
  const { message: statusMessage, flash: setStatusMessage } = useFlash<string>(4000);

  const flash = (msg: string) => {
    setStatusMessage(msg);
  };

  const refreshStatus = useCallback(async () => {
    try {
      const [runtimeRes, binariesRes, prefRes] = await Promise.all([
        window.cloudstream?.getSystemRuntimeStatus?.(),
        window.cloudstream?.checkBinaries?.(),
        window.cloudstream?.getRuntimeResolutionPreference?.(),
      ]);

      setSuiteState((prev) => ({
        ...prev,
        runtime: (runtimeRes as unknown as SystemRuntimeStatus) || null,
        binaries: binariesRes || null,
      }));
      if (prefRes?.ok) {
        setPreferBundled(Boolean(prefRes.preferBundled));
        setEnvOverride(Boolean(prefRes.envOverride));
      }
    } catch (err) {
      console.warn('Failed to refresh component status:', err);
    }
  }, []);

  const handleTogglePreferBundled = async (next: boolean) => {
    try {
      const res = await window.cloudstream?.setRuntimeResolutionPreference?.(next);
      if (res?.ok) {
        setPreferBundled(Boolean(res.preferBundled));
        setEnvOverride(Boolean(res.envOverride));
        flash(
          next
            ? 'Using bundled runtimes ahead of system tools.'
            : 'Using compatible system-native tools first.'
        );
        await refreshStatus();
      }
    } catch (err: any) {
      flash('Could not update runtime preference: ' + (err?.message || 'Error'));
    }
  };

  useEffect(() => {
    void refreshStatus();

    // Listen for runtime progress
    const unsubRuntime = window.cloudstream?.onSystemRuntimeProgress?.((p: RuntimeProgress) => {
      setActiveProgress({
        component: 'runtime',
        step: p.step,
        message: p.message,
        percent: p.progress,
        error: p.error,
      });

      if (p.step === 'completed' || p.step === 'error') {
        setBusyMap((prev) => ({ ...prev, runtime: false }));
        void refreshStatus();
        if (p.step === 'completed') {
          setTimeout(() => setActiveProgress(null), 3000);
        }
      } else {
        setBusyMap((prev) => ({ ...prev, runtime: true }));
      }
    });

    // Listen for binary setup progress
    const unsubBinaries = window.cloudstream?.onBinarySetupProgress?.(
      (p: { component?: string; status: string; percent: number }) => {
        const comp = p.component || 'downloads';
        setActiveProgress({
          component: comp,
          step: p.percent >= 100 ? 'completed' : 'downloading',
          message: p.status,
          percent: p.percent,
        });

        if (p.percent >= 100) {
          setBusyMap((prev) => ({ ...prev, [comp]: false }));
          void refreshStatus();
          setTimeout(() => setActiveProgress(null), 3000);
        } else {
          setBusyMap((prev) => ({ ...prev, [comp]: true }));
        }
      }
    );

    return () => {
      unsubRuntime?.();
      unsubBinaries?.();
    };
  }, [refreshStatus]);

  const toggleSelect = (key: 'runtime' | 'downloads' | 'media') => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === 3) {
      setSelected(new Set());
    } else {
      setSelected(new Set(['runtime', 'downloads', 'media']));
    }
  };

  const toggleDisclosure = (key: string) => {
    setOpenDisclosures((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // --- Actions ---

  const handleTestComponent = async (key: 'runtime' | 'downloads' | 'media') => {
    setBusyMap((prev) => ({ ...prev, [key]: true }));
    try {
      if (key === 'runtime') {
        const res = await window.cloudstream?.testSystemRuntime?.();
        setSuiteState((prev) => ({
          ...prev,
          tests: { ...prev.tests, runtime: res },
        }));
        if (res?.ok) flash('Extension Runtime verified: ' + (res.version || 'Ready'));
        else flash('Extension Runtime verification issue: ' + (res?.error || 'Failed'));
      } else if (key === 'downloads') {
        const [aria2, ytdlp] = await Promise.all([
          window.cloudstream?.testBinary?.('aria2c'),
          window.cloudstream?.testBinary?.('yt-dlp'),
        ]);
        setSuiteState((prev) => ({
          ...prev,
          tests: { ...prev.tests, aria2, ytdlp },
        }));
        const ok = aria2?.ok && ytdlp?.ok;
        flash(ok ? 'Download engines verified and operational.' : 'Some download engines missing.');
      } else if (key === 'media') {
        const [ffmpeg, ffprobe] = await Promise.all([
          window.cloudstream?.testBinary?.('ffmpeg'),
          window.cloudstream?.testBinary?.('ffprobe'),
        ]);
        setSuiteState((prev) => ({
          ...prev,
          tests: { ...prev.tests, ffmpeg, ffprobe },
        }));
        const ok = ffmpeg?.ok && ffprobe?.ok;
        flash(ok ? 'Media components verified and operational.' : 'Some media components missing.');
      }
    } catch (err: any) {
      flash('Testing failed: ' + (err?.message || 'Unknown error'));
    } finally {
      setBusyMap((prev) => ({ ...prev, [key]: false }));
      await refreshStatus();
    }
  };

  const handleTestAll = async () => {
    await Promise.all([
      handleTestComponent('runtime'),
      handleTestComponent('downloads'),
      handleTestComponent('media'),
    ]);
  };

  const handleInstallComponent = async (key: 'runtime' | 'downloads' | 'media') => {
    if (busyMap[key]) return;
    setBusyMap((prev) => ({ ...prev, [key]: true }));

    try {
      if (key === 'runtime') {
        setActiveProgress({
          component: 'runtime',
          step: 'checking',
          message: 'Preparing CloudStream Runtime...',
          percent: 5,
        });
        const res = await window.cloudstream?.provisionSystemRuntime?.();
        if (res?.ready) flash('CloudStream Extension Runtime installed successfully.');
        else flash('Runtime installation could not be completed.');
      } else if (key === 'downloads') {
        setActiveProgress({
          component: 'downloads',
          step: 'checking',
          message: 'Installing aria2c and yt-dlp...',
          percent: 10,
        });
        const aria2Res = await window.cloudstream?.setupAria2?.();
        const ytdlpRes = await window.cloudstream?.setupYtDlp?.();
        if (aria2Res?.ok && ytdlpRes?.ok) {
          flash('Download engines installed and ready.');
        } else {
          const issues = [
            aria2Res && !aria2Res.ok ? aria2Res.message || 'aria2c installation failed' : null,
            ytdlpRes && !ytdlpRes.ok ? ytdlpRes.message || 'yt-dlp installation failed' : null,
          ].filter(Boolean);
          flash(issues.join(' · ') || 'Some download engines could not be installed.');
        }
      } else if (key === 'media') {
        setActiveProgress({
          component: 'media',
          step: 'checking',
          message: 'Installing media components (ffmpeg & ffprobe)...',
          percent: 10,
        });
        const res = await window.cloudstream?.setupFfmpeg?.();
        flash(res?.ok ? 'Media components installed.' : (res?.message || 'Installation failed.'));
      }
    } catch (err: any) {
      flash('Installation failed: ' + (err?.message || 'Error occurred'));
    } finally {
      setBusyMap((prev) => ({ ...prev, [key]: false }));
      setActiveProgress((prev) => {
        if (!prev || prev.step === 'completed') return prev;
        if (prev.component === key) return null;
        if (key === 'downloads' && (prev.component === 'aria2c' || prev.component === 'yt-dlp')) return null;
        if (key === 'media' && prev.component === 'ffmpeg') return null;
        return prev;
      });
      await refreshStatus();
    }
  };

  const handleInstallSelected = async () => {
    if (selected.size === 0) {
      flash('Please select at least one component to install.');
      return;
    }

    for (const key of selected) {
      await handleInstallComponent(key);
    }
  };

  const handleRemoveComponent = async (key: 'runtime' | 'downloads' | 'media') => {
    if (busyMap[key]) return;
    setBusyMap((prev) => ({ ...prev, [key]: true }));

    try {
      if (key === 'runtime') {
        const res = await window.cloudstream?.cleanSystemRuntime?.();
        flash(res?.ok ? 'Extension runtime removed.' : 'Could not remove runtime.');
      } else if (key === 'downloads') {
        await window.cloudstream?.removeBinary?.('downloads');
        flash('Download engine binaries removed.');
      } else if (key === 'media') {
        await window.cloudstream?.removeBinary?.('media');
        flash('Media component binaries removed.');
      }
    } catch (err: any) {
      flash('Removal failed: ' + (err?.message || 'Error'));
    } finally {
      setBusyMap((prev) => ({ ...prev, [key]: false }));
      await refreshStatus();
    }
  };

  // Status summaries
  const isRuntimeReady = Boolean(suiteState.runtime?.ready);
  const isDownloadsReady = Boolean(suiteState.binaries?.aria2 && suiteState.binaries?.ytdlp);
  const isMediaReady = Boolean(suiteState.binaries?.ffmpeg && suiteState.binaries?.ffprobe);

  const origins = suiteState.binaries?.origins;
  const runtimeIsSystemJava = suiteState.runtime?.javaOrigin === 'system';
  const downloadsAllSystem =
    origins?.aria2c?.origin === 'system' && origins?.['yt-dlp']?.origin === 'system';
  const mediaAllSystem =
    origins?.ffmpeg?.origin === 'system' && origins?.ffprobe?.origin === 'system';
  const mediaAllBundled =
    origins?.ffmpeg?.origin === 'bundled' && origins?.ffprobe?.origin === 'bundled';
  const downloadsHasAppManaged =
    origins?.aria2c?.origin === 'app-managed' || origins?.['yt-dlp']?.origin === 'app-managed';
  const mediaHasAppManaged =
    origins?.ffmpeg?.origin === 'app-managed' || origins?.ffprobe?.origin === 'app-managed';

  const readyCount = (isRuntimeReady ? 1 : 0) + (isDownloadsReady ? 1 : 0) + (isMediaReady ? 1 : 0);
  const totalCount = 3;
  const anyMissing = readyCount < totalCount;
  const isAnyBusy = Object.values(busyMap).some(Boolean);

  type SuiteKey = 'runtime' | 'downloads' | 'media';
  type TestLine = { name: string; result: { ok: boolean; version?: string; error?: string } | undefined };

  /*
   * One row per part of the app, in words a viewer can use: what it is for,
   * whether it is ready, and the two things you can do about it. Removing a
   * copy and the technical detail (paths, versions, where each came from) are
   * one step further, in the row's ⋯ menu, because they are repair tools.
   */
  const suites: Array<{
    key: SuiteKey;
    title: string;
    purpose: string;
    hint: React.ReactNode;
    icon: React.ReactNode;
    ready: boolean;
    readyLabel: string;
    installLabel: string;
    canRemove: boolean;
    removeLabel: string;
    tests: TestLine[];
    details: React.ReactNode;
  }> = [
    {
      key: 'runtime',
      title: 'Extension engine',
      purpose: 'Runs the extensions that find films and shows.',
      hint: (
        <>
          Runs community Android <code>.cs3</code> extensions in a separate, sandboxed JVM
          process. Includes OpenJDK 21, the DEX compatibility layer and the provider bridge.
        </>
      ),
      icon: <Cpu size={18} />,
      ready: isRuntimeReady,
      readyLabel: runtimeIsSystemJava
        ? 'Ready · uses your system Java'
        : suiteState.runtime?.javaOrigin === 'bundled'
          ? 'Ready · included with the app'
          : 'Ready',
      installLabel: 'Install',
      canRemove: true,
      removeLabel: 'Remove for a clean reinstall',
      tests: suiteState.tests.runtime ? [{ name: 'Java', result: suiteState.tests.runtime }] : [],
      details: (
        <>
          <div>
            Java 21 binary:{' '}
            <strong>
              {suiteState.runtime?.javaReady
                ? `${suiteState.runtime.javaVersion ?? 'Present'} — ${originLabel(suiteState.runtime.javaOrigin)}${suiteState.runtime.javaPath ? ` (${suiteState.runtime.javaPath})` : ''}`
                : 'Not detected'}
            </strong>
          </div>
          {suiteState.runtime?.skippedSystemJavaReason && (
            <div className="component-row__muted">
              Skipped system Java: {suiteState.runtime.skippedSystemJavaReason}
            </div>
          )}
          <div>
            Extension compatibility layer:{' '}
            <strong>{suiteState.runtime?.sidecarReady ? 'Ready (cs3-sidecar.jar)' : 'Not provisioned'}</strong>
          </div>
          <div>
            CloudStream provider bridge:{' '}
            <strong>{suiteState.runtime?.bridgeReady ? 'Ready (library-jvm 4.8.0)' : 'Not provisioned'}</strong>
          </div>
        </>
      ),
    },
    {
      key: 'downloads',
      title: 'Download tools',
      purpose: 'Save films and episodes to watch without the internet.',
      hint: (
        <>
          <strong>aria2c</strong> downloads over several connections at once;{' '}
          <strong>yt-dlp</strong> extracts streams from pages that need it.
        </>
      ),
      icon: <Zap size={18} />,
      ready: isDownloadsReady,
      readyLabel: downloadsAllSystem ? 'Ready · uses tools on your system' : 'Ready',
      installLabel: 'Install',
      canRemove: downloadsHasAppManaged,
      removeLabel: 'Remove the app’s copies',
      tests: [
        { name: 'aria2c', result: suiteState.tests.aria2 },
        { name: 'yt-dlp', result: suiteState.tests.ytdlp },
      ].filter((line) => line.result),
      details: (
        <>
          <div>aria2c: <strong>{formatBinaryDetail(origins?.aria2c, Boolean(suiteState.binaries?.aria2))}</strong></div>
          {origins?.aria2c?.skippedSystemReason && (
            <div className="component-row__muted">Skipped system aria2c: {origins.aria2c.skippedSystemReason}</div>
          )}
          <div>yt-dlp: <strong>{formatBinaryDetail(origins?.['yt-dlp'], Boolean(suiteState.binaries?.ytdlp))}</strong></div>
          {origins?.['yt-dlp']?.skippedSystemReason && (
            <div className="component-row__muted">Skipped system yt-dlp: {origins['yt-dlp'].skippedSystemReason}</div>
          )}
        </>
      ),
    },
    {
      key: 'media',
      title: 'Audio & video converter',
      purpose: 'Lets videos with unusual sound or formats play with sound.',
      hint: (
        <>
          <strong>FFmpeg</strong> and <strong>FFprobe</strong> identify what is inside a file and
          convert audio the built-in player cannot decode — AC-3, E-AC-3, DTS — so those videos
          play with sound.
        </>
      ),
      icon: <Wrench size={18} />,
      ready: isMediaReady,
      readyLabel: mediaAllSystem
        ? 'Ready · uses tools on your system'
        : mediaAllBundled
          ? 'Ready · included with the app'
          : 'Ready',
      installLabel: 'Install',
      canRemove: mediaHasAppManaged,
      removeLabel: 'Remove the app’s copies',
      tests: [
        { name: 'ffmpeg', result: suiteState.tests.ffmpeg },
        { name: 'ffprobe', result: suiteState.tests.ffprobe },
      ].filter((line) => line.result),
      details: (
        <>
          <div>ffmpeg: <strong>{formatBinaryDetail(origins?.ffmpeg, Boolean(suiteState.binaries?.ffmpeg))}</strong></div>
          {origins?.ffmpeg?.skippedSystemReason && (
            <div className="component-row__muted">Skipped system ffmpeg: {origins.ffmpeg.skippedSystemReason}</div>
          )}
          <div>ffprobe: <strong>{formatBinaryDetail(origins?.ffprobe, Boolean(suiteState.binaries?.ffprobe))}</strong></div>
          {origins?.ffprobe?.skippedSystemReason && (
            <div className="component-row__muted">Skipped system ffprobe: {origins.ffprobe.skippedSystemReason}</div>
          )}
          {origins?.mpv && (
            <div>mpv (native player): <strong>{formatBinaryDetail(origins.mpv, Boolean(suiteState.binaries?.mpv))}</strong></div>
          )}
        </>
      ),
    },
  ];
  const missing = totalCount - readyCount;

  return (
    <div className="component-manager">
      {/* The answer first: is anything wrong, and the one press that fixes it. */}
      <section className={`component-summary${anyMissing ? ' component-summary--warn' : ''}`}>
        {anyMissing ? (
          <AlertCircle size={22} className="component-summary__icon" />
        ) : (
          <CheckCircle2 size={22} className="component-summary__icon" />
        )}
        <div className="component-summary__text">
          <strong>
            {anyMissing
              ? `${missing} part${missing > 1 ? 's' : ''} of the app need${missing > 1 ? '' : 's'} setting up`
              : 'Everything the app needs is ready'}
          </strong>
          <span>
            CloudStream uses what is already on your computer first, and downloads only what is
            missing, into its own folder.
          </span>
        </div>
        <div className="component-summary__actions">
          <Button
            size="compact"
            variant={anyMissing ? 'ambient' : 'default'}
            icon={ShieldCheck}
            onClick={handleTestAll}
            disabled={isAnyBusy}
            title="Checks each part runs, without downloading anything"
          >
            Check everything
          </Button>
          {anyMissing && (
            <Button
              size="compact"
              variant="prominent"
              icon={Download}
              loading={isAnyBusy}
              onClick={handleInstallSelected}
              disabled={isAnyBusy || selected.size === 0}
            >
              Set up selected
            </Button>
          )}
        </div>
      </section>

      {statusMessage && (
        <div className="component-manager__status" role="status">
          {statusMessage}
        </div>
      )}

      {activeProgress && (
        <div className="component-progress" role="progressbar" aria-valuenow={activeProgress.percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="component-progress__line">
            <span>
              <Loader2 size={14} className="spin" /> {activeProgress.message}
            </span>
            <strong>{activeProgress.percent}%</strong>
          </div>
          <div className="component-progress__track">
            <div className="component-progress__bar" style={{ width: `${Math.max(5, activeProgress.percent)}%` }} />
          </div>
        </div>
      )}

      <section className="setting-group">
        <header className="setting-group__header component-list__head">
          <h3 className="setting-group__head">Parts of the app</h3>
          <div className="component-list__bulk">
            <button type="button" className="component-list__select-all" onClick={toggleSelectAll}>
              {selected.size === 3 ? <CheckSquare size={15} /> : <Square size={15} />}
              Select all ({selected.size}/3)
            </button>
            {!anyMissing && (
              <Button
                size="compact"
                variant="ambient"
                icon={Download}
                loading={isAnyBusy}
                onClick={handleInstallSelected}
                disabled={isAnyBusy || selected.size === 0}
              >
                Reinstall selected
              </Button>
            )}
          </div>
        </header>
        <div className="setting-group__body">
          {suites.map((suite) => (
            <div key={suite.key} className="component-row">
              <div className="component-row__main">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={selected.has(suite.key)}
                  aria-label={`Select ${suite.title}`}
                  className="component-row__select"
                  onClick={() => toggleSelect(suite.key)}
                >
                  {selected.has(suite.key) ? <CheckSquare size={16} /> : <Square size={16} />}
                </button>
                <span className="component-row__icon" aria-hidden>
                  {suite.icon}
                </span>
                <div className="component-row__text">
                  <span className="setting-row__title">
                    {suite.title}
                    <InfoHint label={`About ${suite.title}`}>{suite.hint}</InfoHint>
                  </span>
                  <span className="setting-row__description">{suite.purpose}</span>
                  <span className={`component-row__state${suite.ready ? ' component-row__state--ok' : ' component-row__state--warn'}`}>
                    {suite.ready ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                    {suite.ready ? suite.readyLabel : 'Needs setting up'}
                  </span>
                </div>
                <div className="component-row__actions">
                  <Button
                    size="compact"
                    variant="ambient"
                    onClick={() => void handleTestComponent(suite.key)}
                    disabled={busyMap[suite.key]}
                  >
                    Check
                  </Button>
                  <Button
                    size="compact"
                    variant={suite.ready ? 'default' : 'prominent'}
                    loading={busyMap[suite.key]}
                    onClick={() => void handleInstallComponent(suite.key)}
                    disabled={busyMap[suite.key]}
                  >
                    {suite.ready ? 'Reinstall' : suite.installLabel}
                  </Button>
                  <Menu
                    label={`More for ${suite.title}`}
                    items={[
                      {
                        label: openDisclosures[suite.key] ? 'Hide details' : 'Show details',
                        icon: Info,
                        onSelect: () => toggleDisclosure(suite.key),
                      },
                      ...(suite.canRemove
                        ? [
                            {
                              label: suite.removeLabel,
                              icon: Trash2,
                              tone: 'danger' as const,
                              separatorBefore: true,
                              disabled: busyMap[suite.key],
                              onSelect: () => void handleRemoveComponent(suite.key),
                            },
                          ]
                        : []),
                    ]}
                    trigger={(props) => (
                      <Button {...props} size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label={`More for ${suite.title}`} />
                    )}
                  />
                </div>
              </div>

              {suite.tests.length > 0 && (
                <ul className="component-row__tests">
                  {suite.tests.map((line) => (
                    <li key={line.name} className={line.result?.ok ? 'is-ok' : 'is-bad'}>
                      {line.result?.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                      {line.name}: {line.result?.ok ? `works (${line.result.version ?? 'version unknown'})` : line.result?.error}
                    </li>
                  ))}
                </ul>
              )}

              {openDisclosures[suite.key] && <div className="component-row__details">{suite.details}</div>}
            </div>
          ))}

          {/*
            Which copy of each part runs (PRD-57). A choice about the parts
            above, so it closes their card rather than standing alone.
          */}
          <div className="setting-row">
            <div className="setting-row__label">
              <span className="setting-row__title">Use the app’s own copies</span>
              <span className="setting-row__description">
                {envOverride
                  ? 'Controlled by CS3_PREFER_BUNDLED in the environment.'
                  : 'Normally the app uses tools already on your computer. Turn this on only if those are broken.'}
              </span>
            </div>
            <div className="setting-row__control">
              <Switch
                checked={preferBundled || envOverride}
                disabled={envOverride || isAnyBusy}
                onChange={(checked) => void handleTogglePreferBundled(checked)}
                label="Prefer bundled runtimes over system tools"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
