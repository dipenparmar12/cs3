import type { ExtensionJob } from '../../../electron/cs3/extensionJobs';

export interface JobCounts {
  waiting: number;
  downloading: number;
  /** Checked and loaded, once the file is here. */
  installing: number;
  /** Everything without a download: uninstalling, reading a repository. */
  working: number;
  done: number;
  failed: number;
  /** 0 to 100 over the whole list; a cancelled job is no part of it. */
  percent: number;
}

/** From here on a job checks and loads its file (`pluginManager.ts` `downloadPluginArtifact`). */
const DOWNLOADED = 85;

export function countJobs(jobs: ReadonlyArray<Pick<ExtensionJob, 'state' | 'kind' | 'percent'>>): JobCounts {
  const counts: JobCounts = { waiting: 0, downloading: 0, installing: 0, working: 0, done: 0, failed: 0, percent: 0 };
  let whole = 0;
  let behind = 0;
  for (const { state, kind, percent = 0 } of jobs) {
    if (state === 'cancelled') continue;
    whole += 1;
    behind += state === 'done' || state === 'failed' ? 100 : percent;
    if (state === 'queued') counts.waiting += 1;
    else if (state === 'done') counts.done += 1;
    else if (state === 'failed') counts.failed += 1;
    else if (kind !== 'install' && kind !== 'update') counts.working += 1;
    else if (percent < DOWNLOADED) counts.downloading += 1;
    else counts.installing += 1;
  }
  counts.percent = whole > 0 ? Math.round(behind / whole) : 0;
  return counts;
}

/** One line: only what there is any of. */
export function jobsLine(counts: JobCounts): string {
  const { waiting, downloading, installing, working, done, failed } = counts;
  const busy = waiting + downloading + installing + working > 0;
  if (!busy && failed === 0) return done > 0 ? `All done: ${done} finished` : 'Nothing running';
  return [
    downloading > 0 && `Downloading ${downloading}`,
    installing > 0 && `Installing ${installing}`,
    working > 0 && `Working on ${working}`,
    waiting > 0 && `${waiting} waiting`,
    done > 0 && `${done} done`,
    failed > 0 && `${failed} failed`,
  ].filter(Boolean).join(' · ');
}
