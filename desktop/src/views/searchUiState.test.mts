/**
 * Search UI state helpers (filters, hidden providers, dead-row toggle).
 *
 *   node --experimental-strip-types src/views/searchUiState.test.mts
 */
import assert from 'node:assert/strict';
import {
  clearHiddenSearchProviders,
  EMPTY_SEARCH_UI,
  hideSearchProvider,
  unhideSearchProvider,
} from './searchUiState.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('EMPTY_SEARCH_UI starts with no hidden providers and dead rows hidden', () => {
  assert.deepEqual(EMPTY_SEARCH_UI.hiddenProviders, []);
  assert.equal(EMPTY_SEARCH_UI.showDead, false);
  assert.equal(EMPTY_SEARCH_UI.sourceFilter, 'all');
  assert.equal(EMPTY_SEARCH_UI.typeTab, 'all');
});

test('hideSearchProvider records hidden providers without duplicating them', () => {
  const first = hideSearchProvider(EMPTY_SEARCH_UI, 'ProviderA');
  assert.deepEqual(first.hiddenProviders, ['ProviderA']);

  const duplicate = hideSearchProvider(first, 'ProviderA');
  assert.equal(duplicate, first);

  const second = hideSearchProvider(first, 'ProviderB');
  assert.deepEqual(second.hiddenProviders, ['ProviderA', 'ProviderB']);
});

test('hideSearchProvider ignores empty provider names', () => {
  assert.equal(hideSearchProvider(EMPTY_SEARCH_UI, ''), EMPTY_SEARCH_UI);
});

test('hideSearchProvider clears sourceFilter only when it matches the hidden provider', () => {
  const pinned = { ...EMPTY_SEARCH_UI, sourceFilter: 'ProviderA' };
  const afterHideOther = hideSearchProvider(pinned, 'ProviderB');
  assert.equal(afterHideOther.sourceFilter, 'ProviderA');
  assert.deepEqual(afterHideOther.hiddenProviders, ['ProviderB']);

  const afterHidePinned = hideSearchProvider(afterHideOther, 'ProviderA');
  assert.equal(afterHidePinned.sourceFilter, 'all');
  assert.deepEqual(afterHidePinned.hiddenProviders, ['ProviderB', 'ProviderA']);
});

test('unhideSearchProvider restores one provider and ignores unknown ones', () => {
  const hidden = hideSearchProvider(hideSearchProvider(EMPTY_SEARCH_UI, 'ProviderA'), 'ProviderB');
  assert.equal(unhideSearchProvider(hidden, 'Unknown'), hidden);
  const restored = unhideSearchProvider(hidden, 'ProviderA');
  assert.deepEqual(restored.hiddenProviders, ['ProviderB']);
});

test('clearHiddenSearchProviders restores all hidden providers', () => {
  assert.equal(clearHiddenSearchProviders(EMPTY_SEARCH_UI), EMPTY_SEARCH_UI);
  const hidden = hideSearchProvider(hideSearchProvider(EMPTY_SEARCH_UI, 'ProviderA'), 'ProviderB');
  const cleared = clearHiddenSearchProviders(hidden);
  assert.deepEqual(cleared.hiddenProviders, []);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
