/**
 *   node --experimental-strip-types --test src/components/search/fixSourcesModel.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SourceFixState } from '../../../electron/cs3/sourceFixes.ts';
import { describeRun, describeWarning, findPlans, firstPicks, kindOf, summarisePicks, whyStuck, type SourcePlan } from './fixSourcesModel.ts';

const step = (kind: string, costly = false) => ({ kind, target: 'x', label: kind, ...(costly ? { costly } : {}) });
const off: SourcePlan = { provider: 'Off', steps: [step('enable-extension')], extension: { internalName: 'OffExt', name: 'Movies pack' } };
const missing: SourcePlan = { provider: 'Missing', steps: [step('install-extension', true)] };
const stuck: SourcePlan = { provider: 'Stuck', steps: [], blocked: 'No repository has it.' };
const silent: SourcePlan = { provider: 'Silent', steps: [] };
const excluded: SourcePlan = { provider: 'Excluded', steps: [step('enable-provider')], excluded: true };
const plans = [off, missing, stuck, silent, excluded];
const run = (over: Partial<SourceFixState>): SourceFixState => ({ asked: [], running: false, now: [], fixed: [], failed: [], stopped: [], ...over });

test('each source is in one kind, and all that can be fixed starts ticked', () => {
  assert.deepEqual(plans.map(kindOf), ['off', 'missing', 'stuck', 'stuck', 'excluded']);
  assert.deepEqual([...firstPicks(plans)], ['Off', 'Missing']);
});

test('excluded sources stay out of All until looked for, and an extension name finds its sources', () => {
  const names = (query: string, kind: Parameters<typeof findPlans>[2]) => findPlans(plans, query, kind).map((plan) => plan.provider);
  assert.deepEqual(names('', 'all'), ['Off', 'Missing', 'Stuck', 'Silent']);
  assert.deepEqual(names(' MOVIES ', 'all'), ['Off']);
  assert.deepEqual(names('exclu', 'all'), ['Excluded']);
  assert.deepEqual(names('', 'excluded'), ['Excluded']);
  // A streaming service's page asks for exactly these to be turned back on.
  assert.deepEqual(findPlans([excluded], '', 'all'), [excluded]);
  assert.deepEqual([...firstPicks([excluded])], ['Excluded']);
});

test('a reason drops the advice meant for a title', () => {
  assert.equal(whyStuck({ ...stuck, blocked: 'Nothing records it. Search for the title again to find it somewhere else.' }), 'Nothing records it.');
  assert.equal(whyStuck(stuck), 'No repository has it.');
});

test('the button says what it will do, and never counts one it can do nothing for', () => {
  assert.equal(summarisePicks(plans, new Set(['Off', 'Stuck'])).label, 'Turn on 1');
  assert.equal(summarisePicks(plans, new Set(['Missing'])).label, 'Install 1');
  const all = summarisePicks(plans, new Set(plans.map((plan) => plan.provider)));
  assert.equal(all.label, 'Turn on 2, install 1');
  assert.deepEqual(all.fix, ['Off', 'Missing', 'Excluded']);
  assert.deepEqual(all.exclude, ['Off', 'Missing', 'Stuck', 'Silent']);
});

test('the warning lets go of what was excluded, follows its own run, then offers the search again', () => {
  const none = new Set<string>();
  assert.deepEqual(describeWarning(['A', 'B'], null, new Set(['A'])), { state: 'missing', names: ['B'] });
  assert.deepEqual(describeWarning(['A'], null, new Set(['A'])), { state: 'none' });
  assert.deepEqual(describeWarning(['A', 'B'], run({ running: true, asked: ['A'], now: ['A'] }), none), { state: 'fixing', done: 0, total: 1 });
  assert.deepEqual(describeWarning(['A'], run({ running: true, asked: ['Z'], now: ['Z'] }), none), { state: 'missing', names: ['A'] }, 'someone else’s run');
  assert.deepEqual(describeWarning(['A', 'B'], run({ asked: ['A', 'B'], fixed: ['A'], failed: [{ provider: 'B', error: 'x' }] }), none), { state: 'fixed', count: 1, left: ['B'] });
  assert.deepEqual(describeWarning(['A'], run({ asked: ['A'], failed: [{ provider: 'A', error: 'x' }] }), none), { state: 'missing', names: ['A'] });
});

test('the run in one line', () => {
  assert.equal(describeRun(run({ running: true, asked: ['A', 'B', 'C'], fixed: ['A'] })), 'Fixing 3 sources, 1 done');
  assert.equal(describeRun(run({ asked: ['A', 'B', 'C'], fixed: ['A'], failed: [{ provider: 'B', error: 'x' }], stopped: ['C'] })), '1 source works again, 1 couldn’t be fixed, 1 not started');
});
