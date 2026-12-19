/**
 * Each sidebar screen keeps its own place.
 *
 *   node --experimental-strip-types src/utils/tabNavigation.test.mts
 */
import assert from 'node:assert/strict';
import {
  depthOf,
  emptyNavigation,
  isSameNavigationItem,
  pop,
  push,
  reset,
  scrollKey,
  topOf,
  type NavigationItem,
} from './tabNavigation.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('a page opened from Search is still there after visiting History', () => {
  let state = emptyNavigation<string>();
  state = push(state, 'search', 'The Matrix');
  // Visiting another screen does not touch Search's stack.
  assert.equal(topOf(state, 'history'), null);
  assert.equal(topOf(state, 'search'), 'The Matrix');
});

test('Back walks the chain of related titles, then returns to the list', () => {
  let state = emptyNavigation<string>();
  state = push(state, 'search', 'The Matrix');
  state = push(state, 'search', 'The Matrix Reloaded');
  assert.equal(depthOf(state, 'search'), 2);
  state = pop(state, 'search');
  assert.equal(topOf(state, 'search'), 'The Matrix');
  state = pop(state, 'search');
  assert.equal(topOf(state, 'search'), null);
  assert.equal(pop(state, 'search'), state, 'popping the root changes nothing');
});

test('screens are independent', () => {
  let state = emptyNavigation<string>();
  state = push(state, 'search', 'A');
  state = push(state, 'library', 'B');
  state = reset(state, 'search');
  assert.equal(topOf(state, 'search'), null);
  assert.equal(topOf(state, 'library'), 'B');
});

test('history is bounded, dropping the oldest', () => {
  let state = emptyNavigation<number>();
  for (let i = 0; i < 40; i++) state = push(state, 'home', i, 30);
  assert.equal(depthOf(state, 'home'), 30);
  assert.equal(topOf(state, 'home'), 39);
});

test('scroll keys separate screens and depths', () => {
  assert.notEqual(scrollKey('search', 0), scrollKey('search', 1));
  assert.notEqual(scrollKey('search', 0), scrollKey('library', 0));
});

test('pushing the same item consecutively is a no-op so Back does not show it again', () => {
  let state = emptyNavigation<NavigationItem>();
  const a1: NavigationItem = { name: 'The Matrix', url: 'https://a.test/matrix', year: 1999, imdbId: 'tt0133093' };
  const a2: NavigationItem = { name: 'The Matrix', url: 'https://a.test/matrix', year: 1999, imdbId: 'tt0133093' };
  state = push(state, 'search', a1, 30, isSameNavigationItem);
  const afterDup = push(state, 'search', a2, 30, isSameNavigationItem);
  assert.equal(afterDup, state);
  assert.equal(depthOf(afterDup, 'search'), 1);
  assert.equal(topOf(pop(afterDup, 'search'), 'search'), null);
});

test('revisiting an earlier item collapses the duplicate so Back never lands on it twice', () => {
  let state = emptyNavigation<NavigationItem>();
  const a: NavigationItem = { name: 'The Matrix', url: 'https://a.test/matrix', year: 1999, imdbId: 'tt0133093' };
  const b: NavigationItem = { name: 'The Matrix Reloaded', url: 'https://a.test/reloaded', year: 2003, imdbId: 'tt0234215' };
  const aFromCatalogue: NavigationItem = { name: 'The Matrix', url: 'cs3meta://cinemeta/movie/tt0133093', year: 1999 };
  state = push(state, 'search', a, 30, isSameNavigationItem);
  state = push(state, 'search', b, 30, isSameNavigationItem);
  state = push(state, 'search', aFromCatalogue, 30, isSameNavigationItem);
  assert.equal(depthOf(state, 'search'), 2);
  assert.equal(topOf(state, 'search'), aFromCatalogue);
  state = pop(state, 'search');
  assert.equal(topOf(state, 'search'), b);
  state = pop(state, 'search');
  assert.equal(topOf(state, 'search'), null);
});

test('isSameNavigationItem matches alternates, IMDb ids, and title+year, while keeping distinct works separate', () => {
  assert.equal(
    isSameNavigationItem(
      { name: 'Dune', url: 'cs3meta://cinemeta/movie/tt1160419', alternates: [{ url: 'https://p.test/dune' }] },
      { name: 'Dune', url: 'https://p.test/dune' }
    ),
    true
  );
  assert.equal(
    isSameNavigationItem(
      { name: 'The Matrix', url: 'https://p1.test/m1', year: 1999, type: 'Movie' },
      { name: 'The Matrix', url: 'https://p2.test/m2', year: 1999, type: 'Movie' }
    ),
    true
  );
  assert.equal(
    isSameNavigationItem(
      { name: 'Dune', url: 'https://p.test/dune-1984', year: 1984, type: 'Movie' },
      { name: 'Dune', url: 'https://p.test/dune-2021', year: 2021, type: 'Movie' }
    ),
    false
  );
  assert.equal(
    isSameNavigationItem(
      { name: 'Fargo', url: 'https://p.test/fargo-movie', year: 1996, type: 'Movie' },
      { name: 'Fargo', url: 'https://p.test/fargo-show', year: 1996, type: 'TvSeries' }
    ),
    false
  );
  assert.equal(isSameNavigationItem({}, {}), false);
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
