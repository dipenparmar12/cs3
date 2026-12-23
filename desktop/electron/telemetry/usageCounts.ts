import {
  sourceFailureReasons, sourceStages, telemetryCounts, telemetryFeatures, unlistedSource,
  type DesktopEvent, type DesktopEventName, type SourceFailureReason, type SourceStage, type TelemetryFeature,
} from '../../src/types/telemetry.ts';

/**
 * What happened, summed on this computer before anything is sent.
 *
 * One search asks up to a few hundred providers, and the relay may forward
 * 20,000 requests a day for every viewer together. So an attempt is a number in
 * a row here, and the row is what leaves: one per source, stage and version.
 *
 * Holds names and numbers only. What was searched for or opened never reaches
 * this file, so it cannot be kept by accident.
 */

/** A source as it may be named outside this computer. See `sourceNames.ts`. */
export interface NamedSource {
  repository: string;
  extension: string;
  provider: string;
  version?: number;
}

export interface SourceAttempt {
  source: NamedSource;
  stage: SourceStage;
  outcome: 'worked' | 'nothing' | 'failed';
  reason?: string;
  ms?: number;
}

interface SourceRow {
  source: NamedSource;
  stage: SourceStage;
  worked: number;
  nothing: number;
  failed: number;
  ms: number;
  reasons: Partial<Record<SourceFailureReason, number>>;
}

export interface CountedEvent {
  name: DesktopEventName;
  params: Partial<DesktopEvent['params']>;
}

/** Rows kept at most. A viewer with more sources than this loses the least used. */
export const maxSourceRows = 1_500;
/** Rows sent in one go: four batches. The rest wait for the next. */
export const maxRowsPerSend = 100;

/** What says most about whether a source works comes first; a search it had nothing for comes last. */
const stageOrder: Record<SourceStage, number> = {
  playback: 0, links: 1, index: 2, install: 3, update: 4, download: 5, detail: 6, search: 7,
};

function reasonOf(value: string | undefined): SourceFailureReason {
  return sourceFailureReasons.find((reason) => reason === value) ?? 'other';
}

export class UsageCounts {
  private features = new Map<TelemetryFeature, number>();
  private sources = new Map<string, SourceRow>();

  get empty(): boolean {
    return this.features.size === 0 && this.sources.size === 0;
  }

  addFeature(feature: TelemetryFeature): void {
    this.features.set(feature, Math.min(telemetryCounts.uses, (this.features.get(feature) ?? 0) + 1));
  }

  addSource({ source, stage, outcome, reason, ms }: SourceAttempt): void {
    if (!sourceStages.includes(stage)) return;
    const key = JSON.stringify([source.repository, source.extension, source.provider, source.version ?? null, stage]);
    let row = this.sources.get(key);
    if (!row) {
      if (this.sources.size >= maxSourceRows) this.dropLeastUsed();
      row = { source, stage, worked: 0, nothing: 0, failed: 0, ms: 0, reasons: {} };
      this.sources.set(key, row);
    }
    row[outcome]++;
    if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) row.ms += Math.round(ms);
    if (outcome === 'failed') {
      const kind = reasonOf(reason);
      row.reasons[kind] = (row.reasons[kind] ?? 0) + 1;
    }
  }

  /** Takes what is ready to go out. What does not fit stays for the next time. */
  take(limit = maxRowsPerSend): CountedEvent[] {
    const events: CountedEvent[] = [...this.features].map(([feature, uses]) => ({
      name: 'desktop_feature_used', params: { feature, uses },
    }));
    this.features.clear();
    const rows = [...this.sources].sort(([, a], [, b]) =>
      stageOrder[a.stage] - stageOrder[b.stage] || b.failed - a.failed || attempts(b) - attempts(a));
    for (const [key, row] of rows.slice(0, limit)) {
      this.sources.delete(key);
      events.push({ name: 'desktop_source_health', params: sourceParams(row) });
    }
    return events;
  }

  clear(): void {
    this.features.clear();
    this.sources.clear();
  }

  private dropLeastUsed(): void {
    let least: string | undefined;
    let fewest = Infinity;
    for (const [key, row] of this.sources) {
      if (attempts(row) < fewest) { least = key; fewest = attempts(row); }
    }
    if (least) this.sources.delete(least);
  }
}

function attempts(row: SourceRow): number {
  return row.worked + row.nothing + row.failed;
}

function sourceParams(row: SourceRow): CountedEvent['params'] {
  const cap = (field: keyof typeof telemetryCounts, value: number) => Math.min(telemetryCounts[field], value);
  const [main] = Object.entries(row.reasons).sort((a, b) => b[1] - a[1]);
  return {
    stage: row.stage,
    repository: row.source.repository, extension: row.source.extension, provider: row.source.provider,
    ...(row.source.version !== undefined && row.source.repository !== unlistedSource
      ? { extension_version: row.source.version } : {}),
    attempts: cap('attempts', attempts(row)), worked: cap('worked', row.worked),
    nothing_found: cap('nothing_found', row.nothing), failed: cap('failed', row.failed),
    failure_reason: (main?.[0] as SourceFailureReason | undefined) ?? 'none',
    response_total_ms: cap('response_total_ms', row.ms),
  };
}

export function isTelemetryFeature(value: unknown): value is TelemetryFeature {
  return telemetryFeatures.includes(value as TelemetryFeature);
}
