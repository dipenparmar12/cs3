import { classifyFailure, isScoredFailure } from '../cs3/failureTaxonomy.ts';
import type { FailureKind } from '../../src/types/analytics.ts';
import type { SourceStage, playbackKept, playbackLinkTypes } from '../../src/types/telemetry.ts';
import type { SourceOrigin } from './sourceNames.ts';
import type { Telemetry } from './telemetry.ts';
import type { NamedSource } from './usageCounts.ts';

/**
 * Turns what the app's services already know into usage counts.
 *
 * One rule for every method: take the outcome, never the subject. A search
 * arrives here as "found, 2.3 s, 40 sources asked", a playback as "played,
 * third source, HLS". The words, the title and the address stay with the
 * caller, so no change here can start sending them.
 */

export interface SearchEnd {
  id: string;
  cancelled?: boolean;
  outcomes: readonly { kind: string; state: string; count: number }[];
}

export interface PlaybackEnd {
  /** Absent when nothing was ever asked to play: a source list that was only looked at. */
  openedAt?: number;
  playedAt?: number;
  failed: boolean;
  sourcesTried: number;
  link?: { isM3u8?: boolean; isDash?: boolean; directUrl?: string; magnet?: string; torrentUrl?: string; infoHash?: string };
}

/** An extension that was being installed, or replaced by a newer version of itself. */
export interface InstallTarget {
  internalName: string;
  repositoryUrl?: string;
  version?: number;
  update: boolean;
}

/** This computer refused the file: a full disk or a locked one says nothing about the source. */
const localFileError = /\b(?:ENOSPC|EACCES|EPERM|EBUSY|EROFS|EMFILE)\b/;

interface Options {
  telemetry: Pick<Telemetry, 'source' | 'result'>;
  name: (origin: SourceOrigin) => NamedSource;
  /** True for a failure caused by the viewer's own connection (`localOutage.ts`). */
  excuses?: (source: string, kind: FailureKind) => boolean;
  now?: () => number;
}

/** Searches remembered as already counted. More than are ever open at once. */
const maxSearches = 200;

export class UsageReporter {
  private readonly options: Options;
  private readonly now: () => number;
  private readonly searches = new Map<string, number | 'counted'>();

  constructor(options: Options) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  /** One provider's attempt, as `ProviderAnalytics` counted it after its own filters. */
  provider(origin: SourceOrigin, stage: SourceStage, outcome: 'success' | 'empty' | 'failure',
    detail: { ms?: number; reason?: FailureKind } = {}): void {
    this.options.telemetry.source({
      source: this.options.name(origin), stage,
      outcome: outcome === 'success' ? 'worked' : outcome === 'empty' ? 'nothing' : 'failed',
      reason: detail.reason, ms: detail.ms,
    });
  }

  /** A repository's list was read, or could not be. */
  repository(url: string, end: { ms: number; extensions: number; error?: string }): void {
    if (end.error !== undefined && !this.counts(url, end.error)) return;
    this.options.telemetry.source({
      source: this.options.name({ repositoryId: url }), stage: 'index', ms: end.ms,
      outcome: end.error !== undefined ? 'failed' : end.extensions > 0 ? 'worked' : 'nothing',
      reason: end.error === undefined ? undefined : classifyFailure(end.error),
    });
  }

  /** An extension was installed or updated, or could not be. */
  installed(target: InstallTarget, end: { ok: boolean; message?: string; ms: number }): void {
    if (!end.ok && !this.counts(target.internalName, end.message)) return;
    this.options.telemetry.source({
      source: this.options.name({
        // An archive from a file has no repository; `sideloaded` is on no list, so it stays unnamed.
        repositoryId: target.repositoryUrl || 'sideloaded',
        extensionInternalName: target.internalName, version: target.version,
      }),
      stage: target.update ? 'update' : 'install', ms: end.ms,
      outcome: end.ok ? 'worked' : 'failed', reason: end.ok ? undefined : classifyFailure(end.message),
    });
  }

  searchStarted(id: string): void {
    if (this.searches.has(id)) return;
    if (this.searches.size >= maxSearches) this.searches.delete(this.searches.keys().next().value!);
    this.searches.set(id, this.now());
  }

  /** Called with every last snapshot of a search; only the first counts. */
  searchEnded(search: SearchEnd): void {
    const started = this.searches.get(search.id);
    if (typeof started !== 'number') return;
    this.searches.set(search.id, 'counted');
    // A catalogue knows every title. Whether something can be watched is up to the sources.
    const sources = search.outcomes.filter((entry) => entry.kind !== 'catalogue' && entry.state !== 'unsupported');
    const asked = sources.filter((entry) => entry.state !== 'pending');
    this.options.telemetry.result('desktop_search_result', {
      outcome: asked.some((entry) => entry.count > 0) ? 'found' : search.cancelled ? 'stopped' : 'nothing',
      duration_ms: Math.min(3_600_000, Math.max(0, this.now() - started)),
      sources_asked: asked.length,
      sources_failed: asked.filter((entry) => entry.state === 'failed').length,
    });
  }

  /** The player closed. */
  playbackEnded(end: PlaybackEnd): void {
    if (!end.openedAt) return;
    const played = end.playedAt !== undefined;
    this.options.telemetry.result('desktop_playback_result', {
      outcome: played ? 'played' : end.failed ? 'failed' : 'left',
      link_type: linkType(end.link),
      sources_tried: Math.min(1_000, end.sourcesTried),
      ...(played ? {
        startup_ms: Math.min(3_600_000, Math.max(0, end.playedAt! - end.openedAt)),
        kept: keptFor(this.now() - end.playedAt!),
      } : {}),
    });
  }

  private counts(source: string, message: string | undefined): boolean {
    const kind = classifyFailure(message);
    return isScoredFailure(kind) && !localFileError.test(message ?? '') && !this.options.excuses?.(source, kind);
  }
}

export function linkType(link: PlaybackEnd['link']): (typeof playbackLinkTypes)[number] {
  if (!link) return 'other';
  if (link.isDash) return 'dash';
  if (link.isM3u8) return 'hls';
  if (link.directUrl) return 'file';
  return link.magnet || link.torrentUrl || link.infoHash ? 'torrent' : 'other';
}

/** How long the player stayed open after the picture came: closed at once usually means the wrong thing. */
export function keptFor(ms: number): (typeof playbackKept)[number] {
  return ms < 60_000 ? 'under_1_min' : ms <= 300_000 ? '1_to_5_min' : 'over_5_min';
}
