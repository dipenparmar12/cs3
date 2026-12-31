/**
 * Extension work that runs behind the screen rather than in front of it.
 *
 * The extensions screen used to hold one `busy` key for the whole page, and
 * every Install, Add and Install-all button was disabled while it was set. So
 * installing five extensions was five rounds of click, wait for the download,
 * the translation and the JVM load, then find the next row — and leaving the
 * screen in the meantime lost the progress bar with nothing to say the work was
 * still going.
 *
 * This is a queue in the main process instead. A press enqueues and returns at
 * once; the renderer draws from snapshots of the whole queue, so any number of
 * presses can be pending and the state survives navigating away. Four things
 * about it are load-bearing:
 *
 * - **One job per target.** Pressing Install twice, or Install on a row an
 *   Install-all has already queued, joins the job that exists. Two installs of
 *   one archive racing each other would be two renames onto one file.
 * - **Concurrency is for the network, not the JVM.** Several downloads run at
 *   once; `PluginManager.installPlugin` serialises the part that places the
 *   archive and loads it, because provider loading cannot be parallelised
 *   (providers self-register into a global, and overlapping loads steal each
 *   other's registrations).
 * - **A failed job stays visible with its reason and a retry.** A failure that
 *   vanishes when the next job starts is indistinguishable from success.
 * - **Snapshots are whole state, never deltas** — the repository rule, for the
 *   reason it exists: a renderer rebuilding a queue from events is how two
 *   views of one queue come to disagree.
 *
 * Pure apart from the injected runner, so the scheduling is tested without a
 * JVM, a network or Electron.
 */
import type { SitePlugin } from '../../src/types/plugin';

export type ExtensionJobRequest =
  /** `bulk`: part of an action on many, so what the viewer excluded is skipped, asked when it starts. */
  | {
      kind: 'install';
      plugin: SitePlugin;
      repositoryUrl: string;
      bulk?: boolean;
      /** Part of "Install everything", which is counted as one run. */
      everything?: boolean;
      /** The viewer included this one although it was excluded: it is switched on once it has arrived. */
      switchOn?: boolean;
      /** Adult-only: skipped if adult content has been turned off since it was queued. */
      adult?: boolean;
    }
  | { kind: 'update'; internalName: string; name?: string; bulk?: boolean }
  | { kind: 'uninstall'; internalName: string; name?: string }
  | { kind: 'addRepository'; url: string; name?: string }
  | { kind: 'installRepository'; url: string; name?: string; limit?: number; bulk?: boolean };

export type ExtensionJobKind = ExtensionJobRequest['kind'];
export type ExtensionJobScope = ExtensionJobGroup | 'other';

export type ExtensionJobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface ExtensionJob {
  id: string;
  kind: ExtensionJobKind;
  /**
   * What the job acts on: `ext:<internalName>`, `repo:<url>` or `repo-add:<url>`.
   *
   * Install and update share a target on purpose — both replace one archive,
   * and letting them run side by side is the race the target exists to stop.
   */
  target: string;
  /** A name a person recognises, for the tray. */
  label: string;
  state: ExtensionJobState;
  /** 0–100 while running, when the runner reports it. */
  percent?: number;
  /** What it is doing now, in a few words. */
  step?: string;
  /** The outcome, once finished: success detail or the failure reason. */
  message?: string;
  enqueuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Repository URL this job belongs to, if known. */
  repositoryUrl?: string;
  /** Ended without doing anything, because the viewer excludes it; `message` says why. */
  skipped?: boolean;
  /** The run it is counted with. Each run has its own button; the rest is in the tray. */
  group?: ExtensionJobGroup;
}

/** Work counted together: every update, or one "Install everything". */
export type ExtensionJobGroup = 'updates' | 'everything';

/**
 * How far a group has got, from its first press while idle to its last job.
 *
 * Counted as jobs end, not from the list: the list forgets finished jobs, so
 * "120 of 1,050" cannot be read off it.
 */
export interface ExtensionJobBatch {
  total: number;
  done: number;
  failed: number;
  cancelled: number;
  /** Passed by because the viewer excludes them: neither installed nor failed. */
  skipped?: number;
}

export interface ExtensionJobsSnapshot {
  jobs: ExtensionJob[];
  queued: number;
  running: number;
  failed: number;
  /** The latest batch of each group; one with nothing left is finished. */
  batches?: Partial<Record<ExtensionJobGroup, ExtensionJobBatch>>;
}

/** Jobs of a batch that have not ended yet. */
export const batchLeft = (batch: ExtensionJobBatch): number =>
  batch.total - batch.done - batch.failed - batch.cancelled - (batch.skipped ?? 0);

export interface JobOutcome {
  ok: boolean;
  message: string;
  /** Nothing was done, on purpose. Counted apart, or a run says "installed" of what it left out. */
  skipped?: boolean;
}

export type JobProgress = { percent?: number; step?: string };

export type JobRunner = (
  request: ExtensionJobRequest,
  report: (progress: JobProgress) => void
) => Promise<JobOutcome>;

export interface ExtensionJobQueueOptions {
  run: JobRunner;
  /** Jobs running at once. Downloads overlap; the JVM step is serialised below. */
  concurrency?: number;
  /**
   * Optional dynamic limit computed from the configured concurrency (e.g.
   * throttled while a foreground search or player startup is active).
   */
  effectiveConcurrency?: (configured: number) => number;
  /** Receives the whole queue after every change. */
  notify?: (snapshot: ExtensionJobsSnapshot) => void;
  now?: () => number;
}

/** Finished jobs kept so the tray can say what happened, oldest dropped first. */
const MAX_FINISHED = 60;

/**
 * Failures are counted apart and kept far longer: a run of a thousand dropped
 * its first failures, reason and Retry with them, sixty successes later.
 */
const MAX_FAILED = 1000;

/**
 * How many installs and updates run side by side, chosen on the Updates tab or
 * in Settings → Sources (one stored value, `UpdateSettings.concurrency`).
 *
 * Twenty at most, on purpose. Every job downloads one archive, nearly always
 * from the same few hosts (GitHub raw files and releases), and the runtime then
 * translates the archives one after another (`DexTranslator` serializes them).
 * Past twenty, extra jobs only wait on that runtime and those hosts, and a
 * burst of a hundred requests from one address is what gets it refused, which
 * turns a slow run into a list of failed updates.
 */
export const MIN_JOB_CONCURRENCY = 1;
export const DEFAULT_JOB_CONCURRENCY = 5;
export const MAX_JOB_CONCURRENCY = 20;

/** Every count that can be chosen, smallest first. */
export const JOB_CONCURRENCY_CHOICES: readonly number[] = Array.from(
  { length: MAX_JOB_CONCURRENCY - MIN_JOB_CONCURRENCY + 1 },
  (_, i) => MIN_JOB_CONCURRENCY + i
);

/**
 * The short list the Updates tab's settings menu offers (it shares that menu,
 * so five rows), with the current count added when it was set to something
 * else in Settings, so the menu always shows the pick. Settings offers 1–20.
 */
export function quickConcurrencyChoices(current: number): number[] {
  const picks = new Set([1, 3, DEFAULT_JOB_CONCURRENCY, 10, MAX_JOB_CONCURRENCY]);
  picks.add(clampJobConcurrency(current));
  return [...picks].sort((a, b) => a - b);
}

export function clampJobConcurrency(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_JOB_CONCURRENCY;
  return Math.max(MIN_JOB_CONCURRENCY, Math.min(MAX_JOB_CONCURRENCY, Math.round(value)));
}

export function targetOf(request: ExtensionJobRequest): string {
  switch (request.kind) {
    case 'install':
      return `ext:${request.plugin.internalName}`;
    case 'update':
    case 'uninstall':
      return `ext:${request.internalName}`;
    // Separate targets: adding is one cheap fetch, and pressing Install all
    // while an Add is still running must install, not quietly join the Add.
    case 'addRepository':
      return `repo-add:${request.url}`;
    case 'installRepository':
      return `repo:${request.url}`;
  }
}

function labelOf(request: ExtensionJobRequest): string {
  switch (request.kind) {
    case 'install':
      return request.plugin.name || request.plugin.internalName;
    case 'update':
    case 'uninstall':
      return request.name || request.internalName;
    case 'addRepository':
    case 'installRepository':
      return request.name || request.url;
  }
}

function groupOf(request: ExtensionJobRequest): ExtensionJobGroup | undefined {
  if (request.kind === 'update') return 'updates';
  return request.kind === 'install' && request.everything ? 'everything' : undefined;
}

const inScope = (job: ExtensionJob, scope: ExtensionJobScope | undefined): boolean =>
  !scope || scope === (job.group ?? 'other');

const isActive = (job: ExtensionJob) => job.state === 'queued' || job.state === 'running';

/**
 * Whether a second request may join an active job on the same target.
 *
 * Install and update both put an archive in place, so a press of either joins
 * the other. Uninstall is the opposite act: joining it to an install would
 * report one as the other, and queuing it behind would race the same file —
 * so it is refused while the other runs, and says why.
 */
function joins(active: ExtensionJobKind, incoming: ExtensionJobKind): boolean {
  if (active === incoming) return true;
  const replaces = (kind: ExtensionJobKind) => kind === 'install' || kind === 'update';
  return replaces(active) && replaces(incoming);
}

const DOING: Record<ExtensionJobKind, string> = {
  install: 'being installed',
  update: 'being updated',
  uninstall: 'being uninstalled',
  addRepository: 'being added',
  installRepository: 'being installed',
};

/** A request the queue would not take, and why. */
export interface RefusedRequest {
  target: string;
  label: string;
  reason: string;
}

export class ExtensionJobQueue {
  private readonly run: JobRunner;
  private concurrency: number;
  private readonly effectiveConcurrency?: (configured: number) => number;
  private readonly notify?: (snapshot: ExtensionJobsSnapshot) => void;
  private readonly now: () => number;

  private jobs: ExtensionJob[] = [];
  /** O(1) index of queued/running jobs by target to avoid O(N²) scans on bulk enqueue and progress ticks. */
  private activeByTarget = new Map<string, ExtensionJob>();
  private requests = new Map<string, ExtensionJobRequest>();
  /** Requests for finished jobs, kept so Retry does not need the renderer to resend them. */
  private retained = new Map<string, ExtensionJobRequest>();
  private batches: Partial<Record<ExtensionJobGroup, ExtensionJobBatch>> = {};
  /** The batch each grouped job counts towards. */
  private batchOf = new Map<string, ExtensionJobBatch>();
  /** Jobs of "Install everything" that were pressed by themselves since. */
  private hurried = new Set<string>();
  private sequence = 0;
  private idleWaiters: Array<() => void> = [];
  /** Callers waiting on particular jobs, with the final records collected so far. */
  private settleWaiters: Array<{
    ids: string[];
    records: Map<string, ExtensionJob>;
    resolve: (jobs: ExtensionJob[]) => void;
  }> = [];

  constructor(options: ExtensionJobQueueOptions) {
    this.run = options.run;
    this.concurrency = clampJobConcurrency(options.concurrency);
    this.effectiveConcurrency = options.effectiveConcurrency;
    this.notify = options.notify;
    this.now = options.now ?? Date.now;
  }

  public getConcurrency(): number {
    return this.concurrency;
  }

  /** Effective parallel job limit right now, accounting for foreground priority. */
  public getEffectiveConcurrency(): number {
    if (!this.effectiveConcurrency) return this.concurrency;
    const raw = this.effectiveConcurrency(this.concurrency);
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return this.concurrency;
    return Math.max(0, Math.min(this.concurrency, Math.floor(raw)));
  }

  /** Updates the parallel job limit and immediately pumps waiting work if raised. */
  public setConcurrency(limit: number): void {
    const next = clampJobConcurrency(limit);
    if (next === this.concurrency) return;
    this.concurrency = next;
    this.pump();
  }

  /** Re-evaluates adaptive concurrency (called when foreground activity changes). */
  public refreshConcurrency(): void {
    this.pump();
  }

  /**
   * Adds work and returns at once.
   *
   * A request for a target that already has a queued or running job joins it
   * rather than adding a second; the returned ids name whichever job will do
   * the work, in request order. A request that conflicts with the active job
   * (an uninstall during an install) is refused and listed in `refused`.
   */
  public enqueue(requests: ExtensionJobRequest[]): {
    ids: string[];
    refused: RefusedRequest[];
    snapshot: ExtensionJobsSnapshot;
  } {
    const ids: string[] = [];
    const refused: RefusedRequest[] = [];
    for (const request of requests) {
      const target = targetOf(request);
      const existing = this.activeByTarget.get(target);
      if (existing && !joins(existing.kind, request.kind)) {
        refused.push({
          target,
          label: labelOf(request),
          reason: `${existing.label} is ${DOING[existing.kind]}. Try again when that finishes.`,
        });
        continue;
      }
      if (existing) {
        if (existing.state === 'queued') this.hurry(existing, request);
        ids.push(existing.id);
        continue;
      }
      const id = `job-${++this.sequence}`;
      const repoUrl =
        request.kind === 'install'
          ? request.repositoryUrl
          : request.kind === 'addRepository' || request.kind === 'installRepository'
            ? request.url
            : undefined;
      const job: ExtensionJob = {
        id,
        kind: request.kind,
        target,
        label: labelOf(request),
        state: 'queued',
        enqueuedAt: this.now(),
        repositoryUrl: repoUrl,
        group: groupOf(request),
      };
      this.jobs.push(job);
      this.activeByTarget.set(target, job);
      this.requests.set(id, request);
      this.count(id, request);
      ids.push(id);
    }
    this.pump();
    this.changed();
    return { ids, refused, snapshot: this.snapshot() };
  }

  /**
   * One of a thousand that is pressed by itself goes next, as the viewer's own
   * install: it is still counted with its run, but nothing skips it.
   */
  private hurry(job: ExtensionJob, request: ExtensionJobRequest): void {
    const waiting = this.requests.get(job.id);
    if (waiting?.kind !== 'install' || !waiting.everything) return;
    if (request.kind !== 'install' || request.everything || request.bulk) return;
    this.requests.set(job.id, { ...request, everything: true });
    this.hurried.add(job.id);
  }

  /** Adds a job to its group's batch, starting a new one when the last has ended. */
  private count(id: string, request: ExtensionJobRequest): void {
    const group = groupOf(request);
    if (!group) return;
    let batch = this.batches[group];
    if (!batch || batchLeft(batch) === 0) {
      batch = { total: 0, done: 0, failed: 0, cancelled: 0 };
      this.batches[group] = batch;
    }
    batch.total++;
    this.batchOf.set(id, batch);
  }

  private countEnd(job: ExtensionJob): void {
    const batch = this.batchOf.get(job.id);
    if (batch && job.skipped) batch.skipped = (batch.skipped ?? 0) + 1;
    else if (batch && (job.state === 'done' || job.state === 'failed' || job.state === 'cancelled')) batch[job.state]++;
  }

  /** A job tried again while its batch runs is that batch's job again, not one more. */
  private uncount(job: ExtensionJob): void {
    const batch = this.batchOf.get(job.id);
    this.batchOf.delete(job.id);
    if (!batch || batchLeft(batch) === 0 || (job.state !== 'failed' && job.state !== 'cancelled')) return;
    batch[job.state]--;
    batch.total--;
  }

  /** Cancels a job that has not started. A running job is left to finish. */
  public cancel(id: string): ExtensionJobsSnapshot {
    const job = this.jobs.find((entry) => entry.id === id);
    if (job && job.state === 'queued') {
      job.state = 'cancelled';
      job.finishedAt = this.now();
      this.activeByTarget.delete(job.target);
      this.keepForRetry(id);
      this.noteFinished(job);
      this.trim();
      this.changed();
      this.settleIfIdle();
    }
    return this.snapshot();
  }

  /** Cancels everything still waiting — "stop after the current ones". */
  public cancelQueued(scope?: ExtensionJobScope): ExtensionJobsSnapshot {
    let touched = false;
    for (const job of this.jobs) {
      if (job.state !== 'queued' || !inScope(job, scope)) continue;
      job.state = 'cancelled';
      job.finishedAt = this.now();
      this.activeByTarget.delete(job.target);
      this.keepForRetry(job.id);
      this.noteFinished(job);
      touched = true;
    }
    if (touched) {
      this.trim();
      this.changed();
      this.settleIfIdle();
    }
    return this.snapshot();
  }

  /** Runs failed or cancelled jobs again, each as a new job for the same target. */
  public retry(ids: string | readonly string[]): ExtensionJobsSnapshot {
    const requests: ExtensionJobRequest[] = [];
    for (const id of typeof ids === 'string' ? [ids] : ids) {
      const job = this.jobs.find((entry) => entry.id === id);
      const request = job ? this.retained.get(id) : undefined;
      if (!job || !request || isActive(job)) continue;
      this.jobs = this.jobs.filter((entry) => entry.id !== id);
      this.retained.delete(id);
      this.uncount(job);
      requests.push(request);
    }
    return requests.length > 0 ? this.enqueue(requests).snapshot : this.snapshot();
  }

  /** Forgets finished jobs. Queued and running ones are untouched. */
  public clearFinished(scope?: ExtensionJobScope): ExtensionJobsSnapshot {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((job) => {
      if (isActive(job) || !inScope(job, scope)) return true;
      this.retained.delete(job.id);
      this.batchOf.delete(job.id);
      return false;
    });
    if (this.jobs.length !== before) this.changed();
    return this.snapshot();
  }

  /**
   * Progress for whatever job currently holds a target.
   *
   * Keyed on the target rather than the job id because the reporter is the
   * plugin manager's install-progress event, which knows the extension and
   * nothing about queues. Updates go through that path too, so one listener
   * covers both.
   */
  public progress(target: string, progress: JobProgress): void {
    const job = this.activeByTarget.get(target);
    if (!job || job.state !== 'running') return;
    let updated = false;
    if (progress.percent !== undefined) {
      const clamped = Math.max(0, Math.min(100, progress.percent));
      if (job.percent !== clamped) {
        job.percent = clamped;
        updated = true;
      }
    }
    if (progress.step && job.step !== progress.step) {
      job.step = progress.step;
      updated = true;
    }
    if (updated) this.changed();
  }

  public snapshot(): ExtensionJobsSnapshot {
    const jobs = this.jobs.map((job) => ({ ...job }));
    return {
      jobs,
      queued: jobs.filter((job) => job.state === 'queued').length,
      running: jobs.filter((job) => job.state === 'running').length,
      failed: jobs.filter((job) => job.state === 'failed').length,
      batches: Object.fromEntries(Object.entries(this.batches).map(([group, batch]) => [group, { ...batch }])),
    };
  }

  /**
   * Resolves once every one of these jobs has finished, with its final record.
   *
   * For a caller that queued work and must report on exactly that work — the
   * automatic update pass, which says "updated 5, 2 failed" for its own jobs
   * and not for whatever else the viewer queued meanwhile. Captured as each
   * finishes, so trimming old records cannot lose one. An id the queue does not
   * know is treated as finished and left out.
   */
  public whenSettled(ids: string[]): Promise<ExtensionJob[]> {
    const records = new Map<string, ExtensionJob>();
    const pending = ids.filter((id) => {
      const job = this.jobs.find((entry) => entry.id === id);
      if (job && isActive(job)) return true;
      if (job) records.set(id, { ...job });
      return false;
    });
    if (pending.length === 0) return Promise.resolve(ids.flatMap((id) => records.get(id) ?? []));
    return new Promise((resolve) => this.settleWaiters.push({ ids, records, resolve }));
  }

  /** Resolves once nothing is queued or running. For tests and shutdown. */
  public whenIdle(): Promise<void> {
    if (!this.jobs.some(isActive)) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    const limit = this.getEffectiveConcurrency();
    let running = this.jobs.filter((job) => job.state === 'running').length;
    if (running >= limit) return;
    // Anything pressed by itself goes before the thousand nobody is waiting on.
    const canWait = (job: ExtensionJob) => job.group === 'everything' && !this.hurried.has(job.id);
    for (const job of [...this.jobs.filter((job) => !canWait(job)), ...this.jobs.filter(canWait)]) {
      if (running >= limit) break;
      if (job.state !== 'queued') continue;
      const request = this.requests.get(job.id);
      if (!request) continue;
      running++;
      void this.start(job, request);
    }
  }

  private async start(job: ExtensionJob, request: ExtensionJobRequest): Promise<void> {
    job.state = 'running';
    job.startedAt = this.now();
    job.percent = 0;
    this.changed();

    let outcome: JobOutcome;
    try {
      outcome = await this.run(request, (progress) => this.progress(job.target, progress));
    } catch (error) {
      outcome = {
        ok: false,
        message: error instanceof Error && error.message ? error.message : String(error),
      };
    }

    job.state = outcome.ok ? 'done' : 'failed';
    this.activeByTarget.delete(job.target);
    job.message = outcome.message;
    if (outcome.ok && outcome.skipped) job.skipped = true;
    job.percent = outcome.ok ? 100 : job.percent;
    job.step = undefined;
    job.finishedAt = this.now();
    this.keepForRetry(job.id);
    this.noteFinished(job);
    this.trim();
    this.changed();
    this.pump();
    this.settleIfIdle();
  }

  private keepForRetry(id: string): void {
    const request = this.requests.get(id);
    this.requests.delete(id);
    this.hurried.delete(id);
    if (request) this.retained.set(id, request);
  }

  private trim(): void {
    const finished = this.jobs
      .filter((job) => !isActive(job))
      .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    const failed = finished.filter((job) => job.state === 'failed');
    const rest = finished.filter((job) => job.state !== 'failed');
    const drop = new Set(
      [...rest.slice(0, Math.max(0, rest.length - MAX_FINISHED)), ...failed.slice(0, Math.max(0, failed.length - MAX_FAILED))]
        .map((job) => job.id)
    );
    if (drop.size === 0) return;
    this.jobs = this.jobs.filter((job) => !drop.has(job.id));
    for (const id of drop) {
      this.retained.delete(id);
      this.batchOf.delete(id);
    }
  }

  /** Every job that ends passes here once, before it can be trimmed. */
  private noteFinished(job: ExtensionJob): void {
    this.countEnd(job);
    if (this.settleWaiters.length === 0) return;
    this.settleWaiters = this.settleWaiters.filter((waiter) => {
      if (waiter.ids.includes(job.id)) waiter.records.set(job.id, { ...job });
      const done = waiter.ids.every((id) => {
        if (waiter.records.has(id)) return true;
        const known = this.jobs.find((entry) => entry.id === id);
        return !known || !isActive(known);
      });
      if (done) waiter.resolve(waiter.ids.flatMap((id) => waiter.records.get(id) ?? []));
      return !done;
    });
  }

  private settleIfIdle(): void {
    if (this.jobs.some(isActive)) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private changed(): void {
    this.notify?.(this.snapshot());
  }
}
