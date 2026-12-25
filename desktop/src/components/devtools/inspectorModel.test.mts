/**
 * The UI inspector's reading of React's fiber tree, and the report it copies.
 *
 *   node --experimental-strip-types src/components/devtools/inspectorModel.test.mts
 *
 * Fake fibers, because every wrong answer here sends someone to the wrong
 * file: the nearest *application* component must win over library wrappers,
 * memo/forwardRef must unwrap to their real name and source, and the copied
 * report must lead with the component and its location.
 */
import assert from 'node:assert/strict';
import {
  FiberTag,
  classifyState,
  componentPath,
  componentState,
  findImmediateChildren,
  firstHostNode,
  formatForAgent,
  groupChildComponents,
  isAppSourcePath,
  isElementNode,
  parseLocation,
  preview,
  shortLocation,
  visibleProps,
  type Fiber,
  type Inspection,
  type SourceNodeDetails,
} from './inspectorModel.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

function fn(name: string, source?: string): unknown {
  const f = function () {};
  Object.defineProperty(f, 'name', { value: name });
  if (source) Object.defineProperty(f, '__cs3Source', { value: source });
  return f;
}

function fiber(tag: number, type: unknown, props: Record<string, unknown> = {}, parent: Fiber | null = null): Fiber {
  return { tag, type, return: parent, child: null, sibling: null, memoizedProps: props, memoizedState: null };
}

test('the path runs root first and keeps only component fibers', () => {
  const app = fiber(FiberTag.FunctionComponent, fn('App', 'src/App.tsx:10:1'));
  const host = fiber(FiberTag.HostComponent, 'div', {}, app);
  const card = fiber(FiberTag.FunctionComponent, fn('PosterCard', 'src/components/PosterCard.tsx:65:14'), { 'data-cs3-site': 'src/views/SearchView.tsx:564:11', title: 'Mean Girls' }, host);
  const button = fiber(FiberTag.HostComponent, 'button', {}, card);
  const path = componentPath(button);
  assert.deepEqual(path.map((entry) => entry.name), ['App', 'PosterCard']);
  assert.equal(path[1].renderedAt, 'src/views/SearchView.tsx:564:11');
  assert.equal(path[1].definedAt, 'src/components/PosterCard.tsx:65:14');
  assert.deepEqual(path[1].props, { title: 'Mean Girls' }, 'stamps and children are not props worth showing');
});

test('memo and forwardRef unwrap to the real component and its source', () => {
  const inner = fn('ProgressBar', 'src/components/ProgressBar.tsx:4:1');
  const memoed = { $$typeof: Symbol.for('react.memo'), type: { $$typeof: Symbol.for('react.forward_ref'), render: inner } };
  const path = componentPath(fiber(FiberTag.MemoComponent, memoed));
  assert.equal(path[0].name, 'ProgressBar');
  assert.equal(path[0].definedAt, 'src/components/ProgressBar.tsx:4:1');
  assert.equal(path[0].kind, 'app');
});

test('components without a source stamp are library code; wrappers are framework', () => {
  const path = componentPath(
    fiber(FiberTag.FunctionComponent, fn('LucideIcon'), {}, fiber(FiberTag.ClassComponent, fn('ErrorBoundary', 'src/components/ErrorBoundary.tsx:1:1')))
  );
  assert.deepEqual(path.map((entry) => entry.kind), ['framework', 'library']);
});

test('state reads useState hooks only, in order', () => {
  const component = fiber(FiberTag.FunctionComponent, fn('X'));
  component.memoizedState = {
    memoizedState: 42,
    queue: { dispatch() {} },
    next: { memoizedState: { current: null }, queue: null, next: { memoizedState: 'open', queue: { dispatch() {} }, next: null } },
  };
  assert.deepEqual(componentState(component), [42, 'open']);
});

test('values preview as one short line', () => {
  assert.equal(preview('Mean Girls'), '"Mean Girls"');
  assert.equal(preview(42), '42');
  assert.equal(preview(function onPlay() {}), 'ƒ onPlay()');
  assert.equal(preview([1, 2, 3, 4, 5]), '[1, 2, 3, … 2 more]');
  assert.equal(preview({ a: 1, b: { c: 2 } }), '{ a: 1, b: {…1} }');
});

test('locations parse and shorten', () => {
  assert.deepEqual(parseLocation('src/views/X.tsx:12:5'), { file: 'src/views/X.tsx', line: 12, column: 5 });
  assert.equal(shortLocation('src/views/X.tsx:12:5'), 'src/views/X.tsx:12');
  assert.equal(parseLocation(undefined), null);
});

test('the copied report leads with the component, its source and its nesting', () => {
  const home = fiber(FiberTag.FunctionComponent, fn('Home', 'src/views/HomeView.tsx:80:1'));
  const card = fiber(FiberTag.FunctionComponent, fn('PosterCard', 'src/components/PosterCard.tsx:65:14'), { title: 'Mean Girls', onPlayDirectly: function handleQuickPlay() {}, 'data-cs3-site': 'src/views/HomeView.tsx:533:15' }, home);
  const hierarchy = componentPath(card);
  const inspection: Inspection = {
    element: {
      tag: 'button',
      classes: ['play-button-overlay'],
      writtenAt: 'src/components/PosterCard.tsx:209:11',
      attributes: [['aria-label', 'Play Mean Girls']],
      handlers: [{ name: 'onClick', on: 'button.play-button-overlay', at: 'src/components/PosterCard.tsx:209:11', depth: 0 }],
      size: { width: 34, height: 34 },
    },
    content: { kind: 'text', text: 'Play Mean Girls' },
    hierarchy,
    responsible: hierarchy[1],
    immediateChildren: [],
  };
  const text = formatForAgent(inspection, undefined, null, {
    hierarchy: true,
    props: true,
    state: true,
    interaction: true,
  });
  const lines = text.split('\n');
  assert.equal(lines[0], 'UI Component:');
  assert.equal(lines[1], '  PosterCard');
  assert.match(text, /defined {3}src\/components\/PosterCard\.tsx:65:14/);
  assert.match(text, /rendered {2}src\/views\/HomeView\.tsx:533:15/);
  assert.match(text, /element {3}src\/components\/PosterCard\.tsx:209:11/);
  assert.match(text, /Content:\n {2}"Play Mean Girls"/);
  assert.match(text, /\n {2}Home {2}\(src\/views\/HomeView\.tsx:80\)\n {4}PosterCard {2}\(src\/components\/PosterCard\.tsx:65\) {2}← selected/);
  assert.match(text, /title: "Mean Girls"/);
  assert.match(text, /onClick on <button\.play-button-overlay>/);
  assert.match(text, /onPlayDirectly \(prop of PosterCard\)/);
});

test('without stamps the report says how to get them instead of inventing a location', () => {
  const inspection: Inspection = {
    element: { tag: 'div', classes: [], attributes: [], handlers: [], size: { width: 1, height: 1 } },
    hierarchy: [],
    immediateChildren: [],
  };
  assert.match(formatForAgent(inspection, undefined), /no source location — run the app with `bun run dev`/);
});

test('findImmediateChildren discovers only app child components and skips library wrappers', () => {
  const root = fiber(FiberTag.FunctionComponent, fn('SearchView', 'src/views/SearchView.tsx:10:1'));
  const container = fiber(FiberTag.HostComponent, 'div', {}, root);
  root.child = container;

  const icon = fiber(FiberTag.FunctionComponent, fn('Search'), {}, container); // library (no __cs3Source)
  const tabs = fiber(FiberTag.FunctionComponent, fn('TypeTabs', 'src/components/TypeTabs.tsx:5:1'), {}, container);
  const facet = fiber(FiberTag.FunctionComponent, fn('FacetMenu', 'src/components/FacetMenu.tsx:8:1'), {}, container);
  const deepChild = fiber(FiberTag.FunctionComponent, fn('TabItem', 'src/components/TabItem.tsx:1:1'), {}, tabs);
  tabs.child = deepChild;

  container.child = icon;
  icon.sibling = tabs;
  tabs.sibling = facet;

  const immediate = findImmediateChildren(root);
  assert.deepEqual(immediate.map((c) => c.name), ['TypeTabs', 'FacetMenu']);
});

test('isAppSourcePath and visibleProps exclude node_modules and DOM/styling noise', () => {
  assert.equal(isAppSourcePath('src/views/Home.tsx:10:1'), true);
  assert.equal(isAppSourcePath('node_modules/lucide-react/dist/esm/icons/play.js:1:1'), false);
  assert.equal(isAppSourcePath('electron/main.ts:1:1'), false);
  assert.deepEqual(
    visibleProps({
      title: 'Dune',
      className: 'card',
      style: { color: 'red' },
      'aria-label': 'Play',
      'data-cs3-loc': 'src/a.tsx:1:1',
      empty: undefined,
      children: 'hi',
    }),
    { title: 'Dune' }
  );
});

test('groupChildComponents collapses repeated app children with counts', () => {
  const f1 = fiber(FiberTag.FunctionComponent, fn('PosterCard', 'src/components/PosterCard.tsx:1:1'));
  const f2 = fiber(FiberTag.FunctionComponent, fn('PosterCard', 'src/components/PosterCard.tsx:1:1'));
  const f3 = fiber(FiberTag.FunctionComponent, fn('FilterChip', 'src/components/FilterChip.tsx:1:1'));
  const grouped = groupChildComponents([
    { name: 'PosterCard', kind: 'app', definedAt: 'src/components/PosterCard.tsx:1:1', props: {}, state: [], fiber: f1 },
    { name: 'PosterCard', kind: 'app', definedAt: 'src/components/PosterCard.tsx:1:1', props: {}, state: [], fiber: f2 },
    { name: 'FilterChip', kind: 'app', definedAt: 'src/components/FilterChip.tsx:1:1', props: {}, state: [], fiber: f3 },
  ]);
  assert.deepEqual(grouped.map((g) => `${g.name}×${g.count}`), ['PosterCard×2', 'FilterChip×1']);
});

test('classifyState categorizes flags, filters, status, and collections, ignoring noise', () => {
  assert.equal(classifyState(true, 0)?.category, 'flag');
  assert.equal(classifyState('all', 1)?.category, 'filter');
  assert.equal(classifyState(42, 2)?.category, 'status');
  assert.equal(classifyState([1, 2, 3], 3)?.category, 'data');
  assert.equal(classifyState(undefined, 4), null);
  assert.equal(classifyState({ width: 0, height: 0, top: 0, left: 0 }, 5), null);
});

test('formatForAgent includes rendered items, JSX snippet/bindings, and excludes library/role noise', () => {
  const root = fiber(FiberTag.FunctionComponent, fn('SearchView', 'src/views/SearchView.tsx:10:1'));
  const container = fiber(FiberTag.HostComponent, 'div', {}, root);
  root.child = container;
  const card1 = fiber(FiberTag.FunctionComponent, fn('PosterCard', 'src/components/PosterCard.tsx:5:1'), {}, container);
  const card2 = fiber(FiberTag.FunctionComponent, fn('PosterCard', 'src/components/PosterCard.tsx:5:1'), {}, container);
  container.child = card1;
  card1.sibling = card2;

  const inspection: Inspection = {
    element: { tag: 'div', classes: ['search-view'], writtenAt: 'src/views/SearchView.tsx:40:7', attributes: [], handlers: [], size: { width: 100, height: 50 } },
    content: { kind: 'text', text: 'Madame Web' },
    renderedItems: { itemIndex: 1, totalItems: 12, children: [] },
    hierarchy: [
      {
        name: 'SearchView',
        kind: 'app',
        definedAt: 'src/views/SearchView.tsx:10:1',
        props: { query: 'Madame Web' },
        state: ['all', true],
        fiber: root,
      },
    ],
    immediateChildren: [],
  };
  const sourceNode: SourceNodeDetails = {
    file: 'src/views/SearchView.tsx',
    line: 40,
    column: 7,
    tag: 'PosterCard',
    snippet: '<PosterCard item={item} />',
    bindings: [{ kind: 'prop', name: 'item', expression: 'item' }],
    conditions: [{ type: 'map', expression: 'results', alias: 'item', line: 39 }],
  };

  const minimal = formatForAgent(inspection, inspection.hierarchy[0], sourceNode);
  assert.match(minimal, /jsx {7}<PosterCard item=\{item\} \/>/);
  assert.match(minimal, /Content:\n {2}"Madame Web"/);
  assert.doesNotMatch(minimal, /JSX Expressions:|Rendered Items:|Source Tree|Props \(|State \(|Layout:|Interaction:/);

  const output = formatForAgent(inspection, inspection.hierarchy[0], sourceNode, {
    content: true,
    items: true,
    expressions: true,
    hierarchy: true,
    props: true,
    state: true,
    layout: true,
    interaction: true,
  });
  assert.match(output, /jsx {7}<PosterCard item=\{item\} \/>/);
  assert.match(output, /Content:\n {2}"Madame Web"/);
  assert.match(output, /Item 2 of 12/);
  assert.match(output, /results\.map\(item\)/);
  assert.match(output, /children {2}PosterCard ×2/);
  assert.match(output, /JSX Expressions:/);
  assert.match(output, /\[0\] "all"\s+\(filter\)/);
  assert.match(output, /\[1\] true\s+\(flag\)/);
  assert.match(output, /Layout:\n {2}element {3}div\.search-view {2}\(100×50\)/);
  assert.doesNotMatch(output, /Role:|Contexts:/);
});

test('isElementNode and firstHostNode work across window realms', () => {
  const crossRealmEl = { nodeType: 1, tagName: 'BUTTON' };
  const textNode = { nodeType: 3, textContent: 'Play' };
  assert.equal(isElementNode(crossRealmEl), true);
  assert.equal(isElementNode(textNode), false);
  assert.equal(isElementNode(null), false);
  assert.equal(isElementNode({}), false);

  const hostFiber = fiber(FiberTag.HostComponent, 'button');
  hostFiber.stateNode = crossRealmEl;
  const compFiber = fiber(FiberTag.FunctionComponent, fn('SourcePanelRow', 'src/components/player/SourcePanelRow.tsx:1:1'));
  compFiber.child = hostFiber;
  assert.equal(firstHostNode(compFiber), crossRealmEl);
});

let failed = 0;
for (const [name, run] of tests) {
  try {
    run();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
