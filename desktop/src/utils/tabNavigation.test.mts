/**
 * Each sidebar screen keeps its own place.
 *
 *   node --experimental-strip-types src/utils/tabNavigation.test.mts
 */
import assert from 'node:assert/strict';
import {
  advance,
  decline,
  depthOf,
  emptyNavigation,
  isSameNavigationItem,
  leftPage,
  pop,
  push,
  reachable,
  reset,
  resume,
  scrollKey,
  topOf,
  toRoot,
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

// Issue #109: the sidebar opens the screen, not the page last open on it.
test('the sidebar opens the screen itself, and Resume puts every page back', () => {
  let state = push(push(emptyNavigation<string>(), 'search', 'A'), 'search', 'B');
  state = push(state, 'library', 'L');
  state = toRoot(state, 'search');
  assert.equal(topOf(state, 'search'), null);
  assert.equal(leftPage(state, 'search'), 'B', 'the offer names the page that was on screen');
  assert.equal(topOf(state, 'library'), 'L', 'the other screens keep theirs');
  state = resume(state, 'search');
  assert.deepEqual(state.stacks.search, ['A', 'B']);
  assert.equal(leftPage(state, 'search'), null, 'offered once');
  assert.equal(topOf(pop(state, 'search'), 'search'), 'A', 'and Back walks the same way');
});

test('Resume returns to the page that was open, not to one stepped back from', () => {
  let state = push(push(emptyNavigation<string>(), 'home', 'A'), 'home', 'B');
  state = toRoot(pop(state, 'home'), 'home');
  assert.equal(leftPage(state, 'home'), 'A');
  state = resume(state, 'home');
  assert.deepEqual(state.stacks.home, ['A']);
  assert.equal(topOf(advance(state, 'home'), 'home'), 'B', 'which Forward still reaches');
});

test('Back alone makes no offer; Forward undoes it; opening a page forgets what was ahead', () => {
  const back = pop(push(emptyNavigation<string>(), 'home', 'A'), 'home');
  assert.equal(leftPage(back, 'home'), null);
  assert.equal(topOf(advance(back, 'home'), 'home'), 'A');
  const other = push(toRoot(push(emptyNavigation<string>(), 'home', 'A'), 'home'), 'home', 'B');
  assert.equal(leftPage(other, 'home'), null);
  assert.equal(advance(other, 'home'), other);
});

test('declining the offer keeps Forward; a new search keeps nothing', () => {
  const root = toRoot(push(emptyNavigation<string>(), 'search', 'A'), 'search');
  const declined = decline(root, 'search');
  assert.equal(leftPage(declined, 'search'), null);
  assert.equal(topOf(advance(declined, 'search'), 'search'), 'A');
  assert.deepEqual(reset(root, 'search'), emptyNavigation());
});

test('at a root there is nothing to leave, resume or advance to', () => {
  const state = emptyNavigation<string>();
  assert.equal(toRoot(state, 'home'), state);
  assert.equal(resume(state, 'home'), state);
  assert.equal(advance(state, 'home'), state);
  assert.equal(decline(state, 'home'), state);
  assert.equal(leftPage(state, 'home'), null);
});

test('a page left open can still be reached, so what was opened over it is kept', () => {
  const state = toRoot(push(emptyNavigation<string>(), 'search', 'A'), 'search');
  assert.deepEqual(reachable(state), { search: ['A'] });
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
