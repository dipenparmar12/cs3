import { createHash } from 'node:crypto';
import type { DatastoreManager } from '../datastore.ts';
import type { PlaybackRuntimeReport, SourceCapabilityModel } from '../../src/types/media.ts';
import { isPrivateSession } from '../cs3/privacyMode.ts';
import { activeProfileId, currentProfileId } from '../profiles/profileContext.ts';

const KEY = 'media_recovery_v1';
const HANDLER = 'progressive-ffmpeg-v1';
const TTL = 7 * 24 * 60 * 60_000;

interface Evidence {
  key: string;
  handler: typeof HANDLER;
  plan: 'FULL_TRANSCODE' | 'AUDIO_TRANSCODE';
  failure: 'renderer';
  verified: number;
  seenAt: number;
}

interface Trial {
  key: string;
  profile: string;
  epoch: number;
  video: boolean;
  proven: boolean;
}

/** Only an exact, current clear-media measurement can authorize a preference.
 * The key combines the profile-scoped inspection digest and execution context.
 * No source address, provider name, binary path or media tag goes to disk. */
export function recoveryKey(source: string, revision: string, runtime: string, model: SourceCapabilityModel) {
  const meta = model.metadata;
  if (!source || !revision || !runtime || !meta || model.transport !== 'progressive' ||
      model.inspectionStatus !== 'inspected' || model.drm.type !== 'none' ||
      model.requiresEmeDecryption || model.failure || model.recovery || model.languagesUnverified) return;
  const audio = meta.audio.find(a => a.index === model.transformationPlan.selectedAudioIndex);
  const video = meta.video;
  if (!video && !audio) return;
  return createHash('sha256').update(JSON.stringify([
    HANDLER, currentProfileId(), source, revision, runtime, model.transport,
    model.requiredStrategy, model.supportsRangeRequests, meta.formatName, meta.durationSeconds, meta.sizeBytes,
    video?.codec, video?.profile, video?.pixelFormat, video?.width, video?.height, video?.bitDepth,
    video?.isHdr, video?.dolbyVisionProfile, audio?.index, audio?.codec, audio?.channels, audio?.language,
  ])).digest('hex');
}

/** One safe preference on a forced renderer retry. Disk records are data,
 * never executable instructions, FFmpeg arguments or URLs. */
export class RecoveryHistory {
  private store: DatastoreManager;
  private pending = new Map<string, Trial>();
  private epoch = 0;

  constructor(store: DatastoreManager) {
    this.store = store;
  }

  private read(): Evidence[] {
    const entries = this.store.getObject<Evidence[]>(KEY, []);
    const now = Date.now();
    if (!Array.isArray(entries)) return [];
    return entries.slice(0, 128).filter(row => row?.handler === HANDLER &&
      (row.plan === 'FULL_TRANSCODE' || row.plan === 'AUDIO_TRANSCODE') && row.failure === 'renderer' &&
      typeof row.key === 'string' && /^[a-f0-9]{64}$/.test(row.key) &&
      Number.isSafeInteger(row.verified) && row.verified > 0 &&
      Number.isSafeInteger(row.seenAt) && row.seenAt <= now && now - row.seenAt < TTL);
  }

  begin(key: string, video: boolean): Trial | undefined {
    if (!/^[a-f0-9]{64}$/.test(key) || isPrivateSession() || currentProfileId() !== activeProfileId()) return;
    try {
      const proven = this.read().some(entry => entry.key === key &&
        entry.plan === (video ? 'FULL_TRANSCODE' : 'AUDIO_TRANSCODE'));
      return { key, video, proven, profile: currentProfileId(), epoch: this.epoch };
    } catch { return; }
  }

  watch(id: string, trial: Trial): boolean {
    if (trial.epoch !== this.epoch || isPrivateSession() || trial.profile !== activeProfileId()) return false;
    if (this.pending.size >= 16) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(id, trial);
    return true;
  }

  report(id: string, report: PlaybackRuntimeReport): void {
    const trial = this.pending.get(id);
    if (!trial) return;
    this.pending.delete(id);
    if (trial.profile !== currentProfileId() || trial.profile !== activeProfileId() || isPrivateSession()) return;
    const { advancedSeconds, presentedFrames, playbackSeconds, firstFrameMs } = report;
    const verified = Number.isFinite(firstFrameMs) && firstFrameMs > 0 &&
      Number.isFinite(playbackSeconds) && playbackSeconds >= 5 &&
      Number.isFinite(advancedSeconds) && advancedSeconds! >= 5 &&
      (!trial.video || (Number.isSafeInteger(presentedFrames) && presentedFrames! > 1)) &&
      (!report.mismatchWarning || report.mismatchWarning === 'kept-watching');
    if (!verified && !report.mediaError) return;
    try {
      const entries = this.read();
      const previous = entries.find(row => row.key === trial.key);
      const rest = entries.filter(row => row.key !== trial.key);
      if (!report.mediaError) rest.unshift({
        key: trial.key, handler: HANDLER, failure: 'renderer', plan: trial.video ? 'FULL_TRANSCODE' : 'AUDIO_TRANSCODE',
        verified: (previous?.verified ?? 0) + 1, seenAt: Date.now(),
      });
      // A contradictory playback error can remove a preference. It never
      // marks an entire provider, format or runtime as incompatible.
      this.store.setObject(KEY, rest.slice(0, 128));
    } catch { /* Cache persistence is optional for playback. */ }
  }

  discardPending(): void {
    this.epoch++;
    this.pending.clear();
  }

  clear(): void {
    this.discardPending();
    this.store.setObject(KEY, []);
  }
}
