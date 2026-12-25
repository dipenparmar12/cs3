import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildInventory, identityOf } from './inventoryView.ts';
import {
  drilldownCounts,
  extensionFacts,
  extensionLinesFor,
  extensionStatus,
  findRepositories,
  heldOffNote,
  lineShown,
  listingForRow,
  planExtensionBulk,
  planProviderBulk,
  providerLinesFor,
  providerStatus,
  readDetailsPlacement,
  readInstalledView,
  searchLines,
} from './drilldownModel.ts';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin.ts';
import type { ExtensionFailure } from '../../../electron/cs3/extensionFailures.ts';

const REPO_URL = 'https://raw.githubusercontent.com/owner/repo-a/main/plugins.json';

function plugin(name: string, patch: Partial<SitePlugin> = {}): SitePlugin {
  return { url: `https://example.test/${name}.cs3`, status: 1, version: 2, name, internalName: name, ...patch } as SitePlugin;
}

function tree(patch: Partial<ProviderTreeRepository> = {}): ProviderTreeRepository[] {
  return [
    {
      url: REPO_URL,
      name: 'Repo A',
      extensions: [
        {
          internalName: 'AnimeExt',
          name: 'Anime Ext',
          language: 'en',
          providers: [
            { name: 'Gogo', supportedTypes: ['Anime'], enabled: true, effectivelyEnabled: true },
            { name: 'Zoro', supportedTypes: ['Anime'], enabled: false, effectivelyEnabled: false },
          ],
        },
        { internalName: 'OffExt', name: 'Off Ext', enabled: false, providers: [{ name: 'Quiet', supportedTypes: [], enabled: true, effectivelyEnabled: false }] },
        { internalName: 'BrokenExt', name: 'Broken Ext', providers: [], unavailableReason: 'failed to load' },
      ],
      ...patch,
    },
  ];
}

function rowsFor(repositories: ProviderTreeRepository[], listings?: Map<string, SitePlugin[] | null>) {
  return buildInventory({
    tree: repositories,
    official: [],
    installedRepositories: [REPO_URL],
    installedNames: new Set(repositories.flatMap((r) => r.extensions.map((e) => e.internalName))),
    listings,
    adultAllowed: true,
    filters: { query: '', tags: new Set(), languages: new Set(), categories: new Set(), status: 'all', includeUnavailable: true },
  }).repositories;
}

test('installed view: repositories unless the viewer chose extensions', () => {
  assert.equal(readInstalledView(null), 'repositories', 'never chose');
  assert.equal(readInstalledView(''), 'repositories');
  assert.equal(readInstalledView('cards'), 'repositories', 'a value this build does not know');
  assert.equal(readInstalledView('extensions'), 'extensions', 'a saved choice is kept');
  assert.equal(readInstalledView('repositories'), 'repositories');
});

test('details open in the side panel unless the viewer chose a dialog', () => {
  assert.equal(readDetailsPlacement(null), 'panel');
  assert.equal(readDetailsPlacement('sheet'), 'panel');
  assert.equal(readDetailsPlacement('dialog'), 'dialog');
});

test('a repository with nothing installed and no list has nothing to open', () => {
  const [row] = rowsFor(tree({ extensions: [] }));
  assert.deepEqual(extensionLinesFor([row]), [], 'vacuous: no lines');
  assert.deepEqual(providerLinesFor([row]), []);
});

test('installed lines come first, then what the list offers that is not installed, once each', () => {
  const [row] = rowsFor(tree());
  const listing = [plugin('AnimeExt'), plugin('NewExt'), plugin('ElsewhereExt'), plugin('NewExt')];
  const lines = extensionLinesFor([row], {
    listingFor: () => listing,
    installedNames: new Set(['AnimeExt', 'OffExt', 'BrokenExt', 'ElsewhereExt']),
    leftOut: new Set(['NewExt']),
  });
  assert.deepEqual(
    lines.map((l) => extensionFacts(l).internalName),
    ['AnimeExt', 'OffExt', 'BrokenExt', 'NewExt'],
    'installed in tree order; a listed one installed from another repository is not offered again; no duplicates'
  );
  const listed = lines[3];
  assert.equal(listed.entry, null);
  assert.equal(listed.plugin?.name, 'NewExt');
  assert.equal(extensionStatus(listed), 'Excluded', 'the viewer left it out of bulk installs');
  assert.equal(extensionFacts(listed).version, 2, 'facts come from the list when nothing is installed');
});

test('across several repositories each keeps its own list', () => {
  const rows = rowsFor([...tree(), { url: 'https://example.test/b.json', name: 'Repo B', extensions: [] }]);
  const lines = extensionLinesFor(rows, { listingFor: (row) => (row.name === 'Repo B' ? [plugin('NewExt')] : null) });
  assert.deepEqual(lines.filter((l) => l.entry === null).map((l) => l.row.name), ['Repo B']);
});

test('adult-only extensions are not offered while adult content is off', () => {
  const [row] = rowsFor(tree());
  const lines = extensionLinesFor([row], { listingFor: () => [plugin('Nsfw', { tvTypes: ['NSFW'] as never })], adultAllowed: false });
  assert.equal(lines.some((l) => l.entry === null), false);
});

test('an extension status explains a switch that looks on but asks nothing', () => {
  const [row] = rowsFor(tree());
  const byName = new Map(extensionLinesFor([row]).map((l) => [extensionFacts(l).internalName, l]));
  assert.equal(extensionStatus(byName.get('AnimeExt')!), 'On');
  assert.equal(extensionStatus(byName.get('OffExt')!), 'Off');
  assert.equal(extensionStatus(byName.get('BrokenExt')!), 'Not working');
  const waiting = byName.get('BrokenExt')!;
  const notLoaded = (enabled: boolean) => ({
    ...waiting,
    entry: { providers: [], extension: { ...waiting.entry!.extension, unavailableReason: undefined, notLoaded: true, enabled } },
  });
  assert.equal(extensionStatus(notLoaded(true)), 'Getting ready');
  assert.equal(extensionStatus(notLoaded(false)), 'Off', 'off is why it has not loaded');
  const [offRow] = rowsFor(tree({ enabled: false } as Partial<ProviderTreeRepository>));
  assert.equal(offRow.installedRepository?.enabled, false);
  const anime = extensionLinesFor([offRow]).find((l) => extensionFacts(l).internalName === 'AnimeExt')!;
  assert.equal(extensionStatus(anime), 'Repository off');
});

test('sources: every one under a repository, or one extension\'s, with the switch above them named', () => {
  const [row] = rowsFor(tree());
  const all = providerLinesFor([row]);
  assert.deepEqual(all.map((l) => l.provider.name), ['Gogo', 'Zoro', 'Quiet']);
  assert.deepEqual(providerLinesFor([row], 'AnimeExt').map((l) => l.provider.name), ['Gogo', 'Zoro']);
  assert.deepEqual(providerLinesFor([row], 'Missing'), [], 'an extension that is gone has no sources');
  const status = Object.fromEntries(all.map((l) => [l.provider.name, providerStatus(l)]));
  assert.deepEqual(status, { Gogo: 'On', Zoro: 'Off', Quiet: 'Extension off' });
  assert.equal(new Set(all.map((l) => l.key)).size, all.length, 'keys are unique');
});

test('the drill-down repeats the counts of the cell that opened it', () => {
  const listing = [plugin('AnimeExt'), plugin('OffExt'), plugin('BrokenExt'), plugin('NewExt')];
  const [row] = rowsFor(tree(), new Map([[REPO_URL, listing]]));
  const counts = drilldownCounts(row, listing);
  assert.equal(counts.installed, row.installedCount);
  assert.equal(counts.listed, row.listedCount);
  assert.equal(counts.sourcesOn, row.enabledProviderCount);
  assert.equal(counts.sources, row.providerCount);
  assert.equal(listingForRow(row, new Map([[REPO_URL, listing]])), listing, 'found under the address it is fetched from');
  assert.equal(listingForRow(row, new Map()), undefined, 'never read is not the same as empty');
  assert.equal(listingForRow(row, new Map([[REPO_URL, null]])), null);
});

test('video platforms off by default: bulk Install and Turn on pass them by, their own row does not', () => {
  const youtube = {
    internalName: 'YoutubeProvider',
    name: 'YouTube',
    enabled: false,
    defaultOff: 'Off by default (YouTube). Turn it on to include it in search.',
    providers: [
      { name: 'YouTube', supportedTypes: [], enabled: false, effectivelyEnabled: false, defaultOff: 'Off by default (YouTube).' },
    ],
  };
  const [row] = rowsFor(tree({ extensions: [...tree()[0].extensions, youtube] } as Partial<ProviderTreeRepository>));
  const listing = [plugin('NewExt'), plugin('DailymotionProvider', { name: 'Dailymotion' }), plugin('PeerTube')];

  const none = extensionLinesFor([row], { listingFor: () => listing });
  const byName = new Map(none.map((l) => [extensionFacts(l).internalName, l]));
  assert.equal(extensionStatus(byName.get('YoutubeProvider')!), 'Off by default', 'installed: the tree says so');
  assert.equal(extensionStatus(byName.get('DailymotionProvider')!), 'Off by default', 'listed: decided by name');
  assert.equal(extensionStatus(byName.get('PeerTube')!), 'Off by default');
  assert.equal(extensionStatus(byName.get('NewExt')!), 'Not installed');

  const plan = planExtensionBulk(none);
  assert.deepEqual(plan.install.map((l) => extensionFacts(l).internalName), ['NewExt'], 'bulk Install leaves the platforms out');
  assert.deepEqual(plan.turnOn, ['OffExt'], 'bulk Turn on passes YouTube by; the viewer\'s own off extension still comes on');
  assert.equal(plan.heldOff, 3);
  assert.match(heldOffNote(plan.heldOff), /3 video platforms stay off/);
  assert.match(heldOffNote(1), /^1 video platform stays off/);

  const allowed = extensionLinesFor([row], { listingFor: () => listing, defaultOffAllowed: new Set(['ext:PeerTube']) });
  assert.equal(
    extensionStatus(allowed.find((l) => extensionFacts(l).internalName === 'PeerTube')!),
    'Not installed',
    'one the viewer turned on is an ordinary row again'
  );
  assert.deepEqual(planExtensionBulk([]), { install: [], turnOn: [], turnOff: [], heldOff: 0, excluded: 0 }, 'vacuous');
  const chosen = planExtensionBulk(extensionLinesFor([row], { listingFor: () => listing, leftOut: new Set(['NewExt']) }));
  assert.deepEqual([chosen.install.length, chosen.excluded], [0, 1], 'Select all, then Install, passes by what the viewer excluded');

  const sources = providerLinesFor([row]);
  const yt = sources.find((l) => l.provider.name === 'YouTube')!;
  assert.equal(providerStatus(yt), 'Off by default');
  const sourcePlan = planProviderBulk(sources);
  assert.deepEqual(sourcePlan.turnOn, ['Zoro'], 'bulk Turn on passes the platform\'s source by');
  assert.equal(sourcePlan.heldOff, 1);
});

/*
 * Wiring pinned by reading the source (tests here run under plain Node, no
 * JSX). Each was checked to fail with the change reverted.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the tables\' shared actions only change with the data a row draws from', () => {
  const screen = read('./ExtensionsScreen.tsx');
  // A new object every render rebuilt every table's columns, and each table re-scrolled to its revealed row.
  assert.match(screen, /const tableActions = useMemo<ExtensionTableActions>\(/);
  assert.match(screen, /handlersRef\.current = tableHandlers;/);
  const deps = screen.slice(screen.indexOf('const tableActions = useMemo'), screen.indexOf('const drillRow ='));
  assert.doesNotMatch(deps, /\[[^\]]*jobs\.snapshot[^\]]*\]\s*\);/, 'job progress must not rebuild the columns');
});

test('dialogs: only the newest answers Escape, and an open menu inside one closes first', () => {
  const dialog = read('../ui/Dialog.tsx');
  assert.match(dialog, /if \(!isTopDialog\(token\)\) return;/, 'a confirmation over the drill-down closes alone');
  assert.match(dialog, /querySelector\('\[data-popover\]'\)\) return;/, 'a column menu inside a dialog closes alone');
  assert.match(dialog, /\(escape\.current \?\? close\.current\)\(\)/, 'the drill-down closes its details pane first');
});

test('the details pane inside a dialog leaves Escape to the dialog', () => {
  const inspector = read('./EntityInspector.tsx');
  assert.match(inspector, /if \(placement !== 'panel'\) return;/);
});

test('a repository list that lands after the tree updates the counts it feeds', () => {
  const screen = read('./ExtensionsScreen.tsx');
  // The listings map is filled in place; keyed on its identity alone, "2 of 4" stayed "2" until the next refresh.
  const inventory = screen.slice(screen.indexOf('const inventoryAll = useMemo'), screen.indexOf('const inventoryRef'));
  assert.match(inventory, /catalogListings, listingsSize,/);
});

const OTHER_URL = 'https://raw.githubusercontent.com/owner/repo-b/main/plugins.json';
const twoRepositories = () => {
  const rows = buildInventory({
    tree: tree(),
    official: [],
    installedRepositories: [REPO_URL, OTHER_URL],
    installedNames: new Set(['AnimeExt', 'OffExt', 'BrokenExt']),
    listings: new Map([[OTHER_URL, [plugin('HindiMovies', { language: 'hi' }), plugin('AnimeExt')]]]),
    adultAllowed: true,
    filters: { query: '', tags: new Set(), languages: new Set(), categories: new Set(), status: 'all', includeUnavailable: true },
  }).repositories;
  const options = {
    listingFor: (row: (typeof rows)[number]) => (row.fetchUrl === OTHER_URL ? [plugin('HindiMovies', { language: 'hi' }), plugin('AnimeExt')] : null),
    installedNames: new Set(['AnimeExt', 'OffExt', 'BrokenExt']),
    updates: new Set(['AnimeExt', 'OffExt']),
  };
  return { rows, options, linesOf: (row: (typeof rows)[number]) => extensionLinesFor([row], options) };
};
const names = (lines: ReturnType<typeof extensionLinesFor>) => lines.map((line) => extensionFacts(line).internalName);

test('one list over every repository: installed first, then what each still offers, once', () => {
  const { rows, options } = twoRepositories();
  const lines = extensionLinesFor(rows, options);
  assert.deepEqual(names(lines), ['AnimeExt', 'OffExt', 'BrokenExt', 'HindiMovies']);
  assert.deepEqual(names(lines.filter((line) => lineShown(line, 'installed'))), ['AnimeExt', 'OffExt', 'BrokenExt']);
  assert.deepEqual(names(lines.filter((line) => lineShown(line, 'available'))), ['HindiMovies']);
  assert.equal(extensionStatus(lines[0]), 'Update ready');
  assert.equal(extensionStatus(lines[1]), 'Off', 'what is turned off is not offered an update');
});

test('a search finds extensions by name, source, language and repository', () => {
  const { rows, options } = twoRepositories();
  const lines = extensionLinesFor(rows, options);
  assert.deepEqual(names(searchLines(lines, 'zoro')), ['AnimeExt'], 'by a source it holds');
  assert.deepEqual(names(searchLines(lines, 'hindi')), ['HindiMovies']);
  assert.deepEqual(names(searchLines(lines, 'anime repo a')), ['AnimeExt'], 'every word, in any field');
  assert.equal(searchLines(lines, '').length, lines.length);
});

test('a repository found by what it holds opens on the matches; one found by name does not', () => {
  const { rows, linesOf } = twoRepositories();
  const found = findRepositories(rows, linesOf, 'all', 'hindimovies');
  assert.deepEqual(found.rows.map((row) => row.fetchUrl), [OTHER_URL]);
  assert.equal(found.open.has(found.rows[0].key), true);
  const byName = findRepositories(rows, linesOf, 'all', 'repo-b');
  assert.equal(byName.rows.length, 1);
  assert.equal(byName.open.size + byName.inside.size, 0);
});

test('a repository is found by the owner and name in its address, whichever address was typed', () => {
  const { rows: published, linesOf } = twoRepositories();
  const rows = published.map((row, index) => ({ ...row, name: `Listed ${index}`, url: `https://short.example/${index}` }));
  for (const row of rows) {
    const other = `${row.fetchUrl.replace(/\/[^/]*$/, '')}/another.json`;
    const found = findRepositories(rows, linesOf, 'all', identityOf(other));
    assert.deepEqual(found.rows.map((hit) => hit.key), [row.key]);
  }
});

test('many matching repositories are listed, and none opens by itself', () => {
  const { rows, linesOf } = twoRepositories();
  const holder = rows.find((row) => row.fetchUrl === OTHER_URL)!;
  const many = Array.from({ length: 9 }, (_, index) => ({ ...holder, key: `copy-${index}` }));
  const found = findRepositories(many, linesOf, 'all', 'hindimovies');
  assert.equal(found.rows.length, 9);
  assert.equal(found.inside.size, 9);
  assert.equal(found.open.size, 0);
});

test('the filters keep repositories with something to show, and one whose list is unread', () => {
  const { rows, linesOf } = twoRepositories();
  const unread = { ...rows[0], key: 'unread', installed: false, listedCount: null, extensions: [] };
  const full = { ...rows.find((row) => row.fetchUrl === REPO_URL)!, key: 'full', listedCount: 3 };
  const held = (row: (typeof rows)[number]) => (row.key === 'unread' ? [] : linesOf(row));
  const shown = findRepositories([...rows, unread, full], held, 'available', '').rows.map((row) => row.key);
  assert.equal(shown.includes('unread'), true);
  assert.equal(shown.includes('full'), false, 'nothing left to install there');
  assert.equal(findRepositories([unread], linesOf, 'installed', '').rows.length, 0);
});

const failure = (internalName: string, kind: 'install' | 'update', message = 'HTTP 404 Not Found'): [string, ExtensionFailure] =>
  [internalName, { internalName, name: internalName, kind, message, at: 5, count: 2, lasting: true, builds: [] }];
const kept = (lines: ReturnType<typeof extensionLinesFor>, show: Parameters<typeof lineShown>[1]) => names(lines.filter((line) => lineShown(line, show)));

test('"Not installed" is what installing all of it would install: nothing excluded, failed or marked down', () => {
  const [row] = rowsFor(tree());
  const listing = [plugin('NewExt'), plugin('Failed'), plugin('Marked', { status: 0 }), plugin('Left'), plugin('Gone'), plugin('YouTube')];
  const lines = extensionLinesFor([row], {
    listingFor: () => listing,
    leftOut: new Set(['Left']),
    uninstalled: new Set(['Gone']),
    failures: new Map([failure('Failed', 'install'), failure('Left', 'install')]),
  });
  assert.deepEqual(kept(lines, 'available'), ['NewExt']);
  assert.deepEqual(kept(lines, 'problems'), ['BrokenExt', 'Failed', 'Marked'], 'one the viewer excluded is no longer a problem');
  assert.deepEqual(names(planExtensionBulk(lines.filter((line) => lineShown(line, 'available'))).install), ['NewExt']);
  const status = Object.fromEntries(lines.map((line) => [extensionFacts(line).internalName, extensionStatus(line)]));
  assert.deepEqual([status.Failed, status.Marked, status.Gone, status.YouTube], ['Couldn’t install', 'Not working', 'Excluded', 'Off by default']);
  assert.deepEqual(lines.find((line) => line.plugin?.name === 'Failed')!.problem, { kind: 'install', message: 'HTTP 404 Not Found', at: 5, count: 2 });
});

test('a failed update is a problem of the installed one, until it is switched off', () => {
  const [row] = rowsFor(tree());
  const lines = extensionLinesFor([row], { failures: new Map([failure('AnimeExt', 'update'), failure('OffExt', 'update')]) });
  assert.deepEqual(kept(lines, 'problems'), ['AnimeExt', 'BrokenExt']);
  assert.equal(extensionStatus(lines[0]), 'Couldn’t update');
});

test('one that adds no source of its own is installed, not a problem', () => {
  for (const [reason, isProblem] of [
    ['This extension loaded but registered no providers.', false],
    ['Its provider name is already registered by another extension: X (held by Y).', false],
    ['NoClassDefFoundError: android/widget/Spinner', true],
  ] as const) {
    const [row] = rowsFor(tree({ extensions: [{ internalName: 'Tool', name: 'Tool', providers: [], unavailableReason: reason }] } as Partial<ProviderTreeRepository>));
    assert.equal(lineShown(extensionLinesFor([row])[0], 'problems'), isProblem, reason);
  }
});

test('listed by several, an extension is counted once, by the copy that would be installed', () => {
  const rows = rowsFor([...tree({ enabled: false } as Partial<ProviderTreeRepository>), ...['b', 'c', 'd'].map((id) => ({ url: `https://example.test/${id}.json`, name: `Repo ${id}`, extensions: [] }))]);
  const copies: Record<string, SitePlugin> = { 'Repo A': plugin('Shared', { version: 9 }), 'Repo b': plugin('Shared', { version: 7, status: 0 }), 'Repo c': plugin('Shared', { version: 2 }), 'Repo d': plugin('Shared', { version: 4 }) };
  const lines = extensionLinesFor(rows, { listingFor: (row) => [copies[row.name]] }).filter((line) => line.entry === null);
  assert.deepEqual(lines.map((line) => [line.row.name, line.excluded, line.problem]), [['Repo d', false, null]]);
});

test('what a removed or switched-off repository lists is not counted as not installed', () => {
  const [row] = rowsFor(tree({ enabled: false } as Partial<ProviderTreeRepository>));
  assert.deepEqual(kept(extensionLinesFor([row], { listingFor: () => [plugin('NewExt')] }), 'available'), []);
  const removed = { ...row, installed: false, installedRepository: undefined, extensions: [] };
  const lines = extensionLinesFor([removed], { listingFor: () => [plugin('NewExt')], removedRepositories: new Set([row.fetchUrl]) });
  assert.deepEqual([kept(lines, 'available'), extensionStatus(lines[0])], [[], 'Repository off']);
});
