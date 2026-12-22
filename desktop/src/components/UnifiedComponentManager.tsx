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
  MonitorPlay,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  X,
  Zap,
  Wrench,
} from 'lucide-react';
import { InfoHint } from './settings/InfoHint';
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

  const [selected, setSelected] = useState<Set<SuiteKey>>(new Set(SUITE_KEYS));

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
  const [reminderPrefs, setReminderPrefs] = useState<DependencyReminderPrefs | null>(null);
  const {
    snapshot: depSnapshot,
    items: depItems,
    install: installDeps,
    pause: pauseDep,
    resume: resumeDep,
    cancel: cancelDep,
    retry: retryDep,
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

  const toggleSelect = (key: SuiteKey) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected(new Set(selected.size === SUITE_KEYS.length ? [] : SUITE_KEYS));
  };

  const toggleDisclosure = (key: string) => {
    setOpenDisclosures((prev) => ({ ...prev, [key]: !prev[key] }));
  };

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

  const handleInstallSelected = async () => {
    if (selected.size === 0) {
      flash('Please select at least one component to install.');
      return;
    }

    for (const key of selected) {
      await handleInstallComponent(key);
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

  const missing = [isRuntimeReady, isDownloadsReady, isMediaReady, isPlayerReady].filter((ready) => !ready).length;
  const anyMissing = missing > 0;
  const downloadsDepBusy = depItems.some(
    (d) => (d.id === 'aria2c' || d.id === 'yt-dlp') && isDependencyBusy(d.state)
  );
  const mediaDepBusy = depItems.some((d) => d.id === 'ffmpeg' && isDependencyBusy(d.state));
  const playerDepBusy = Boolean(playerDep && isDependencyBusy(playerDep.state));
  const isAnyBusy = Object.values(busyMap).some(Boolean) || downloadsDepBusy || mediaDepBusy || playerDepBusy;

  const activeBackgroundDeps = depItems.filter(
    (d) => isDependencyBusy(d.state) || d.state === 'paused' || d.state === 'failed'
  );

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
      icon: <MonitorPlay size={18} />,
      ready: isPlayerReady,
      readyLabel:
        origins?.mpv?.origin === 'system'
          ? 'Ready · uses mpv on your system'
          : origins?.mpv?.origin === 'bundled'
            ? 'Ready · included with the app'
            : 'Ready',
      missingLabel: 'Recommended · not installed',
      installLabel: playerDep && !playerDep.canInstallInApp ? 'How to install' : 'Install',
      canRemove: origins?.mpv?.origin === 'app-managed',
      removeLabel: 'Remove the app’s copy',
      tests: suiteState.tests.mpv ? [{ name: 'mpv', result: suiteState.tests.mpv }] : [],
      details: (
        <>
          <div>mpv: <strong>{formatBinaryDetail(origins?.mpv, isPlayerReady)}</strong></div>
          {origins?.mpv?.skippedSystemReason && (
            <div className="component-row__muted">Skipped system mpv: {origins.mpv.skippedSystemReason}</div>
          )}
        </>
      ),
    },
  ];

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

      {activeBackgroundDeps.length > 0 && (
        <section className="setting-group component-bg-jobs" aria-live="polite">
          <header className="setting-group__header">
            <h3 className="setting-group__head">Background setup activity</h3>
          </header>
          <div className="setting-group__body">
            {activeBackgroundDeps.map((dep) => {
              const busy = isDependencyBusy(dep.state);
              return (
                <div key={dep.id} className="component-bg-job">
                  <div className="component-bg-job__head">
                    <div className="component-bg-job__title">
                      {busy ? <Loader2 size={14} className="spin" /> : dep.state === 'failed' ? <AlertCircle size={14} /> : <Pause size={14} />}
                      <strong>{dep.title}</strong>
                      <span className="component-row__muted">({dep.technicalName}) · {stateLabel(dep.state)}</span>
                    </div>
                    <div className="component-bg-job__actions">
                      {busy && (
                        <>
                          <Button size="compact" variant="ambient" icon={Pause} onClick={() => void pauseDep(dep.id)}>
                            Pause
                          </Button>
                          <Button size="compact" variant="ambient" icon={X} onClick={() => void cancelDep(dep.id)}>
                            Cancel
                          </Button>
                        </>
                      )}
                      {dep.state === 'paused' && (
                        <>
                          <Button size="compact" variant="prominent" icon={Play} onClick={() => void resumeDep(dep.id)}>
                            Resume
                          </Button>
                          <Button size="compact" variant="ambient" icon={X} onClick={() => void cancelDep(dep.id)}>
                            Cancel
                          </Button>
                        </>
                      )}
                      {dep.state === 'failed' && dep.canInstallInApp && (
                        <Button size="compact" variant="prominent" icon={RotateCcw} onClick={() => void retryDep(dep.id)}>
                          Retry
                        </Button>
                      )}
                    </div>
                  </div>
                  {(busy || dep.state === 'paused') && (
                    <div className="component-progress__track" role="progressbar" aria-valuenow={dep.percent} aria-valuemin={0} aria-valuemax={100}>
                      <div className="component-progress__bar" style={{ width: `${Math.max(4, dep.percent)}%` }} />
                    </div>
                  )}
                  <div className="component-row__muted">
                    {dep.state === 'failed'
                      ? dep.error || 'Installation failed.'
                      : [dep.statusMessage, dep.speedFormatted, dep.etaFormatted].filter(Boolean).join(' · ')}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="setting-group">
        <header className="setting-group__header component-list__head">
          <h3 className="setting-group__head">Parts of the app</h3>
          <div className="component-list__bulk">
            <button type="button" className="component-list__select-all" onClick={toggleSelectAll}>
              {selected.size === SUITE_KEYS.length ? <CheckSquare size={15} /> : <Square size={15} />}
              Select all ({selected.size}/{SUITE_KEYS.length})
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
                    {suite.ready ? suite.readyLabel : suite.missingLabel ?? 'Needs setting up'}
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

          {reminderPrefs && (
            <>
              <div className="setting-row">
                <div className="setting-row__label">
                  <span className="setting-row__title">Remind me about missing tools</span>
                  <span className="setting-row__description">
                    Shows a quiet reminder after a while if optional download or playback tools are still uninstalled. Never interrupts playback.
                  </span>
                </div>
                <div className="setting-row__control">
                  <Switch
                    checked={reminderPrefs.enabled}
                    onChange={(checked) => void handleToggleReminders(checked)}
                    label="Remind me about missing tools"
                  />
                </div>
              </div>

              {reminderPrefs.enabled && (
                <div className="setting-row">
                  <div className="setting-row__label">
                    <span className="setting-row__title">Reminder frequency</span>
                    <span className="setting-row__description">
                      How long to wait before recommending missing tools again.
                    </span>
                  </div>
                  <div className="setting-row__control component-reminder-controls">
                    <Select
                      size="compact"
                      aria-label="Reminder frequency"
                      value={String(reminderPrefs.intervalDays)}
                      onChange={(e) =>
                        void handleChangeReminderInterval(Number(e.target.value) as ReminderIntervalDays)
                      }
                      options={[
                        { value: '7', label: 'Every 7 days' },
                        { value: '14', label: 'Every 14 days' },
                        { value: '30', label: 'Every 30 days' },
                      ]}
                    />
                    {(reminderPrefs.snoozedUntil > Date.now() || reminderPrefs.suppressedIds.length > 0) && (
                      <Button size="compact" variant="ambient" onClick={() => void handleResetReminders()}>
                        Reset schedule
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
};
