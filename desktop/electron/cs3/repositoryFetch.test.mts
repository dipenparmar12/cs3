import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  probeRepositoryCandidates,
  RepositoryFetchCache,
  runWithConcurrency,
} from './repositoryFetch.ts';

test('probeRepositoryCandidates handles empty list and resolves in parallel waves with abort', async () => {
  assert.equal(await probeRepositoryCandidates([], async () => 'x'), null);

  let aborted = 0;
  let maxConcurrent = 0;
  let active = 0;
  const hit = await probeRepositoryCandidates<string>(
    ['u1', 'u2', 'u3', 'u4'],
    (url, signal) =>
      new Promise((resolve, reject) => {
        active++;
        maxConcurrent = Math.max(maxConcurrent, active);
        if (url === 'u3') {
          setTimeout(() => {
            active--;
            resolve('repo-doc');
          }, 15);
          return;
        }
        const timer = setTimeout(() => {
          active--;
          resolve(null);
        }, 250);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            aborted++;
            active--;
            reject(new Error('aborted'));
          },
          { once: true }
        );
      }),
    { concurrency: 4 }
  );

  assert.deepEqual(hit, { url: 'u3', document: 'repo-doc' });
  assert.equal(maxConcurrent, 4, 'probes within a wave run concurrently');
  assert.equal(aborted, 3, 'loser probes in the winning wave are aborted immediately');
});

test('probeRepositoryCandidates advances to the next wave when the first wave misses', async () => {
  const probed: string[] = [];
  const hit = await probeRepositoryCandidates<string>(
    ['w1-a', 'w1-b', 'w2-a', 'w2-b'],
    async (url) => {
      probed.push(url);
      return url === 'w2-b' ? 'found' : null;
    },
    { concurrency: 2 }
  );
  assert.deepEqual(hit, { url: 'w2-b', document: 'found' });
  assert.deepEqual(probed, ['w1-a', 'w1-b', 'w2-a', 'w2-b']);
});

test('runWithConcurrency bounds parallelism and preserves input order across fulfillments and rejections', async () => {
  assert.deepEqual(await runWithConcurrency([], 4, async () => 1), []);

  let active = 0;
  let peak = 0;
  const outcomes = await runWithConcurrency([10, 20, 30, 40, 50], 2, async (value) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 10));
    active--;
    if (value === 30) throw new Error('boom');
    return value * 2;
  });

  assert.equal(peak, 2);
  assert.equal(outcomes.length, 5);
  assert.deepEqual(
    outcomes.map((o) => (o.status === 'fulfilled' ? o.value : 'ERR')),
    [20, 40, 'ERR', 80, 100]
  );
});

test('RepositoryFetchCache deduplicates concurrent callers, caches under requested and resolved URLs, and respects TTL', async () => {
  let clock = 1_000;
  const cache = new RepositoryFetchCache<{ repositoryUrl: string; n: number }>({
    ttlMs: 30_000,
    now: () => clock,
  });

  let loads = 0;
  const page = 'https://github.com/owner/repo';
  const raw = 'https://raw.githubusercontent.com/owner/repo/builds/repo.json';
  const loader = async () => {
    loads++;
    await new Promise((r) => setTimeout(r, 10));
    return { repositoryUrl: raw, n: loads };
  };

  // Concurrent fetches share one network load.
  const [a, b] = await Promise.all([
    cache.getOrFetch(page, loader, (r) => r.repositoryUrl),
    cache.getOrFetch(page, loader, (r) => r.repositoryUrl),
  ]);
  assert.equal(loads, 1);
  assert.equal(a.n, 1);
  assert.equal(b.n, 1);
  assert.equal(cache.resolveAlias(page), raw);

  // Subsequent fetch under either URL hits the 30s TTL cache.
  const c = await cache.getOrFetch(raw, loader, (r) => r.repositoryUrl);
  assert.equal(loads, 1);
  assert.equal(c.n, 1);

  // Explicit `fresh: true` bypasses the cache.
  const d = await cache.getOrFetch(page, loader, (r) => r.repositoryUrl, { fresh: true });
  assert.equal(loads, 2);
  assert.equal(d.n, 2);

  // Expiry triggers a fresh load.
  clock += 31_000;
  const e = await cache.getOrFetch(raw, loader, (r) => r.repositoryUrl);
  assert.equal(loads, 3);
  assert.equal(e.n, 3);
});

test('RepositoryFetchCache does not cache failed fetches', async () => {
  const cache = new RepositoryFetchCache<{ repositoryUrl: string }>({ ttlMs: 30_000 });
  let attempts = 0;
  await assert.rejects(() =>
    cache.getOrFetch(
      'https://example.test/repo.json',
      async () => {
        attempts++;
        throw new Error('offline');
      },
      (r) => r.repositoryUrl
    )
  );
  const ok = await cache.getOrFetch(
    'https://example.test/repo.json',
    async () => {
      attempts++;
      return { repositoryUrl: 'https://example.test/repo.json' };
    },
    (r) => r.repositoryUrl
  );
  assert.equal(attempts, 2);
  assert.equal(ok.repositoryUrl, 'https://example.test/repo.json');
});
