import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { orderProviders, type ProviderOrderInput } from './searchOrder.ts';

// 1. Default setting in providerAnalytics.ts must keep applyToRanking off by default.
const analyticsSrc = fs.readFileSync(
  path.resolve(import.meta.dirname, 'providerAnalytics.ts'),
  'utf8',
);
assert.match(
  analyticsSrc,
  /applyToRanking:\s*false/,
  'DEFAULT_SETTINGS.applyToRanking must default to false',
);

const scores: Record<string, ProviderOrderInput> = {
  NoisyProvider: { score: 95, confidence: 0.9 },
  QuietProvider: { score: 40, confidence: 0.5 },
  PinnedProvider: { preference: 'preferred', score: 20, confidence: 0.2 },
  BlockedProvider: { preference: 'blocked', score: 99, confidence: 1.0 },
};

// 2. Vacuous case: empty list.
assert.deepEqual(orderProviders([], false, (p) => scores[p]), []);

// 3. With applyScores=false (default), caller order is preserved regardless of scores.
assert.deepEqual(
  orderProviders(['QuietProvider', 'NoisyProvider'], false, (p) => scores[p]),
  ['QuietProvider', 'NoisyProvider'],
);

// 4. Explicit user pins and blocks still take effect when score ordering is off.
assert.deepEqual(
  orderProviders(
    ['BlockedProvider', 'QuietProvider', 'NoisyProvider', 'PinnedProvider'],
    false,
    (p) => scores[p],
  ),
  ['PinnedProvider', 'QuietProvider', 'NoisyProvider', 'BlockedProvider'],
);

// 5. When the user opts into applyScores=true, scores order neutral providers while pins/blocks still win.
assert.deepEqual(
  orderProviders(
    ['BlockedProvider', 'QuietProvider', 'NoisyProvider', 'PinnedProvider'],
    true,
    (p) => scores[p],
  ),
  ['PinnedProvider', 'NoisyProvider', 'QuietProvider', 'BlockedProvider'],
);

console.log('providerRanking: ok');
