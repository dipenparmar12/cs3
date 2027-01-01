import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { MAX_RUNNING_SEARCHES, SearchSessionManager, type SearchSnapshot } from './searchSession.ts';
import { SearchScopeStore } from './searchScope.ts';
import { DEFAULT_PROVIDER_LIMIT, initialProviderLimit, PROVIDERS_WITHOUT_A_MATCH } from '../src/types/api.ts';
import { PrivacyMode } from './cs3/privacyMode.ts';
import { ProviderSearchQueue } from './cs3/providerSearchQueue.ts';
import { runAsProfile } from './profiles/profileContext.ts';
import type { ProviderSearchOutcome } from './pluginManager.ts';
import type { SearchOptions } from '../src/types/api.ts';

function fixture(size: number) {
  const providers = Array.from({ length: size }, (_, i) => `P${i + 1}`);
  const state = {
    providers, excluded: [] as string[], natives: [] as string[], limit: '' as string, adult: false, scoped: [] as string[],
    indexers: [] as string[], calls: [] as string[], catalogueCalls: 0, peak: 0,
    revisions: new Map<string, string>(),
    tiers: new Map<string, { tier: 'liked' | 'penalised'; points: number }>(),
    matches: new Map<string, string>(),
    failures: new Map<string, string>(),
    snapshots: [] as SearchSnapshot[],
    onUpdate: (_snapshot: SearchSnapshot) => {},
    /** While set, every provider waits for it: searches stay running. */
    gate: null as Promise<void> | null,
    /** Extensions still to load, one batch each time a search waits for more. */
    loading: [] as string[][],
    waits: 0,
    stillLoading: false,
  };
  let active = 0;
  const search = async (provider: string) => {
    state.calls.push(provider);
    state.peak = Math.max(++active, state.peak);
    await tick();
    if (state.gate) await state.gate;
    active--;
    const name = state.matches.get(provider);
    return {
      provider, latencyMs: 1, error: state.failures.get(provider),
      results: name ? [{ name, apiName: provider, url: `cs3ext://${provider}/work` }] : [],
    };
  };
  const catalogue = async () => { state.catalogueCalls++; return []; };
  const concurrency = () => 8;
  const queue = new ProviderSearchQueue(concurrency);
  const revision = (name: string) => state.revisions.get(name) ?? '1';
  const manager = new SearchSessionManager({
    plugins: {
      listEnabledProviders: async () => state.providers,
      isSourceExcluded: (name: string) => state.excluded.includes(name),
      whenMoreProviders: async () => {
        state.waits++;
        await tick();
        const next = state.loading.shift();
        if (next) state.providers = [...state.providers, ...next];
        return next !== undefined;
      },
      getProviderLoadProgress: () => ({ loaded: 3, total: 705, running: state.stillLoading, providers: 0 }),
      adultContentAllowed: () => state.adult,
      searchConcurrency: concurrency,
      providerRevision: revision,
      rankForSearch: (names: string[]) => names.reverse(),
      searchQueue: queue,
      searchEach: (q: string, names: string[], record: (o: ProviderSearchOutcome) => void, signal: AbortSignal) =>
        queue.each(q, names, { adult: state.adult, revision }, search, record, signal),
    },
    registry: {
      getConfigs: () => state.indexers.map((id) => ({ id, enabled: true })),
      search: async () => assert.fail('An override must exclude indexers'),
    },
    cinemeta: { search: catalogue }, metadata: { search: catalogue },
    scope: new SearchScopeStore({
      getObject: () => ({ providers: state.scoped, indexers: state.indexers }),
    } as unknown as ConstructorParameters<typeof SearchScopeStore>[0]),
    natives: {
      enabledProviderNames: () => state.natives,
      isTurnedOff: () => false,
      byName: (name: string) => ({
        capabilities: () => ({ search: true }),
        search: async () => (await search(name)).results,
      }),
      searchRevision: 'native:1',
    },
    initialLimit: () => initialProviderLimit(state.limit),
    viewerTier: (name: string) => state.tiers.get(name),
    onResults: () => {},
  } as unknown as ConstructorParameters<typeof SearchSessionManager>[0]);
  const start = (options?: SearchOptions) => new Promise<SearchSnapshot>((resolve) => {
    manager.setNotifier((snapshot) => {
      state.snapshots.push(snapshot);
      state.onUpdate(snapshot);
      if (snapshot.done) resolve(snapshot);
    });
    manager.start('ABC', options);
  });
  return { state, start, manager };
}

test('what the viewer excluded is left out without a warning, and said only when nothing else is left', async () => {
  const { state, start } = fixture(3);
  state.excluded = ['Gone'];
  state.scoped = ['P1', 'Gone', 'Broken'];
  const some = await start();
  assert.deepEqual([some.scope.missingProviders, some.scope.excludedProviders], [['Broken'], ['Gone']]);
  state.scoped = ['Gone'];
  const none = await start();
  assert.deepEqual(none.scope.missingProviders, []);
  assert.match(none.emptyReason ?? '', /You excluded the only source/);
});

test('empty, missing and per-search scopes do not leak catalogues or stored indexers', async () => {
  const { state, start } = fixture(100);
  state.indexers = ['I'];
  const empty = await start({ providers: [], exact: { title: 'ABC', url: 'catalogue' } });
  assert.deepEqual(empty.results, []);
  assert.equal(empty.total, 0);
  assert.equal(empty.remainingProviders, 0);
  const scoped = await start({ providers: ['P1', 'P1', 'missing'] });
  assert.deepEqual(scoped.scope.missingProviders, ['missing']);
  assert.deepEqual(state.calls, ['P1']);
  assert.equal(state.catalogueCalls, 0);
});

test('a picked suggestion and unrelated rows cannot stop the walk, a matching provider can', async () => {
  const { state, start } = fixture(1000);
  state.matches.set('P1000', 'ABC 2');
  state.matches.set('P999', 'Front page');
  state.matches.set('P970', 'ABC');
  const result = await start({ exact: { title: 'ABC', url: 'catalogue' } });
  assert.equal(state.calls[0], 'P1000');
  // P970 is the 31st: nobody new is asked once it has answered.
  assert.equal(state.calls.length, 38);
  assert.equal(result.remainingProviders, 962);
  assert.equal(result.results[0].apiName, 'P970');
  assert.ok(state.snapshots.some((s) => !s.done && s.results.some((r) => r.apiName === 'P1000')));
  assert.equal(state.peak, 8);
});

test('a shared title is not settled by a provider row with no year, only by one that names the picked year', async () => {
  const { state, start } = fixture(1000);
  state.matches.set('P970', 'ABC');
  state.matches.set('P950', 'ABC (2008)');
  const result = await start({ exact: { title: 'ABC', year: 2008, url: 'catalogue', ambiguous: true } });
  // The year-less P970 answered in the first batch and did not end the walk.
  assert.ok(state.calls.includes('P950'));
  assert.ok(state.calls.length > 40);
  assert.ok(state.calls.length < 90);
  assert.equal(result.results[0].apiName, 'P950');
  assert.equal(result.results[0].isExactMatch, true);
  assert.equal(result.results.find((r) => r.apiName === 'P970')?.isPossibleMatch, true);
});

test('a repeat reuses completed results, but a changed revision, scope or adult gate invalidates them', async () => {
  const { state, start } = fixture(20);
  state.scoped = ['P1', 'P2'];
  state.matches.set('P2', 'ABC');
  await start();
  state.calls.length = 0;
  const cached = await start();
  assert.equal(cached.results[0].apiName, 'P2');
  assert.ok(cached.outcomes.every((o) => o.cached));
  assert.deepEqual(state.calls, []);
  state.revisions.set('P2', '2');
  await start();
  assert.deepEqual(state.calls, ['P2']);
  state.scoped = ['P1'];
  const narrower = await start();
  assert.equal(narrower.results.length, 0);
  state.adult = true;
  await start();
  await start({ refresh: true });
  assert.deepEqual(state.calls, ['P2', 'P1', 'P1']);
});

test('an extension updated while it is asked has answered, and is asked again the next time', async () => {
  const { state, start } = fixture(3);
  let open!: () => void;
  state.gate = new Promise((resolve) => { open = resolve; });
  const first = start();
  while (state.calls.length < 3) await tick();
  state.revisions.set('P2', '2');
  open();
  assert.deepEqual((await first).outcomes.filter((o) => o.kind === 'provider').map((o) => o.state), ['ok', 'ok', 'ok']);
  state.calls.length = 0;
  await start();
  assert.deepEqual(state.calls, ['P2']);
});

test('manual expansion preserves cards, advances, retries only failures and respects current scope', async () => {
  const { state, start } = fixture(1000);
  state.matches.set('P1000', 'ABC');
  state.failures.set('P999', 'Timed out');
  const first = await start();
  assert.equal(first.remainingProviders, 970);
  const second = await start({ extend: { id: first.id, count: 20 } });
  assert.equal(second.remainingProviders, 950);
  assert.equal(second.results[0].apiName, 'P1000');
  assert.equal(state.catalogueCalls, 2);
  assert.equal(new Set(state.calls).size, 50);
  state.failures.clear();
  const retry = await start({ extend: { id: second.id, count: 'retry' } });
  assert.equal(retry.remainingProviders, 950);
  assert.equal(state.calls.length, 51);
  assert.equal(state.calls.at(-1), 'P999');
  state.scoped = ['P1', 'P2', 'P999'];
  state.providers = state.providers.filter((name) => name !== 'P1');
  const all = await start({ extend: { id: retry.id, count: 'all' } });
  assert.equal(all.remainingProviders, 0);
  assert.equal(all.results.length, 0);
  assert.equal(state.calls.length, 52);
  assert.equal(state.calls.at(-1), 'P2');
});

test('replaying does not renew the timeout, no-match or positive cache', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { state, start } = fixture(3);
  state.matches.set('P1', 'Front page');
  state.failures.set('P2', 'Timeout');
  await start();
  state.calls.length = 0;
  await start();
  assert.deepEqual(state.calls, []);
  now += 60_000;
  await start();
  assert.deepEqual(state.calls, ['P2']);
  now += 9 * 60_000;
  await start();
  assert.deepEqual(state.calls, ['P2', 'P3', 'P2']);
  now += 20 * 60_000;
  await start();
  assert.deepEqual(state.calls.slice(-3), ['P3', 'P2', 'P1']);
});

test('an in-flight cancellation stops the queue, drops late answers and a continuation reuses settled results', async () => {
  const { state, start, manager } = fixture(1000);
  state.matches.set('P1000', 'ABC');
  state.onUpdate = (s) => { if (!s.done && s.results.length) manager.cancel(s.id); };
  const first = await start();
  assert.ok(first.cancelled);
  await tick();
  assert.equal(state.calls.length, 8);
  assert.equal(first.remainingProviders, 999);
  assert.equal(state.snapshots.at(-1)?.cancelled, true);
  state.onUpdate = () => {};
  const next = await start({ extend: { id: first.id, count: 10 } });
  assert.equal(next.remainingProviders, 989);
  assert.equal(state.calls.filter((name) => name === 'P1000').length, 1);
});

test('private searches and viewer changes never reuse another session', async () => {
  const { state, start, manager } = fixture(1);
  const privacy = new PrivacyMode({ getBool: () => false, setBool: () => {} });
  privacy.onClearSession(() => manager.clearSession());
  const first = await start();
  await runAsProfile('second', async () => {
    await assert.rejects(start({ extend: { id: first.id, count: 'all' } }));
    await start();
  });
  privacy.setActive(true);
  await start();
  await start();
  privacy.setActive(false);
  await start();
  assert.equal(state.calls.length, 5);
});

test('native and extension searches share the configured lanes, and exhaustive mode finishes', async () => {
  const { state, start } = fixture(200);
  state.natives = Array.from({ length: 60 }, (_, i) => `N${i}`);
  state.matches.set('N0', 'ABC');
  state.limit = 'all';
  const result = await start();
  assert.equal(result.remainingProviders, 0);
  assert.equal(state.peak, 8);
  assert.equal(new Set(state.calls).size, 260);
  assert.equal(result.results[0].apiName, 'N0');
});

test('a search asks its thirty, all of them, also when the first has the title', async () => {
  const { state, start } = fixture(1000);
  state.matches.set('P1000', 'ABC');
  const result = await start();
  assert.equal(state.calls.length, DEFAULT_PROVIDER_LIMIT);
  assert.equal(result.settled, DEFAULT_PROVIDER_LIMIT + 2, 'with the two catalogues');
  state.limit = '45';
  assert.equal((await start({ providers: state.providers.slice(0, 100) })).remainingProviders, 100 - 90, 'none of these has it');
});

test('empty automatic searches stay bounded at scale and the user can reach every remaining provider once', async () => {
  for (const size of [100, 500, 1000, 2000]) {
    const { state, start } = fixture(size);
    const begin = performance.now();
    const first = await start();
    const maximum = PROVIDERS_WITHOUT_A_MATCH;
    assert.equal(state.calls.length, maximum);
    assert.match(first.emptyReason!, /so far/);
    assert.equal(first.remainingProviders, size - maximum);
    const repeated = await start();
    assert.equal(state.calls.length, maximum);
    assert.equal(state.catalogueCalls, 2);
    const last = await start({ extend: { id: repeated.id, count: 'all' } });
    assert.equal(last.remainingProviders, 0);
    assert.equal(last.settled, size + 2);
    assert.doesNotMatch(last.emptyReason!, /so far/);
    assert.equal(new Set(state.calls).size, size);
    assert.equal(state.calls.length, size);
    assert.equal(state.peak, 8);
    console.log(`${size} providers: ${maximum} automatic, 0 repeat, ${size - maximum} additional, peak ${state.peak}, ${Math.round(performance.now() - begin)} ms (local stubs)`);
  }
});

// dpn, Dec 18: more providers can be added while a search is still running,
// and they join that search instead of restarting it.
test('widening a running search adds providers to it once, and the search ends after them', async () => {
  for (const count of [50, 'all'] as const) {
    const { state, start, manager } = fixture(300);
    let widened: SearchSnapshot | undefined;
    state.onUpdate = (snapshot) => {
      if (widened || snapshot.done || !snapshot.outcomes.some((o) => o.kind === 'provider')) return;
      widened = manager.start('ABC', { extend: { id: snapshot.id, count } });
    };
    const result = await start();
    assert.ok(widened, 'the running search was widened');
    assert.equal(widened.id, result.id, 'the same search carries on');
    assert.equal(new Set(state.calls).size, state.calls.length, 'no provider is asked twice');
    assert.equal(state.calls.length, count === 'all' ? 300 : DEFAULT_PROVIDER_LIMIT + 50);
    assert.equal(result.remainingProviders, 300 - state.calls.length);
    assert.equal(state.peak, 8);
  }
});

test('a widening of a finished search still starts a continuation', async () => {
  const { state, start } = fixture(300);
  const first = await start();
  const next = await start({ extend: { id: first.id, count: 100 } });
  assert.notEqual(next.id, first.id);
  assert.equal(state.calls.length, PROVIDERS_WITHOUT_A_MATCH + 100);
});

// Concurrent search sessions (dpn, Dec 19): a new search from the search
// screen leaves the earlier ones running in the Searches window.
function held() {
  let open!: () => void;
  return { promise: new Promise<void>((resolve) => (open = resolve)), open: () => open() };
}

test('a concurrent search leaves the running one alone; an ordinary one still replaces it', async () => {
  const { state, manager } = fixture(20);
  const gate = held();
  state.gate = gate.promise;
  const seen: SearchSnapshot[] = [];
  manager.setNotifier((snapshot) => seen.push(snapshot));
  const first = manager.start('Dune');
  const second = manager.start('Dark', { concurrent: true });
  await tick();
  assert.deepEqual(manager.running().map((s) => s.id), [first.id, second.id]);
  const third = manager.start('Lost');
  await tick();
  assert.deepEqual(manager.running().map((s) => s.id), [first.id, third.id], 'only the newest was replaced');
  gate.open();
  state.gate = null;
  await new Promise((resolve) => setTimeout(resolve, 20));
  const firstDone = seen.filter((s) => s.id === first.id).at(-1);
  assert.equal(firstDone?.done, true);
  assert.equal(firstDone?.cancelled, false, 'the first search ran to its end');
});

test('one search too many stops the oldest one off screen, which can resume', async () => {
  const { state, manager } = fixture(20);
  const gate = held();
  state.gate = gate.promise;
  const seen: SearchSnapshot[] = [];
  manager.setNotifier((snapshot) => seen.push(snapshot));
  const queries = ['A1', 'A2', 'A3', 'A4', 'A5'];
  const ids = queries.slice(0, MAX_RUNNING_SEARCHES).map((q) => manager.start(q, { concurrent: true }).id);
  await tick();
  // The viewer brought the oldest into view: it must not be the one stopped.
  manager.focus(ids[0]);
  manager.start(queries[MAX_RUNNING_SEARCHES], { concurrent: true });
  await tick();
  const running = manager.running().map((s) => s.id);
  assert.equal(running.length, MAX_RUNNING_SEARCHES);
  assert.ok(running.includes(ids[0]), 'the search on screen keeps running');
  assert.ok(!running.includes(ids[1]), 'the oldest one off screen was stopped');
  const stopped = seen.filter((s) => s.id === ids[1]).at(-1);
  assert.equal(stopped?.cancelled, true);
  assert.equal(stopped?.stoppedForRoom, true);
  gate.open();
  state.gate = null;
  await new Promise((resolve) => setTimeout(resolve, 20));
  const resumed = manager.start('A2', { extend: { id: ids[1], count: 'resume' }, concurrent: true });
  assert.notEqual(resumed.id, ids[1]);
  assert.equal(resumed.stoppedForRoom, undefined);
});

test('a running search that is not the newest can still take more providers', async () => {
  const { state, manager } = fixture(300);
  const gate = held();
  state.gate = gate.promise;
  manager.setNotifier(() => {});
  const first = manager.start('Dune', { concurrent: true });
  manager.start('Dark', { concurrent: true });
  await tick();
  await tick();
  const widened = manager.start('Dune', { extend: { id: first.id, count: 50 }, concurrent: true });
  assert.equal(widened.id, first.id, 'joined the running search');
  assert.equal(manager.running().length, 2, 'nothing was stopped');
  gate.open();
  state.gate = null;
});

test('clearing the session stops every running search', async () => {
  const { state, manager } = fixture(20);
  const gate = held();
  state.gate = gate.promise;
  manager.setNotifier(() => {});
  manager.start('Dune', { concurrent: true });
  manager.start('Dark', { concurrent: true });
  await tick();
  manager.clearSession();
  assert.equal(manager.running().length, 0);
  gate.open();
});

test('a built-in provider the viewer penalised is asked after every extension, not interleaved', async () => {
  const { state, start } = fixture(30);
  state.natives = ['N0', 'N1', 'N2'];
  state.tiers.set('N0', { tier: 'penalised', points: 2 });
  state.limit = 'all';
  await start();
  const n0 = state.calls.indexOf('N0');
  const lastExtension = Math.max(...state.providers.map((p) => state.calls.indexOf(p)));
  assert.ok(n0 > lastExtension, `N0 at ${n0}, last extension at ${lastExtension}`);
  assert.ok(state.calls.indexOf('N1') < lastExtension, 'a neutral built-in keeps its reserved lane');
  assert.equal(new Set(state.calls).size, 33, 'nothing is dropped');
});

test('extensions that finish loading join the search already running', async () => {
  const { state, start } = fixture(0);
  state.loading = [['A1', 'A2'], ['B1'], ['C1']];
  state.matches.set('B1', 'ABC');
  const result = await start();
  assert.deepEqual([...state.calls].sort(), ['A1', 'A2', 'B1'], 'B1 had the title, so C1 is not waited for');
  assert.equal(result.results[0].apiName, 'B1');
  assert.equal(result.total - (result.remainingProviders ?? 0), result.settled);
});

test('a search with its answer or its number of providers waits for no extension', async () => {
  const found = fixture(20);
  found.state.loading = [['A1']];
  found.state.matches.set('P20', 'ABC');
  await found.start();
  assert.equal(found.state.waits, 0);

  const full = fixture(PROVIDERS_WITHOUT_A_MATCH);
  full.state.loading = [['A1']];
  await full.start();
  assert.equal(full.state.waits, 0);
  assert.equal(full.state.calls.length, PROVIDERS_WITHOUT_A_MATCH);
});

test('extensions that load later stay inside the search\'s own scope', async () => {
  const { state, start } = fixture(0);
  state.loading = [['A1', 'A2']];
  await start({ providers: ['A2'] });
  assert.deepEqual(state.calls, ['A2']);
});

test('finding nothing while extensions load says so instead of a flat no', async () => {
  const { state, start } = fixture(0);
  state.stillLoading = true;
  const result = await start();
  assert.match(result.emptyReason ?? '', /still getting ready \(3 of 705\)/);
});
