/** What the app remembers about its sources from one start to the next. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import '../testing/mainProcess.mts';

const { ProviderAnalytics } = await import('./providerAnalytics.ts');
const { ProviderRanking } = await import('./providerRanking.ts');

const DAY = 24 * 60 * 60 * 1000;

/** The app started again some days later, over the same file. */
function starts(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'cs3-analytics-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  return {
    directory,
    start: (daysLater = 0) => {
      t.mock.timers.setTime(Date.now() + daysLater * DAY);
      return new ProviderAnalytics(directory);
    },
  };
}

type Analytics = InstanceType<typeof ProviderAnalytics>;
const played = (analytics: Analytics, provider: string, outcome: 'success' | 'failure', times: number) => {
  for (let i = 0; i < times; i++) analytics.observe({ provider, stage: 'playback', outcome, error: outcome === 'failure' ? 'HTTP 500' : undefined });
};

test('that a site played the wrong thing is still known after a restart', (t) => {
  const { start } = starts(t);
  const first = start();
  played(first, 'Adverts', 'success', 10);
  for (let i = 0; i < 8; i++) first.observeValidation('Adverts', 'confirmed-mismatch');
  const before = new ProviderRanking(first).score('Adverts').score;
  first.flush();
  const again = start();
  assert.deepEqual(again.get('Adverts')?.validation, { 'confirmed-mismatch': 8 });
  assert.equal(new ProviderRanking(again).score('Adverts').score, before);
});

test('a result counts half after 30 days, however often the app was started between', (t) => {
  const { start } = starts(t);
  let analytics = start();
  played(analytics, 'Site', 'success', 40);
  analytics.flush();
  for (let i = 0; i < 30; i++) {
    analytics = start(1);
    analytics.flush();
  }
  assert.ok(Math.abs(analytics.get('Site')!.stages.playback.successes - 20) < 0.001);
  assert.equal(new ProviderRanking(analytics).score('Site').samples, 20, 'whole outcomes on the screen');
});

test('a site that broke lately sinks below its old record, and one that was repaired climbs', (t) => {
  const { start } = starts(t);
  const first = start();
  played(first, 'Broke', 'success', 20);
  played(first, 'Repaired', 'failure', 20);
  first.flush();
  const later = start(90);
  played(later, 'Broke', 'failure', 8);
  played(later, 'Repaired', 'success', 8);
  const ranking = new ProviderRanking(later);
  assert.ok(ranking.score('Repaired').score > ranking.score('Broke').score);
});

test('a file from before results faded keeps its counts, and its speed never fades', (t) => {
  const { directory, start } = starts(t);
  const first = start();
  first.observe({ provider: 'Site', stage: 'search', outcome: 'success', latencyMs: 900 });
  first.flush();
  const file = join(directory, 'cs3-provider-analytics.json');
  const { fadedAt: _, ...old } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(old));
  assert.equal(start(60).get('Site')?.stages.search.successes, 1);
  writeFileSync(file, JSON.stringify({ ...old, fadedAt: Date.now() }));
  assert.equal(start(60).latency(start().get('Site')!, 'search'), 900);
});
