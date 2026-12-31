import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Wrench, ChevronDown, ChevronRight, AlertTriangle } from 'lucide-react';

/**
 * One-click install for FFmpeg, phrased for people who have never heard of it.
 *
 * FFmpeg is needed for real work — identifying audio codecs, and remuxing audio
 * Chromium cannot decode — but none of that is the user's problem to understand.
 * The surface is a single button labelled in terms of the outcome. The tool
 * names, versions and install path live behind a disclosure for the people who
 * want them, which is the only audience for whom "FFmpeg" is a useful word.
 */

export const MediaComponentsCard: React.FC = () => {
  const [status, setStatus] = useState<{
    ffmpeg: boolean;
    ffprobe: boolean;
    bundled: boolean;
    systemNative: boolean;
    ffmpegPath?: string | null;
    ffprobePath?: string | null;
    skippedReason?: string;
  } | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<{ status: string; percent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const refresh = useCallback(async () => {
    const binaries = await window.cloudstream?.checkBinaries();
    if (binaries) {
      const ffmpegOrigin = binaries.origins?.ffmpeg;
      const ffprobeOrigin = binaries.origins?.ffprobe;
      setStatus({
        ffmpeg: binaries.ffmpeg,
        ffprobe: binaries.ffprobe,
        bundled: binaries.bundled.ffmpeg && binaries.bundled.ffprobe,
        systemNative: ffmpegOrigin?.origin === 'system' && ffprobeOrigin?.origin === 'system',
        ffmpegPath: ffmpegOrigin?.path,
        ffprobePath: ffprobeOrigin?.path,
        skippedReason: ffmpegOrigin?.skippedSystemReason ?? ffprobeOrigin?.skippedSystemReason,
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The download is ~100 MB; without live progress the dialog looks hung.
  useEffect(() => {
    const disposeProgress = window.cloudstream?.onBinarySetupProgress(setProgress);
    const disposeDeps = window.cloudstream?.onDependenciesChanged?.((snap) => {
      const ffmpeg = snap.items.find((item) => item.id === 'ffmpeg');
      if (ffmpeg && (ffmpeg.state === 'ready' || ffmpeg.state === 'not-installed')) {
        void refresh();
      }
    });
    return () => {
      disposeProgress?.();
      disposeDeps?.();
    };
  }, [refresh]);

  const install = useCallback(async () => {
    setInstalling(true);
    setError(null);
    const response = await window.cloudstream?.setupFfmpeg();
    setInstalling(false);
    setProgress(null);

    if (!response?.ok) setError(response?.message ?? 'Installation failed.');
    await refresh();
  }, [refresh]);

  const installed = Boolean(status?.ffmpeg && status?.ffprobe);
  const bundled = Boolean(status?.bundled);
  const systemNative = Boolean(status?.systemNative);

  return (
    <div className="settings-card">
      <div className="settings-card__head">
        <Wrench size={16} style={{ color: 'var(--accent-light)' }} />
        <h3>Media Components</h3>
        {installed && (
          <span className="settings-card__badge">
            <Check size={12} /> {systemNative ? 'System Native' : bundled ? 'Included' : 'Installed'}
          </span>
        )}
      </div>

      <p className="muted">
        {installed
          ? systemNative
            ? 'Using FFmpeg and FFprobe already installed on your system. Nothing to download.'
            : bundled
              ? 'These ship with the app, so wider format support works out of the box. Nothing to install.'
              : 'Everything needed for wider format support is installed. Media with unusual audio will play normally.'
          : 'Some media uses audio formats the built-in player cannot decode on its own. Installing these components fixes that, and improves download handling.'}
      </p>

      {installing && progress && (
        <div className="settings-card__progress">
          <div className="settings-card__progress-bar">
            <div style={{ width: `${Math.max(2, progress.percent)}%` }} />
          </div>
          <span className="muted">{progress.status}</span>
        </div>
      )}

      {error && (
        <p className="settings-card__error">
          <AlertTriangle size={14} /> {error}
        </p>
      )}

      <button
        className={`btn ${installed ? 'btn-secondary' : 'btn-primary'}`}
        onClick={install}
        disabled={installing}
      >
        {installing ? <Loader2 className="spin" size={15} /> : <Wrench size={15} />}
        <span>
          {installing
            ? 'Installing…'
            : installed
              ? 'Reinstall components'
              : 'Install required media components'}
        </span>
      </button>

      <button
        className="settings-card__disclosure"
        onClick={() => setShowAdvanced((v) => !v)}
      >
        {showAdvanced ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        Technical details
      </button>

      {showAdvanced && (
        <div className="settings-card__advanced">
          <p>
            Installs static <code>ffmpeg</code> and <code>ffprobe</code> builds for
            your platform into the app's private <code>bin</code> directory. Nothing
            is added to <code>PATH</code> and no system component is modified.
          </p>
          <ul>
            <li>
              ffmpeg: {status?.ffmpeg ? status.ffmpegPath ?? 'present' : 'not installed'}
            </li>
            <li>
              ffprobe: {status?.ffprobe ? status.ffprobePath ?? 'present' : 'not installed'}
            </li>
          </ul>
          {status?.skippedReason && <p className="muted">Note: {status.skippedReason}</p>}
          <p>
            <code>ffprobe</code> identifies the audio codec in a stream, which is
            what tells "this file has no audio" apart from "this audio codec
            cannot be decoded here" — identical silence otherwise.
          </p>
        </div>
      )}
    </div>
  );
};
