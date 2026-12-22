import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { DatastoreManager } from '../datastore.ts';
import { IndexerRegistry } from './indexerRegistry.ts';

test('one site that is still searching does not cost the results of the others', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const registry = new IndexerRegistry({
    getInt: (_: string, fallback = 0) => fallback, setInt: () => {},
    getString: (_: string, fallback = '') => fallback, setString: () => {},
    getObject: <T,>(_: string, fallback: T) => fallback, setObject: () => {},
  } as unknown as DatastoreManager);
  const [quick, slow] = registry.getConfigs().map((config) => config.id);
  registry.saveConfigs(registry.getConfigs().map((config) => ({ ...config, enabled: [quick, slow].includes(config.id) })));
  Object.assign(registry, {
    isRelevant: () => true,
    buildAdapter: (config: { id: string }) => ({
      canHandle: () => true,
      search: async () => (config.id === slow ? new Promise(() => {}) : [
        { title: 'Film 2024 1080p WEB-DL', infoHash: 'a'.repeat(40), seeders: 50, leechers: 1, sizeBytes: 2e9 },
      ]),
    }),
  });

  const answer = registry.search({ query: 'Film 2024', limit: 100 }, { expectedTitle: 'Film', expectedYear: 2024 });
  await turn();
  t.mock.timers.tick(6_000);
  assert.deepEqual((await answer).results.map((result) => result.title), ['Film 2024 1080p WEB-DL']);
});
