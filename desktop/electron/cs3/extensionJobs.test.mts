import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  batchLeft,
  clampJobConcurrency,
  DEFAULT_JOB_CONCURRENCY,
  ExtensionJobQueue,
  JOB_CONCURRENCY_CHOICES,
  MAX_JOB_CONCURRENCY,
  MIN_JOB_CONCURRENCY,
  quickConcurrencyChoices,
  targetOf,
  type ExtensionJobRequest,
  type JobOutcome,
} from './extensionJobs.ts';

/**
 * The extension job queue: many presses pending at once, one job per target.
 *
 * Runners are gated promises rather than timers — a scheduling test that sleeps
 * passes on the machine that wrote it and flakes everywhere else.
 */

function install(name: string): ExtensionJobRequest {
  return {
    kind: 'install',
    plugin: { internalName: name, name, url: `https://example.test/${name}.cs3`, status: 1, version: 1 },
    repositoryUrl: 'https://example.test/repo.json',
  };
}

/** A runner whose jobs finish only when the test says so. */
function gatedRunner() {
  const pending = new Map<string, (outcome: JobOutcome) => void>();
  const started: string[] = [];
  const run = (request: ExtensionJobRequest) => {
    const target = targetOf(request);
    started.push(target);
    return new Promise<JobOutcome>((resolve) => pending.set(target, resolve));
  };
  const finish = async (target: string, outcome: JobOutcome = { ok: true, message: 'done' }) => {
    const resolve = pending.get(target);
    assert.ok(resolve, `${target} is not running`);
    pending.delete(target);
    resolve(outcome);
    // Let the queue observe the settlement and start whatever is next.
    await new Promise((r) => setImmediate(r));
  };
  return { run, started, finish };
}

test('a press returns immediately and every press is kept, not refused', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 2 });

  const { snapshot } = queue.enqueue([install('a'), install('b'), install('c'), install('d')]);

  assert.equal(snapshot.jobs.length, 4);
  assert.equal(snapshot.running, 2);
  assert.equal(snapshot.queued, 2);
  assert.deepEqual(gate.started, ['ext:a', 'ext:b']);
});

test('the next queued job starts as soon as a slot frees', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 2 });
  queue.enqueue([install('a'), install('b'), install('c')]);

  await gate.finish('ext:a');

  assert.deepEqual(gate.started, ['ext:a', 'ext:b', 'ext:c']);
  const states = Object.fromEntries(queue.snapshot().jobs.map((job) => [job.target, job.state]));
  assert.deepEqual(states, { 'ext:a': 'done', 'ext:b': 'running', 'ext:c': 'running' });
});

test('pressing Install twice on one extension joins the existing job', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });

  const first = queue.enqueue([install('a'), install('b')]);
  const second = queue.enqueue([install('b')]);

  assert.equal(second.ids[0], first.ids[1]);
  assert.equal(queue.snapshot().jobs.length, 2);
});

test('an update of an extension already being installed joins it', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });

  queue.enqueue([install('a')]);
  queue.enqueue([{ kind: 'update', internalName: 'a' }]);

  assert.equal(queue.snapshot().jobs.length, 1, 'two jobs replacing one archive would race');
});

test('a failure stays visible with its reason and does not stop the queue', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([install('a'), install('b')]);

  await gate.finish('ext:a', { ok: false, message: 'SHA-256 mismatch' });

  const [a, b] = queue.snapshot().jobs;
  assert.equal(a.state, 'failed');
  assert.equal(a.message, 'SHA-256 mismatch');
  assert.equal(b.state, 'running');
});

test('a runner that throws is a failed job, not a stuck one', async () => {
  const queue = new ExtensionJobQueue({
    run: async () => {
      throw new Error('socket hang up');
    },
  });
  queue.enqueue([install('a')]);
  await queue.whenIdle();

  const [job] = queue.snapshot().jobs;
  assert.equal(job.state, 'failed');
  assert.equal(job.message, 'socket hang up');
});

test('retry runs a failed job again without the renderer resending it', async () => {
  let attempts = 0;
  const queue = new ExtensionJobQueue({
    run: async () => {
      attempts++;
      return attempts === 1 ? { ok: false, message: 'timed out' } : { ok: true, message: 'installed' };
    },
  });
  queue.enqueue([install('a')]);
  await queue.whenIdle();

  const failed = queue.snapshot().jobs[0];
  queue.retry(failed.id);
  await queue.whenIdle();

  const jobs = queue.snapshot().jobs;
  assert.equal(jobs.length, 1, 'the failed row is replaced, not duplicated');
  assert.equal(jobs[0].state, 'done');
  assert.equal(attempts, 2);
});

test('a queued job can be cancelled; a running one is left to finish', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  const { ids } = queue.enqueue([install('a'), install('b')]);

  queue.cancel(ids[0]);
  queue.cancel(ids[1]);

  const states = queue.snapshot().jobs.map((job) => job.state);
  assert.deepEqual(states, ['running', 'cancelled']);
  assert.deepEqual(gate.started, ['ext:a'], 'a cancelled job never reaches the runner');
});

test('cancelQueued stops everything still waiting', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([install('a'), install('b'), install('c')]);

  const snapshot = queue.cancelQueued();

  assert.equal(snapshot.running, 1);
  assert.equal(snapshot.queued, 0);
  assert.equal(snapshot.jobs.filter((job) => job.state === 'cancelled').length, 2);
});

test('update history actions leave other extension work alone', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([install('active'), { kind: 'update', internalName: 'pending' }, install('later')]);
  assert.deepEqual(queue.cancelQueued('updates').jobs.map(job => job.state), ['running', 'cancelled', 'queued']);
  assert.deepEqual(queue.cancelQueued('other').jobs.map(job => job.state), ['running', 'cancelled', 'cancelled']);
  await gate.finish('ext:active');
  assert.deepEqual(queue.clearFinished('updates').jobs.map(job => job.target), ['ext:active', 'ext:later']);
});

test('progress lands on the running job for that target', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([install('a'), install('b')]);

  queue.progress('ext:a', { percent: 42, step: 'Downloading' });
  // Not running yet, so there is nothing for this to describe.
  queue.progress('ext:b', { percent: 90 });

  const [a, b] = queue.snapshot().jobs;
  assert.equal(a.percent, 42);
  assert.equal(a.step, 'Downloading');
  assert.equal(b.percent, undefined);
});

test('clearFinished keeps what is still working', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([install('a'), install('b')]);
  await gate.finish('ext:a');

  const snapshot = queue.clearFinished();

  assert.deepEqual(
    snapshot.jobs.map((job) => job.target),
    ['ext:b']
  );
});

test('every change reaches the notifier as the whole queue', async () => {
  const seen: number[] = [];
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({
    run: gate.run,
    concurrency: 1,
    notify: (snapshot) => seen.push(snapshot.jobs.length),
  });
  queue.enqueue([install('a'), install('b')]);
  await gate.finish('ext:a');

  assert.ok(seen.length >= 3);
  assert.ok(seen.every((count) => count === 2), 'a snapshot is never a delta');
});

test('Install all after Add installs, rather than joining the Add', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 3 });

  queue.enqueue([{ kind: 'addRepository', url: 'https://r.test/repo.json' }]);
  queue.enqueue([{ kind: 'installRepository', url: 'https://r.test/repo.json' }]);
  queue.enqueue([{ kind: 'installRepository', url: 'https://r.test/repo.json' }]);

  assert.deepEqual(
    queue.snapshot().jobs.map((job) => job.kind),
    ['addRepository', 'installRepository']
  );
});

test('enqueued jobs preserve their repositoryUrl', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 2 });

  queue.enqueue([
    install('pluginA'),
    { kind: 'addRepository', url: 'https://r.test/repo.json' },
  ]);

  const jobs = queue.snapshot().jobs;
  assert.equal(jobs[0].repositoryUrl, 'https://example.test/repo.json');
  assert.equal(jobs[1].repositoryUrl, 'https://r.test/repo.json');
});

// --- uninstall and conflicts ----------------------------------------------

const uninstall = (name: string): ExtensionJobRequest => ({ kind: 'uninstall', internalName: name });

test('an uninstall is a job on the same target as an install', () => {
  assert.equal(targetOf(uninstall('pluginA')), targetOf(install('pluginA')));
});

test('an uninstall while that extension installs is refused, with the reason', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 2 });
  queue.enqueue([install('pluginA')]);

  const { ids, refused } = queue.enqueue([uninstall('pluginA'), uninstall('pluginB')]);
  assert.equal(ids.length, 1, 'pluginB is queued; pluginA is not');
  assert.equal(refused.length, 1);
  assert.equal(refused[0].target, 'ext:pluginA');
  assert.match(refused[0].reason, /being installed/);
  assert.deepEqual(
    queue.snapshot().jobs.map((job) => `${job.kind}:${job.target}`),
    ['install:ext:pluginA', 'uninstall:ext:pluginB']
  );
});

test('an install while that extension uninstalls is refused too', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run });
  queue.enqueue([uninstall('pluginA')]);
  const { refused } = queue.enqueue([install('pluginA')]);
  assert.equal(refused.length, 1);
  assert.match(refused[0].reason, /being uninstalled/);
});

test('pressing Uninstall twice joins the job that exists', () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run });
  const first = queue.enqueue([uninstall('pluginA')]);
  const second = queue.enqueue([uninstall('pluginA')]);
  assert.deepEqual(second.ids, first.ids);
  assert.equal(second.refused.length, 0);
});

test('once the blocking job finishes, the refused request is accepted', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run });
  queue.enqueue([install('pluginA')]);
  assert.equal(queue.enqueue([uninstall('pluginA')]).refused.length, 1);
  await gate.finish('ext:pluginA');
  assert.equal(queue.enqueue([uninstall('pluginA')]).refused.length, 0);
});

test('a bulk uninstall keeps going past one failure, and says which failed', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 3 });
  queue.enqueue([uninstall('a'), uninstall('b'), uninstall('c')]);
  await gate.finish('ext:a');
  await gate.finish('ext:b', { ok: false, message: 'locked by another program' });
  await gate.finish('ext:c');
  const states = Object.fromEntries(queue.snapshot().jobs.map((job) => [job.target, job.state]));
  assert.deepEqual(states, { 'ext:a': 'done', 'ext:b': 'failed', 'ext:c': 'done' });
  assert.equal(queue.snapshot().failed, 1);
});

test('whenSettled reports exactly the jobs it was given, once each has finished', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  const ours = queue.enqueue([install('a'), install('b')]).ids;
  // Something else the viewer queued meanwhile is not part of the report.
  queue.enqueue([install('c')]);

  let report: Array<{ target: string; state: string }> | null = null;
  void queue.whenSettled(ours).then((jobs) => {
    report = jobs.map((job) => ({ target: job.target, state: job.state }));
  });

  await gate.finish('ext:a');
  assert.equal(report, null, 'still waiting on b');
  await gate.finish('ext:b', { ok: false, message: 'broken' });
  assert.deepEqual(report, [
    { target: 'ext:a', state: 'done' },
    { target: 'ext:b', state: 'failed' },
  ]);
});

test('whenSettled counts a cancelled job as finished, and joined requests are one job', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  const first = queue.enqueue([install('a'), install('b')]).ids;
  // A second press on a row already queued joins its job rather than adding one.
  const again = queue.enqueue([install('b')]).ids;
  assert.equal(again[0], first[1]);

  const settled = queue.whenSettled(first);
  queue.cancel(first[1]);
  await gate.finish('ext:a');
  const jobs = await settled;
  assert.deepEqual(
    jobs.map((job) => job.state),
    ['done', 'cancelled']
  );
});

test('whenSettled on work already finished answers at once', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  const ids = queue.enqueue([install('a')]).ids;
  await gate.finish('ext:a');
  const jobs = await queue.whenSettled(ids);
  assert.equal(jobs[0].state, 'done');
});

test('default concurrency is 5 and setConcurrency clamps and pumps waiting jobs immediately', async () => {
  assert.equal(DEFAULT_JOB_CONCURRENCY, 5);
  assert.equal(clampJobConcurrency(undefined), 5);
  assert.equal(clampJobConcurrency(0), MIN_JOB_CONCURRENCY);
  assert.equal(clampJobConcurrency(99), MAX_JOB_CONCURRENCY);
  assert.equal(clampJobConcurrency(10), 10);

  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 2 });
  queue.enqueue([install('a'), install('b'), install('c'), install('d')]);
  assert.equal(queue.snapshot().running, 2);
  assert.equal(queue.snapshot().queued, 2);

  queue.setConcurrency(10);
  assert.equal(queue.getConcurrency(), 10);
  assert.equal(queue.snapshot().running, 4);
  assert.equal(queue.snapshot().queued, 0);

  await Promise.all([
    gate.finish('ext:a'),
    gate.finish('ext:b'),
    gate.finish('ext:c'),
    gate.finish('ext:d'),
  ]);
  assert.equal(queue.snapshot().running, 0);
});

test('lowering the count mid-run lets running updates finish and starts nothing until under it', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 4 });
  queue.enqueue(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ kind: 'update' as const, internalName: name })));
  assert.equal(queue.snapshot().running, 4);

  queue.setConcurrency(2);
  assert.equal(queue.snapshot().running, 4, 'nothing already running is stopped');
  assert.equal(queue.snapshot().queued, 2);

  await gate.finish('ext:a');
  await gate.finish('ext:b');
  assert.equal(queue.snapshot().running, 2, 'two freed slots, but four were over the new count');
  assert.deepEqual(gate.started, ['ext:a', 'ext:b', 'ext:c', 'ext:d']);

  await gate.finish('ext:c');
  assert.deepEqual(gate.started, ['ext:a', 'ext:b', 'ext:c', 'ext:d', 'ext:e']);
  assert.equal(queue.snapshot().running, 2);
});

test('every count from 1 to the limit can be chosen, and the quick list always holds the pick', () => {
  assert.equal(JOB_CONCURRENCY_CHOICES[0], MIN_JOB_CONCURRENCY);
  assert.equal(JOB_CONCURRENCY_CHOICES.at(-1), MAX_JOB_CONCURRENCY);
  assert.equal(JOB_CONCURRENCY_CHOICES.length, MAX_JOB_CONCURRENCY - MIN_JOB_CONCURRENCY + 1);

  assert.deepEqual(quickConcurrencyChoices(DEFAULT_JOB_CONCURRENCY), [1, 3, 5, 10, 20]);
  assert.deepEqual(quickConcurrencyChoices(7), [1, 3, 5, 7, 10, 20], 'a count set in Settings shows as the pick');
  assert.deepEqual(quickConcurrencyChoices(100), [1, 3, 5, 10, 20], 'out of range is clamped, never added');
});

const update = (name: string): ExtensionJobRequest => ({ kind: 'update', internalName: name });
const everything = (name: string): ExtensionJobRequest => ({ ...(install(name) as object), everything: true }) as ExtensionJobRequest;

test('a run of a thousand is counted whole, and keeps every failure with its retry', async () => {
  const queue = new ExtensionJobQueue({
    run: async (request) => {
      const name = targetOf(request).slice(4);
      return Number(name) % 10 === 0 ? { ok: false, message: `no ${name}` } : { ok: true, message: 'done' };
    },
    concurrency: 20,
  });
  queue.enqueue(Array.from({ length: 1000 }, (_, i) => everything(String(i))));
  await queue.whenIdle();

  const { batches, jobs } = queue.snapshot();
  assert.deepEqual(batches?.everything, { total: 1000, done: 900, failed: 100, cancelled: 0 });
  const failed = jobs.filter((job) => job.state === 'failed');
  assert.equal(failed.length, 100, 'the first failure is still there after 900 successes');
  assert.equal(failed[0]!.message, 'no 0');
  assert.equal(jobs.length, 160, 'finished work is still trimmed');

  queue.retry(failed[0]!.id);
  assert.deepEqual(queue.snapshot().batches?.everything, { total: 1, done: 0, failed: 0, cancelled: 0 });
  await queue.whenIdle();
});

test('each group counts its own work, and a new press after the last one ended starts again', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 5 });
  assert.deepEqual(queue.snapshot().batches, {});

  queue.enqueue([update('a'), update('b'), install('c')]);
  await gate.finish('ext:a');
  // Pressed while the first are still going: the same run, now longer. One it already holds is not counted twice.
  queue.enqueue([update('b'), update('d')]);
  assert.deepEqual(queue.snapshot().batches, { updates: { total: 3, done: 1, failed: 0, cancelled: 0 } });

  await gate.finish('ext:b', { ok: false, message: 'down' });
  await gate.finish('ext:d');
  assert.equal(batchLeft(queue.snapshot().batches!.updates!), 0);

  queue.enqueue([update('e')]);
  assert.deepEqual(queue.snapshot().batches!.updates, { total: 1, done: 0, failed: 0, cancelled: 0 });
});

test('a failure tried again while its run goes on is not counted as one more', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([everything('a'), everything('b')]);
  await gate.finish('ext:a', { ok: false, message: 'down' });
  queue.retry(queue.snapshot().jobs.find((job) => job.state === 'failed')!.id);
  assert.deepEqual(queue.snapshot().batches!.everything, { total: 2, done: 0, failed: 0, cancelled: 0 });
});

test('stopping a run counts what was left, and a stopped job can be tried again', async () => {
  const gate = gatedRunner();
  const queue = new ExtensionJobQueue({ run: gate.run, concurrency: 1 });
  queue.enqueue([everything('a'), everything('b'), everything('c')]);
  queue.cancelQueued('everything');
  assert.deepEqual(queue.snapshot().batches!.everything, { total: 3, done: 0, failed: 0, cancelled: 2 });

  const stopped = queue.snapshot().jobs.find((job) => job.target === 'ext:b')!;
  assert.equal(queue.retry(stopped.id).jobs.find((job) => job.target === 'ext:b')!.state, 'queued');
});

test('a press of its own goes before the thousand queued by "Install everything", and nothing skips it', async () => {
  const { run, started, finish } = gatedRunner();
  const bulk: unknown[] = [];
  const queue = new ExtensionJobQueue({
    run: (request) => {
      bulk.push((request as { bulk?: boolean }).bulk);
      return run(request);
    },
    concurrency: 1,
  });
  queue.enqueue(['a', 'b', 'c', 'd'].map((name) => ({ ...(everything(name) as object), bulk: true }) as ExtensionJobRequest));
  queue.enqueue([install('mine')]);
  queue.enqueue([install('c')]);
  assert.equal(queue.snapshot().batches!.everything!.total, 4, 'c is still one of the run');
  assert.deepEqual(queue.snapshot().jobs.map((job) => job.group ?? 'other'), ['everything', 'everything', 'everything', 'everything', 'other']);
  for (const name of ['a', 'c', 'mine', 'b', 'd']) await finish(`ext:${name}`);
  assert.deepEqual(started, ['ext:a', 'ext:c', 'ext:mine', 'ext:b', 'ext:d']);
  assert.deepEqual(bulk, [true, undefined, undefined, true, true]);
});

test('a job that was passed by is not counted as installed', async () => {
  const queue = new ExtensionJobQueue({
    run: async (request) => (targetOf(request) === 'ext:b' ? { ok: true, skipped: true, message: 'Skipped: you excluded it' } : { ok: true, message: 'done' }),
    concurrency: 1,
  });
  queue.enqueue([everything('a'), everything('b')]);
  await queue.whenIdle();
  const { batches, jobs } = queue.snapshot();
  assert.deepEqual(batches!.everything, { total: 2, done: 1, failed: 0, cancelled: 0, skipped: 1 });
  assert.equal(batchLeft(batches!.everything!), 0);
  assert.equal(jobs.find((job) => job.target === 'ext:b')!.skipped, true);
});

test('unchanged progress ticks do not trigger redundant snapshot notifications', async () => {
  const gate = gatedRunner();
  let notifications = 0;
  const queue = new ExtensionJobQueue({
    run: gate.run,
    concurrency: 1,
    notify: () => {
      notifications++;
    },
  });
  queue.enqueue([install('a')]);
  const baseline = notifications;
  queue.progress('ext:a', { percent: 25, step: 'Downloading' });
  assert.equal(notifications, baseline + 1);
  queue.progress('ext:a', { percent: 25, step: 'Downloading' });
  assert.equal(notifications, baseline + 1, 'identical percent and step must not emit');
  await gate.finish('ext:a');
});

test('effectiveConcurrency throttles background jobs during foreground priority and resumes via refreshConcurrency', async () => {
  const gate = gatedRunner();
  let limit = 0;
  const queue = new ExtensionJobQueue({
    run: gate.run,
    concurrency: 4,
    effectiveConcurrency: () => limit,
  });

  queue.enqueue([install('a'), install('b'), install('c')]);
  assert.equal(queue.snapshot().running, 0, 'held at 0 while playback is waiting');
  assert.equal(queue.snapshot().queued, 3);

  limit = 1;
  queue.refreshConcurrency();
  assert.deepEqual(gate.started, ['ext:a'], 'throttled to 1 during foreground search');

  limit = 4;
  queue.refreshConcurrency();
  assert.deepEqual(gate.started, ['ext:a', 'ext:b', 'ext:c'], 'full concurrency restored once idle');

  await gate.finish('ext:a');
  await gate.finish('ext:b');
  await gate.finish('ext:c');
});
