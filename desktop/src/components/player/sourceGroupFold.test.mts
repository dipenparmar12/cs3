import assert from 'node:assert/strict';
import {
  collapseAllOrigins,
  DEFAULT_FOLD_STATE,
  expandAllOrigins,
  expandOriginFold,
  foldNewGroups,
  foldStateOnOpen,
  isOriginCollapsed,
  loadFoldState,
  saveFoldState,
  toggleOriginFold,
} from './sourceGroupFold.ts';

const none = new Set<string>();

// Vacuous: no groups.
assert.deepEqual([...foldNewGroups(none, none, [], 0, undefined)], []);

// Short list: everything open.
assert.deepEqual([...foldNewGroups(none, none, ['A', 'B'], 10, undefined)], []);

// Long list: best and playing open, the rest folded.
assert.deepEqual([...foldNewGroups(none, none, ['A', 'B', 'C'], 40, 'C')], ['B']);

// A group the viewer opened stays open when another group streams in.
assert.deepEqual([...foldNewGroups(none, new Set(['A', 'B']), ['A', 'B', 'C'], 40, undefined)], ['C']);

// A group the viewer folded stays folded when the list shrinks below 30.
assert.deepEqual([...foldNewGroups(new Set(['A']), new Set(['A', 'B']), ['A', 'B'], 10, undefined)], ['A']);

// Persisted fold state: Collapse all stays collapsed across new origins & reopenings.
const memory = new Map<string, string>();
const store = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => { memory.set(k, v); },
};

let state = collapseAllOrigins();
saveFoldState(state, store);
let reloaded = loadFoldState(store);
assert.equal(isOriginCollapsed(reloaded, 'MovieBox', 0, 5, 'MovieBox'), true);
assert.equal(isOriginCollapsed(reloaded, 'NewProvider', 1, 5, undefined), true);

// Expanding one group while defaultCollapsed=true keeps others collapsed.
state = toggleOriginFold(reloaded, 'MovieBox', true);
saveFoldState(state, store);
reloaded = loadFoldState(store);
assert.equal(isOriginCollapsed(reloaded, 'MovieBox', 0, 5, undefined), false);
assert.equal(isOriginCollapsed(reloaded, 'Torrentio', 1, 5, undefined), true);

// Expand all clears defaultCollapsed and individual folds.
state = expandAllOrigins();
assert.equal(isOriginCollapsed(state, 'MovieBox', 0, 10, undefined), false);
assert.equal(isOriginCollapsed(state, 'Torrentio', 1, 10, undefined), false);

// It holds for a long list too, which folds by itself until then; one group can still be folded.
assert.equal(isOriginCollapsed(DEFAULT_FOLD_STATE, 'Torrentio', 1, 200, undefined), true);
assert.equal(isOriginCollapsed(state, 'Torrentio', 1, 200, undefined), false);
assert.equal(isOriginCollapsed(toggleOriginFold(state, 'Torrentio', false), 'Torrentio', 1, 200, undefined), true);
assert.equal(isOriginCollapsed(foldStateOnOpen(state), 'Torrentio', 1, 200, undefined), true);

// Collapsing one group in default-open mode persists across reload.
state = toggleOriginFold(DEFAULT_FOLD_STATE, 'Torrentio', false);
saveFoldState(state, store);
reloaded = loadFoldState(store);
assert.equal(isOriginCollapsed(reloaded, 'Torrentio', 0, 10, undefined), true);
assert.equal(isOriginCollapsed(reloaded, 'MovieBox', 1, 10, undefined), false);

// Jump-to-group expands only that group.
state = expandOriginFold(collapseAllOrigins(), 'Torrentio');
assert.equal(isOriginCollapsed(state, 'Torrentio', 1, 10, undefined), false);
assert.equal(isOriginCollapsed(state, 'MovieBox', 0, 10, undefined), true);

// Also where the list folded it by itself.
state = expandOriginFold(DEFAULT_FOLD_STATE, 'Torrentio');
assert.equal(isOriginCollapsed(state, 'Torrentio', 3, 200, undefined), false);
assert.equal(expandOriginFold(state, 'Torrentio'), state);

console.log('sourceGroupFold: ok');

// A stored "collapse all" does not greet the next opening of the panel.
import { foldStateOnOpen as onOpen } from './sourceGroupFold.ts';
assert.equal(onOpen({ defaultCollapsed: true, collapsed: [], expanded: [] }).defaultCollapsed, false);
assert.deepEqual(onOpen({ defaultCollapsed: false, collapsed: ['a'], expanded: [] }).collapsed, ['a']);
