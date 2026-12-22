import React, { useState, useEffect, useCallback } from 'react';
import { useFlash } from '../utils/useFlash';
import { AlertCircle, Loader2, MoreHorizontal, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { SettingFold, SettingGroup, SettingRow } from './settings/SettingRow';
import { Button, Menu, Select, Switch } from './ui';
import { isDependencyBusy, stateLabel, useDependencies } from '../utils/useDependencies';
import type { SystemRuntimeStatus, RuntimeProgress } from '../../electron/cs3/runtimeProvisioner';
import type { ManagedToolName, ToolOrigin, ToolResolution } from '../../electron/platform/toolResolver';
import type { DependencyReminderPrefs, OptionalDependencyId, ReminderIntervalDays } from '../types/dependencies';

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

/** The parts of the app this page checks, installs and removes. */
const SUITE_KEYS = ['runtime', 'downloads', 'media', 'player'] as const;
type SuiteKey = (typeof SUITE_KEYS)[number];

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
    mpv?: { ok: boolean; version?: string; error?: string };
  };
}

export const UnifiedComponentManager: React.FC = () => {
  const [suiteState, setSuiteState] = useState<ComponentSuiteState>({
    runtime: null,
    binaries: null,
    tests: {},
  });

  const [activeProgress, setActiveProgress] = useState<{
    component: string;
    step: string;
    message: string;
    percent: number;
    error?: string;
  } | null>(null);

  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const [preferBundled, setPreferBundled] = useState(false);
  const [envOverride, setEnvOverride] = useState(false);
  const [reminderPrefs, setReminderPrefs] = useState<DependencyReminderPrefs | null>(null);
  const {
    snapshot: depSnapshot,
    items: depItems,
    install: installDeps,
    pause: pauseDep,
    resume: resumeDep,
    cancel: cancelDep,
  } = useDependencies();
  const { message: statusMessage, flash: setStatusMessage } = useFlash<string>(4000);

  const flash = (msg: string) => {
    setStatusMessage(msg);
  };

  const refreshStatus = useCallback(async () => {
    try {
      const [runtimeRes, binariesRes, prefRes, remPrefs] = await Promise.all([
        window.cloudstream?.getSystemRuntimeStatus?.(),
        window.cloudstream?.checkBinaries?.(),
        window.cloudstream?.getRuntimeResolutionPreference?.(),
        window.cloudstream?.getDependencyReminderPrefs?.(),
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
      if (remPrefs) {
        setReminderPrefs(remPrefs);
      }
    } catch (err) {
      console.warn('Failed to refresh component status:', err);
    }
  }, []);

  // Refresh disk status automatically whenever background installs finish or change ready count.
  useEffect(() => {
    if (!depSnapshot) return;
    void refreshStatus();
  }, [depSnapshot?.readyCount, depSnapshot?.failedCount, refreshStatus]);

  const handleToggleReminders = async (enabled: boolean) => {
    const next = await window.cloudstream?.updateDependencyReminderPrefs?.({
      enabled,
      ...(enabled ? { suppressedIds: [], snoozedUntil: 0 } : {}),
    });
    if (next) {
      setReminderPrefs(next);
      flash(enabled ? 'Reminders about missing tools are on.' : 'Reminders about missing tools are off.');
    }
  };

  const handleChangeReminderInterval = async (intervalDays: ReminderIntervalDays) => {
    const next = await window.cloudstream?.updateDependencyReminderPrefs?.({ intervalDays });
    if (next) {
      setReminderPrefs(next);
      flash(`Reminder interval set to every ${intervalDays} days.`);
    }
  };

  const handleResetReminders = async () => {
    const next = await window.cloudstream?.recordDependencyReminderAction?.('reset');
    if (next) {
      setReminderPrefs(next);
      flash('Reminder schedule reset.');
    }
  };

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

  // --- Actions ---

  const handleTestComponent = async (key: SuiteKey) => {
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
      } else {
        const mpv = await window.cloudstream?.testBinary?.('mpv');
        setSuiteState((prev) => ({ ...prev, tests: { ...prev.tests, mpv } }));
        flash(mpv?.ok ? 'The high-performance player works.' : 'The high-performance player is missing.');
      }
    } catch (err: any) {
      flash('Testing failed: ' + (err?.message || 'Unknown error'));
    } finally {
      setBusyMap((prev) => ({ ...prev, [key]: false }));
      await refreshStatus();
    }
  };

  const handleTestAll = async () => {
    await Promise.all(SUITE_KEYS.map((key) => handleTestComponent(key)));
    flash('Checked. Anything that does not work is listed first.');
  };

  const handleInstallComponent = async (key: SuiteKey) => {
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
        const targets: OptionalDependencyId[] = ['aria2c', 'yt-dlp'];
        await installDeps(targets);
        flash('Downloading aria2c and yt-dlp in the background — you can keep using the app.');
      } else if (key === 'media') {
        await installDeps(['ffmpeg']);
        flash('Downloading FFmpeg & FFprobe in the background — you can keep using the app.');
      } else if (playerDep && !playerDep.canInstallInApp) {
        flash(playerDep.installHint ?? 'Install mpv with your package manager.');
      } else {
        await installDeps(['mpv']);
        flash('Downloading the high-performance player in the background — you can keep using the app.');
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

  const handleRemoveComponent = async (key: SuiteKey) => {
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
      } else {
        await window.cloudstream?.removeBinary?.('mpv');
        flash('The high-performance player was removed.');
      }
    } catch (err: any) {
      flash('Removal failed: ' + (err?.message || 'Error'));
    } finally {
      setBusyMap((prev) => ({ ...prev, [key]: false }));
      await refreshStatus();
    }
  };

  /**
   * The app's own copy goes first: installing leaves a part that is there
   * alone, so "Reinstall" on its own did nothing at all.
   */
  const handleReinstall = async (key: SuiteKey) => {
    await handleRemoveComponent(key);
    await handleInstallComponent(key);
  };

  // Status summaries
  const isRuntimeReady = Boolean(suiteState.runtime?.ready);
  const isDownloadsReady = Boolean(suiteState.binaries?.aria2 && suiteState.binaries?.ytdlp);
  const isMediaReady = Boolean(suiteState.binaries?.ffmpeg && suiteState.binaries?.ffprobe);
  const isPlayerReady = Boolean(suiteState.binaries?.mpv);
  const playerDep = depItems.find((d) => d.id === 'mpv');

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

  const downloadsDepBusy = depItems.some(
    (d) => (d.id === 'aria2c' || d.id === 'yt-dlp') && isDependencyBusy(d.state)
  );
  const mediaDepBusy = depItems.some((d) => d.id === 'ffmpeg' && isDependencyBusy(d.state));
  const playerDepBusy = Boolean(playerDep && isDependencyBusy(playerDep.state));
  const isAnyBusy = Object.values(busyMap).some(Boolean) || downloadsDepBusy || mediaDepBusy || playerDepBusy;

  const activeBackgroundDeps = depItems.filter((d) => isDependencyBusy(d.state) || d.state === 'paused');

  type TestLine = { name: string; result: { ok: boolean; version?: string; error?: string } | undefined };

  /*
   * One row per part of the app, in words a viewer can use. A part that needs
   * something stands on the page with the button that fixes it; the rest are
   * behind one line. Paths, versions and where each came from are in the ⓘ.
   */
  const suites: Array<{
    key: SuiteKey;
    title: string;
    purpose: string;
    hint: React.ReactNode;
    keywords: string;
    /** The background installs this part is made of. */
    deps: OptionalDependencyId[];
    busy: boolean;
    ready: boolean;
    readyLabel: string;
    /** What a part that is not ready says; the others need setting up. */
    missingLabel?: string;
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
      keywords: 'java runtime engine sidecar cs3',
      deps: [],
      busy: false,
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
            <div className="component-part__muted">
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
      keywords: 'aria2 aria2c yt-dlp downloader',
      deps: ['aria2c', 'yt-dlp'],
      busy: downloadsDepBusy,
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
            <div className="component-part__muted">Skipped system aria2c: {origins.aria2c.skippedSystemReason}</div>
          )}
          <div>yt-dlp: <strong>{formatBinaryDetail(origins?.['yt-dlp'], Boolean(suiteState.binaries?.ytdlp))}</strong></div>
          {origins?.['yt-dlp']?.skippedSystemReason && (
            <div className="component-part__muted">Skipped system yt-dlp: {origins['yt-dlp'].skippedSystemReason}</div>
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
      keywords: 'ffmpeg ffprobe codec sound',
      deps: ['ffmpeg'],
      busy: mediaDepBusy,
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
            <div className="component-part__muted">Skipped system ffmpeg: {origins.ffmpeg.skippedSystemReason}</div>
          )}
          <div>ffprobe: <strong>{formatBinaryDetail(origins?.ffprobe, Boolean(suiteState.binaries?.ffprobe))}</strong></div>
          {origins?.ffprobe?.skippedSystemReason && (
            <div className="component-part__muted">Skipped system ffprobe: {origins.ffprobe.skippedSystemReason}</div>
          )}
        </>
      ),
    },
    {
      key: 'player',
      title: 'High-performance player',
      purpose: 'Plays 4K, HDR and surround sound at full quality.',
      hint: (
        <>
          <strong>mpv</strong>, which decodes with your graphics card. Only the videos the built-in
          player would have to convert are opened with it.
        </>
      ),
      keywords: 'mpv 4k hdr gpu',
      deps: ['mpv'],
      busy: playerDepBusy,
      ready: isPlayerReady,
      readyLabel:
        origins?.mpv?.origin === 'system'
          ? 'Ready · uses mpv on your system'
          : origins?.mpv?.origin === 'bundled'
            ? 'Ready · included with the app'
            : 'Ready',
      missingLabel: 'Recommended, not installed',
      installLabel: playerDep && !playerDep.canInstallInApp ? 'How to install' : 'Install',
      canRemove: origins?.mpv?.origin === 'app-managed',
      removeLabel: 'Remove the app’s copy',
      tests: suiteState.tests.mpv ? [{ name: 'mpv', result: suiteState.tests.mpv }] : [],
      details: (
        <>
          <div>mpv: <strong>{formatBinaryDetail(origins?.mpv, isPlayerReady)}</strong></div>
          {origins?.mpv?.skippedSystemReason && (
            <div className="component-part__muted">Skipped system mpv: {origins.mpv.skippedSystemReason}</div>
          )}
        </>
      ),
    },
  ];

  const failedTests = (suite: (typeof suites)[number]) => suite.tests.filter((line) => !line.result?.ok);
  const attention = suites.filter((suite) => !suite.ready || failedTests(suite).length > 0);
  const working = suites.filter((suite) => !attention.includes(suite));
  const missing = attention.filter((suite) => !suite.ready);

  const partRow = (suite: (typeof suites)[number]) => {
    const busy = Boolean(busyMap[suite.key]) || suite.busy;
    const problem =
      failedTests(suite).map((line) => `${line.name}: ${line.result?.error ?? 'does not run'}`).join(' ') ||
      depItems.find((dep) => suite.deps.includes(dep.id) && dep.state === 'failed')?.error;
    return (
      <SettingRow
        key={suite.key}
        label={suite.title}
        description={suite.purpose}
        keywords={suite.keywords}
        hint={
          <>
            {suite.hint}
            <span className="component-part__details">{suite.details}</span>
          </>
        }
        note={
          attention.includes(suite) ? (
            <span className="component-part__problem">
              <AlertCircle size={13} aria-hidden />{' '}
              {problem ?? `${suite.missingLabel ?? 'Not installed'}. ${suite.purpose}`}
            </span>
          ) : suite.tests.length > 0 ? (
            `Works: ${suite.tests.map((line) => `${line.name} ${line.result?.version?.match(/\d[\w.]*/)?.[0] ?? ''}`.trim()).join(', ')}`
          ) : (
            suite.readyLabel
          )
        }
      >
        {!suite.ready && (
          <Button
            size="compact"
            variant="prominent"
            loading={busy}
            disabled={busy}
            onClick={() => void handleInstallComponent(suite.key)}
          >
            {suite.installLabel}
          </Button>
        )}
        {suite.ready && suite.canRemove && (
          <Menu
            label={`More for ${suite.title}`}
            items={[
              {
                label: 'Reinstall',
                icon: RotateCcw,
                disabled: busy,
                onSelect: () => void handleReinstall(suite.key),
              },
              {
                label: suite.removeLabel,
                icon: Trash2,
                tone: 'danger' as const,
                separatorBefore: true,
                disabled: busy,
                onSelect: () => void handleRemoveComponent(suite.key),
              },
            ]}
            trigger={(props) => (
              <Button {...props} size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label={`More for ${suite.title}`} />
            )}
          />
        )}
      </SettingRow>
    );
  };

  /** What is installed is not known yet: say nothing rather than "missing". */
  const known = suiteState.runtime !== null && suiteState.binaries !== null;

  return (
    <SettingGroup
      title="Parts of the app"
      description="CloudStream uses what is already on your computer first, and downloads only what is missing, into its own folder."
      keywords="setup repair components install missing engine binaries parts"
    >
      {statusMessage && (
        <div className="settings__flash" role="status">
          {statusMessage}
        </div>
      )}

      {activeProgress && (
        <div className="component-bg-job">
          <div className="component-bg-job__head">
            <span className="component-bg-job__title">
              <Loader2 size={14} className="spin" /> {activeProgress.message}
            </span>
            <strong>{activeProgress.percent}%</strong>
          </div>
          <div className="component-progress__track" role="progressbar" aria-valuenow={activeProgress.percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="component-progress__bar" style={{ width: `${Math.max(5, activeProgress.percent)}%` }} />
          </div>
        </div>
      )}

      {activeBackgroundDeps.map((dep) => {
        const busy = isDependencyBusy(dep.state);
        return (
          <div key={dep.id} className="component-bg-job" aria-live="polite">
            <div className="component-bg-job__head">
              <div className="component-bg-job__title">
                {busy ? <Loader2 size={14} className="spin" /> : <Pause size={14} />}
                <strong>{dep.title}</strong>
                <span className="setting-row__note">({dep.technicalName}) · {stateLabel(dep.state)}</span>
              </div>
              <div className="component-bg-job__actions">
                {busy ? (
                  <Button size="compact" variant="ambient" icon={Pause} onClick={() => void pauseDep(dep.id)}>
                    Pause
                  </Button>
                ) : (
                  <Button size="compact" variant="prominent" icon={Play} onClick={() => void resumeDep(dep.id)}>
                    Resume
                  </Button>
                )}
                <Button size="compact" variant="ambient" icon={X} onClick={() => void cancelDep(dep.id)}>
                  Cancel
                </Button>
              </div>
            </div>
            <div className="component-progress__track" role="progressbar" aria-valuenow={dep.percent} aria-valuemin={0} aria-valuemax={100}>
              <div className="component-progress__bar" style={{ width: `${Math.max(4, dep.percent)}%` }} />
            </div>
            <div className="setting-row__note">
              {[dep.statusMessage, dep.speedFormatted, dep.etaFormatted].filter(Boolean).join(' · ')}
            </div>
          </div>
        );
      })}

      {known && attention.map(partRow)}

      <SettingFold
        label={
          !known
            ? 'Reading what is installed…'
            : attention.length === 0
              ? 'Everything is installed'
              : `${working.length} more part${working.length === 1 ? ' is' : 's are'} installed`
        }
        storageKey="parts"
        rows
        action={
          <>
            {known && missing.length > 1 && (
              <Button
                size="compact"
                disabled={isAnyBusy}
                onClick={async () => {
                  for (const suite of missing) await handleInstallComponent(suite.key);
                }}
              >
                Install all {missing.length}
              </Button>
            )}
            <Button
              size="compact"
              variant="ambient"
              onClick={() => void handleTestAll()}
              disabled={isAnyBusy}
              title="Checks each part runs, without downloading anything"
            >
              Check again
            </Button>
          </>
        }
      >
        {known && working.map(partRow)}
      </SettingFold>

      <SettingRow
        label="Use the app’s own copies"
        onReset={preferBundled && !envOverride && (() => void handleTogglePreferBundled(false))}
        level="advanced"
        description="Normally the app uses tools already on your computer. Turn this on only if those are broken."
        note={envOverride ? 'Controlled by CS3_PREFER_BUNDLED in the environment.' : undefined}
        keywords="bundled system runtime prefer"
      >
        <Switch
          checked={preferBundled || envOverride}
          disabled={envOverride || isAnyBusy}
          onChange={(checked) => void handleTogglePreferBundled(checked)}
          label="Use the app’s own copies"
        />
      </SettingRow>

      <SettingRow
        label="Remind me about missing tools"
        onReset={reminderPrefs?.enabled === false && (() => void handleToggleReminders(true))}
        level="advanced"
        description="Shows a quiet reminder after a while if optional download or playback tools are still not installed. Never interrupts playback."
        keywords="reminder notification"
      >
        <Switch
          checked={reminderPrefs?.enabled ?? true}
          disabled={!reminderPrefs}
          onChange={(checked) => void handleToggleReminders(checked)}
          label="Remind me about missing tools"
        />
      </SettingRow>

      <SettingRow
        label="Reminder frequency"
        onReset={reminderPrefs !== null && reminderPrefs.intervalDays !== 7 && (() => void handleChangeReminderInterval(7))}
        level="advanced"
        description="How long to wait before recommending missing tools again."
        unavailable={!reminderPrefs?.enabled && 'Needs “Remind me about missing tools”.'}
      >
        <Select
          size="compact"
          aria-label="Reminder frequency"
          value={String(reminderPrefs?.intervalDays ?? 7)}
          onChange={(e) => void handleChangeReminderInterval(Number(e.target.value) as ReminderIntervalDays)}
          options={[
            { value: '7', label: 'Every 7 days' },
            { value: '14', label: 'Every 14 days' },
            { value: '30', label: 'Every 30 days' },
          ]}
        />
        {reminderPrefs && (reminderPrefs.snoozedUntil > Date.now() || reminderPrefs.suppressedIds.length > 0) && (
          <Button size="compact" variant="ambient" onClick={() => void handleResetReminders()}>
            Reset schedule
          </Button>
        )}
      </SettingRow>
    </SettingGroup>
  );
};
