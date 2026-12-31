import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackupSections } from '../backupSections.ts';
import { addressMark } from './removals.ts';
import { BackupService, type CollectOptions } from '../backupService.ts';
import { savedSearchKey } from '../../savedSearches.ts';
import type { RestorePlan } from '../../../src/types/backup.ts';
import type { HistoryEvent } from '../../../src/types/history.ts';
import type { LibraryEntry, SavedPlayback } from '../../../src/types/library.ts';
import type { Bookmark } from '../bookmarkStore.ts';
import type { WatchProgress } from '../libraryStore.ts';
import { canonical } from './collection.ts';
import { fakeDeps } from './fakeStores.mts';

/**
 * What "merge" means for each kind of record, one rule at a time
 * (`docs/roadmap/2026-12-23-reset-restore-and-first-run.md` §4).
 *
 * The owner's example is the first test: A, B, C here and A, B, C, D, E in the
 * backup end as A, B, C, D, E. The last one runs every store at once: merging
 * the same file a second time must find nothing to do.
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-merge-'));
type Install = ReturnType<typeof fakeDeps>;
let n = 0;

function serviceOf(install: Install, platform = 'win32 10.0') {
  return new BackupService(createBackupSections(install.deps), 'test', platform, {
    recoveryDir: fs.mkdtempSync(path.join(tmp, 'rec-')),
  });
}

/** An installation holding `state`, and a backup file of it. */
function backupOf(fill: (state: Install['state']) => void, options: CollectOptions = {}, platform?: string): string {
  const install = fakeDeps();
  fill(install.state);
  const file = path.join(tmp, `${n++}.json`);
  const written = serviceOf(install, platform).write(file, options);
  assert.equal(written.ok, true, written.error ?? 'the backup was not written');
  assert.deepEqual(written.missing, []);
  return file;
}

function here(fill: (state: Install['state']) => void) {
  const install = fakeDeps();
  fill(install.state);
  return { ...install, service: serviceOf(install) };
}

const all = (service: BackupService) => service.categories().map((category) => category.id);

const run = async (service: BackupService, file: string, extra: Partial<RestorePlan> = {}) => {
  const summary = await service.restore(file, { mode: 'smart', sections: all(service), ...extra });
  assert.equal(summary.ok, true, summary.error ?? 'the restore did not finish');
  assert.deepEqual(summary.sections.filter((row) => row.status === 'failed'), []);
  return summary;
};

/** What the preview says a merge would change. */
function changes(service: BackupService, file: string, mode: RestorePlan['mode'] = 'smart') {
  const read = service.analyze(file);
  assert.ok(read.ok);
  return read.analysis.sections
    .map(({ id, projection }) => ({ id, ...projection[mode] }))
    .filter((row) => row.add + row.update + row.remove > 0)
    .map((row) => `${row.id} +${row.add} ~${row.update} -${row.remove}`);
}

const title = (key: string, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  key,
  title: key,
  urls: [`https://one/${key}`],
  status: 'Completed' as LibraryEntry['status'],
  addedAt: 10,
  updatedAt: 10,
  ...extra,
});
const position = (key: string, extra: Partial<WatchProgress> = {}): WatchProgress => ({
  key,
  title: key,
  mediaUrl: `https://one/${key}`,
  positionSeconds: 60,
  durationSeconds: 100,
  updatedAt: 10,
  completed: false,
  ...extra,
});
const event = (id: string, extra: Partial<HistoryEvent> = {}): HistoryEvent =>
  ({ id, title: id, mediaKey: id, timestamp: 10, action: 'playback_started', status: 'Played', ...extra }) as HistoryEvent;
const page = (url: string, extra: Partial<Bookmark> = {}): Bookmark => ({
  id: url,
  mediaUrl: url,
  title: url,
  origin: {},
  savedAt: 10,
  openCount: 0,
  ...extra,
});
const playback = (release: string, savedAt = 10): SavedPlayback =>
  ({ savedAt, source: { title: release, providerName: 'P' } }) as SavedPlayback;
const setting = (key: string, value: unknown) => ({
  bucket: 'datastore' as const,
  type: '_String' as const,
  key,
  value: typeof value === 'string' ? value : JSON.stringify(value),
});
const valueOf = (state: Install['state'], key: string) => {
  const text = state.datastore.find((row) => row.key === key)?.value as string;
  return JSON.parse(text);
};
const LATER = Date.now() + 60_000;

test('A, B, C here and A, B, C, D, E in the backup end as A, B, C, D, E; twice changes nothing; undo gives A, B, C', async () => {
  const watched = (names: string) => [...names].map((name) => title(name));
  const file = backupOf((state) => {
    state.entries = watched('ABCDE');
    state.history = [...'ABCDE'].map((name) => event(name));
  });
  const { state, service } = here((own) => {
    own.entries = watched('ABC');
    own.history = [...'ABC'].map((name) => event(name));
  });
  assert.deepEqual(changes(service, file), ['library +2 ~0 -0', 'history +2 ~0 -0']);
  await run(service, file);
  assert.deepEqual(state.entries.map((row) => row.key).join(''), 'ABCDE');
  assert.deepEqual(state.history.map((row) => row.id).join(''), 'ABCDE');
  assert.deepEqual(changes(service, file), []);
  await service.undo();
  assert.deepEqual(state.entries.map((row) => row.key).join(''), 'ABC');
  assert.deepEqual(state.history.map((row) => row.id).join(''), 'ABC');
});

test('a title: the later change wins on both sides, and the addresses of both are kept', async () => {
  const older = title('A', { status: 'Watching' as LibraryEntry['status'], urls: ['u:old', 'u:both'], posterUrl: 'poster', addedAt: 5 });
  const newer = title('A', { status: 'Completed' as LibraryEntry['status'], urls: ['u:new', 'u:both'], updatedAt: 20, addedAt: 8 });
  for (const [mine, theirs] of [[older, newer], [newer, older]]) {
    const file = backupOf((state) => (state.entries = [theirs]));
    const { state, service } = here((own) => (own.entries = [mine]));
    await run(service, file);
    const [row] = state.entries;
    assert.equal(row.status, 'Completed');
    assert.deepEqual([...row.urls].sort(), ['u:both', 'u:new', 'u:old']);
    assert.equal(row.posterUrl, 'poster', 'a fact only the older copy has is kept');
    assert.equal(row.addedAt, 5);
    assert.deepEqual(changes(service, file), []);
  }
});

test('a rating taken back later stays taken back', async () => {
  const file = backupOf((state) => (state.entries = [title('A', { userRating: 9 })]));
  const { state, service } = here((own) => (own.entries = [title('A', { updatedAt: 20 })]));
  await run(service, file);
  assert.equal(state.entries[0].userRating, undefined);
});

test('what was removed here after the backup stays out, is counted, and comes back only when asked', async () => {
  const file = backupOf((state) => (state.entries = [title('A'), title('B')]));
  const { state, service } = here((own) => {
    own.entries = [title('A')];
    own.removals.set('library:B', LATER);
  });
  const read = service.analyze(file);
  assert.ok(read.ok);
  const library = read.analysis.sections.find((row) => row.id === 'library')!;
  assert.equal(library.projection.smart.leftOut, 1);
  assert.deepEqual(library.parts[0].removedSamples, ['B']);
  const summary = await run(service, file);
  assert.deepEqual(state.entries.map((row) => row.key), ['A']);
  assert.equal(summary.sections.find((row) => row.id === 'library')?.leftOut, 1);

  await run(service, file, { bringBack: true });
  assert.deepEqual(state.entries.map((row) => row.key), ['A', 'B']);
});

test('something removed before the backup was made is not held back', async () => {
  const file = backupOf((state) => (state.entries = [title('A')]));
  const { state, service } = here((own) => own.removals.set('library:A', 1));
  await run(service, file);
  assert.deepEqual(state.entries.map((row) => row.key), ['A']);
});

test('one address taken off a title is not put back by a merge', async () => {
  const file = backupOf((state) => (state.entries = [title('A', { urls: ['u:good', 'u:bad'] })]));
  const { state, service } = here((own) => {
    own.entries = [title('A', { urls: ['u:good'], updatedAt: 20 })];
    own.removals.set(`library:${addressMark('A', 'u:bad')}`, LATER);
  });
  await run(service, file);
  assert.deepEqual(state.entries[0].urls, ['u:good']);
});

test('a position: the later one wins, and a title taken off the row stays off it', async () => {
  const file = backupOf((state) => {
    state.progress = [position('A', { positionSeconds: 90, updatedAt: 30 }), position('B', { updatedAt: 5 }), position('C'), position('D', { dismissedAt: 12 })];
  });
  const { state, service } = here((own) => {
    own.progress = [position('A', { updatedAt: 20 }), position('B', { positionSeconds: 70 }), position('C', { dismissedAt: 15 }), position('D')];
  });
  await run(service, file);
  const byKey = Object.fromEntries(state.progress.map((row) => [row.key, row]));
  assert.equal(byKey.A.positionSeconds, 90);
  assert.equal(byKey.B.positionSeconds, 70);
  assert.equal(byKey.C.dismissedAt, 15);
  assert.equal(byKey.D.dismissedAt, 12);
  assert.deepEqual(changes(service, file), []);
});

test('an event watched further on in one copy keeps the further place', async () => {
  const file = backupOf((state) => (state.history = [event('1', { positionSeconds: 500 }), event('2', { positionSeconds: 5 })]));
  const { state, service } = here((own) => (own.history = [event('1', { positionSeconds: 5 }), event('2', { positionSeconds: 500 })]));
  await run(service, file);
  assert.deepEqual(state.history.map((row) => row.positionSeconds), [500, 500]);
  assert.deepEqual(changes(service, file), []);
});

test('a saved page keeps the note, the poster and the sources either copy has', async () => {
  const file = backupOf((state) => {
    state.bookmarks = [page('p', { note: 'with Mum', playback: playback('x'), posterUrl: 'poster' })];
  });
  const { state, service } = here((own) => {
    own.bookmarks = [page('p', { playback: playback('y', 20), updatedAt: 20 })];
  });
  await run(service, file);
  const [row] = state.bookmarks;
  assert.equal(row.note, 'with Mum');
  assert.equal(row.posterUrl, 'poster');
  assert.equal(row.playback?.source?.title, 'y', 'the later save is the one to come back to');
  assert.deepEqual(row.previousPlaybacks?.map((entry) => entry.source?.title), ['x']);
  assert.deepEqual(changes(service, file), []);
});

test('the newest fifty searches stay, and the ones that do not fit are not offered again', async () => {
  const searches = (from: number, count: number, word: string) =>
    Array.from({ length: count }, (_, i) => ({ query: `${word}${from + i}`, at: from + i }));
  const file = backupOf((state) => (state.searches = searches(0, 50, 'old')));
  const { state, service } = here((own) => (own.searches = searches(100, 30, 'new')));
  assert.deepEqual(changes(service, file), ['searchHistory +20 ~0 -0']);
  await run(service, file);
  assert.equal(state.searches.length, 50);
  assert.deepEqual(changes(service, file), []);
});

test('the same search saved on two computers is one saved search', async () => {
  const saved = (id: string, query: string, savedAt: number, providers: string[] = []) => ({
    id, query, savedAt, results: [{ name: id }], providers, indexers: [],
  });
  const file = backupOf((state) => (state.savedSearches = [saved('b1', ' Dune ', 20), saved('b2', 'dune', 5, ['P'])]));
  const { state, service } = here((own) => (own.savedSearches = [saved('a1', 'dune', 10)]));
  await run(service, file);
  assert.deepEqual(state.savedSearches.map(savedSearchKey).length, 2);
  assert.deepEqual(state.savedSearches.map((row) => row.id), ['b1', 'b2']);
  assert.deepEqual(changes(service, file), []);
});

test('opened titles: first time of either, last of either, higher count', async () => {
  const file = backupOf((state) => {
    state.datastore = [setting('cs3_title_visits', [{ key: 'a', firstAt: 1, lastAt: 5, count: 9 }, { key: 'b', firstAt: 2, lastAt: 2, count: 1 }])];
  });
  const { state, service } = here((own) => {
    own.datastore = [setting('cs3_title_visits', [{ key: 'a', firstAt: 3, lastAt: 8, count: 2 }])];
  });
  await run(service, file);
  assert.deepEqual(valueOf(state, 'cs3_title_visits'), [
    { key: 'a', firstAt: 1, lastAt: 8, count: 9 },
    { key: 'b', firstAt: 2, lastAt: 2, count: 1 },
  ]);
  assert.deepEqual(changes(service, file), []);
});

test('lists a person made are joined: favourites, playlists, add-ons, media servers, pinned services', async () => {
  const lists: Array<[string, unknown[], unknown[], unknown[]]> = [
    ['live_favourites', [{ url: '1', name: 'mine' }], [{ url: '1', name: 'theirs' }, { url: '2' }], [{ url: '1', name: 'mine' }, { url: '2' }]],
    ['cs3_playlists', [{ localId: '1' }], [{ localId: '2' }], [{ localId: '1' }, { localId: '2' }]],
    ['cs3_stremio_addons', [{ localId: '1' }], [{ localId: '2' }], [{ localId: '1' }, { localId: '2' }]],
    ['cs3_media_servers', [{ localId: '1', apiKey: 'mine' }], [{ localId: '1', apiKey: 'theirs' }, { localId: '2' }], [{ localId: '1', apiKey: 'mine' }, { localId: '2' }]],
    ['ott_pinned_platforms', ['netflix'], ['prime', 'netflix'], ['netflix', 'prime']],
  ];
  const file = backupOf((state) => (state.datastore = lists.map(([key, , theirs]) => setting(key, theirs))));
  const { state, service } = here((own) => (own.datastore = lists.map(([key, mine]) => setting(key, mine))));
  await run(service, file);
  for (const [key, , , expected] of lists) assert.deepEqual(valueOf(state, key), expected, key);
  assert.deepEqual(changes(service, file), []);
});

test('services shown: a choice made here stands, a service only the backup decided is added', async () => {
  const file = backupOf((state) => (state.datastore = [setting('ott_enabled_platforms', { netflix: true, prime: true })]));
  const { state, service } = here((own) => (own.datastore = [setting('ott_enabled_platforms', { netflix: false })]));
  await run(service, file);
  assert.deepEqual(valueOf(state, 'ott_enabled_platforms'), { netflix: false, prime: true });
});

test('search set-ups are joined by name, and the one in use here stays in use', async () => {
  const file = backupOf((state) => {
    state.datastore = [setting('cs3_source_profiles', { activeId: 'b1', profiles: [{ id: 'b1', name: 'Anime ' }, { id: 'b2', name: 'Films' }] })];
  });
  const { state, service } = here((own) => {
    own.datastore = [setting('cs3_source_profiles', { activeId: 'a1', profiles: [{ id: 'a1', name: 'anime', providers: ['X'] }] })];
  });
  await run(service, file);
  const merged = valueOf(state, 'cs3_source_profiles');
  assert.equal(merged.activeId, 'a1');
  assert.deepEqual(merged.profiles.map((row: { id: string }) => row.id), ['a1', 'b2']);
});

test('a source that is here and switched on is not switched off by a merge; one that is not here is', async () => {
  const file = backupOf((state) => {
    state.disabled.extension = ['Here', 'Elsewhere'];
    state.disabled.provider = ['HereProvider'];
    state.marks.leftOut = ['Here', 'Elsewhere'];
    state.marks.allowed = ['ext:YouTube'];
  });
  const fill = (own: Install['state']) => {
    own.plugins = [{ internalName: 'Here', name: 'Here', repositoryUrl: 'r', url: 'u', version: 1 }];
    own.providers = ['HereProvider'];
  };
  const { state, service } = here(fill);
  await run(service, file);
  assert.deepEqual(state.disabled, { extension: ['Elsewhere'], provider: [], repository: [] });
  assert.deepEqual(state.marks.leftOut, ['Elsewhere']);
  assert.deepEqual(state.marks.allowed, ['ext:YouTube']);

  // The first run puts an install back: there, the backup speaks first.
  const fresh = here(fill);
  await run(fresh.service, file, { mode: 'merge' });
  assert.deepEqual(fresh.state.disabled.extension, ['Here', 'Elsewhere']);
});

test('an indexer keeps its own key, and one never connected here takes the whole connection', async () => {
  const indexer = (id: string, extra: object = {}) => ({ id, name: id, kind: 'torznab', enabled: false, ...extra });
  const file = backupOf((state) => {
    state.indexers = [
      indexer('jackett', { enabled: true, baseUrl: 'http://b', apiKey: 'b-key' }),
      indexer('prowlarr', { enabled: true, baseUrl: 'http://b2', apiKey: 'b2-key' }),
      indexer('built-in', { enabled: true }),
    ];
  });
  for (const mode of ['smart', 'merge'] as const) {
    const { state, service } = here((own) => {
      own.indexers = [indexer('jackett', { enabled: true, baseUrl: 'http://a', apiKey: 'a-key' }), indexer('prowlarr'), indexer('built-in')];
    });
    await run(service, file, { mode });
    const byId = Object.fromEntries(state.indexers.map((row) => [row.id, row]));
    assert.deepEqual([byId.jackett.baseUrl, byId.jackett.apiKey], ['http://a', 'a-key'], mode);
    assert.deepEqual([byId.prowlarr.baseUrl, byId.prowlarr.apiKey, byId.prowlarr.enabled], ['http://b2', 'b2-key', true], mode);
    assert.equal(byId['built-in'].enabled, mode === 'merge', 'which one is on is a choice, not a credential');
    assert.deepEqual(changes(service, file, mode), []);
  }
});

test('sharing: an off is kept from either side, and no backup switches sharing on', async () => {
  const off = backupOf((state) => (state.sharingOff = ['usage']));
  const nothing = backupOf(() => undefined);
  const fresh = here(() => undefined);
  await run(fresh.service, off);
  assert.deepEqual(fresh.state.sharingOff, ['usage']);
  await run(fresh.service, nothing, { mode: 'replace' });
  assert.deepEqual(fresh.state.sharingOff, ['usage'], 'replace does not remove an off');
});

test('ratings of sources come back with their marks, and joining keeps the later thumb', async () => {
  const file = backupOf((state) => {
    state.votes = { salt: 'salt-of-the-backup-one', votes: [{ provider: 'P', key: 'k1', vote: 'up', at: 20 }, { provider: 'Q', key: 'k2', vote: 'down', at: 5 }] };
  });
  const fresh = here(() => undefined);
  await run(fresh.service, file);
  assert.equal(fresh.state.votes.salt, 'salt-of-the-backup-one');
  const own = here((state) => (state.votes.votes = [{ provider: 'P', key: 'k1', vote: 'down', at: 10 }]));
  await run(own.service, file);
  assert.equal(own.state.votes.salt, 'salt-of-this-computer', 'the marks belong to the thumbs that are here');
  assert.deepEqual(own.state.votes.votes.map((row) => row.vote), ['up', 'down']);
});

test('the look of the app is restored through the window, and undo puts the old one back', async () => {
  const file = backupOf((state) => (state.view = { 'cs3.appearance.v1': '{"mode":"dark"}', home_hidden_rows: '["x"]' }));
  const { state, service } = here((own) => (own.view = { 'cs3.appearance.v1': '{"mode":"light"}' }));
  await run(service, file);
  assert.deepEqual(state.viewChanges, { home_hidden_rows: '["x"]' }, 'a differing theme is a question, kept as it is until answered');
  await run(service, file, { resolutions: { view: { default: 'backup' } } });
  assert.equal(state.view['cs3.appearance.v1'], '{"mode":"dark"}');
  await service.undo();
  assert.equal(state.view['cs3.appearance.v1'], '{"mode":"light"}');
});

test('without keys: none is in the file, and replacing from it neither removes nor empties one', async () => {
  const servers = [{ localId: '1', name: 'Home', url: 'http://home', apiKey: 'server-secret', userId: 'u' }];
  const fill = (own: Install['state']) => {
    own.indexers = [{ id: 'jackett', name: 'Jackett', kind: 'torznab', enabled: true, baseUrl: 'http://a', apiKey: 'indexer-secret' }];
    own.datastore = [
      setting('cs3_media_servers', servers),
      setting('cs3_playlists', [{ localId: 'p', name: 'TV', source: 'http://x/get.php?password=playlist-secret' }]),
      setting('home_tmdb_api_key', 'tmdb-secret'),
      setting('native_engine_policy', 'auto'),
    ];
  };
  const { state, service } = here(fill);
  assert.deepEqual(service.secrets().sort(), ['Channel playlists', 'Jackett', 'Media servers', 'TMDB key']);
  assert.match(fs.readFileSync(backupOf(fill), 'utf-8'), /server-secret/, 'with keys they are readable, which the dialog says');

  const file = backupOf(fill, { withoutKeys: true });
  assert.doesNotMatch(fs.readFileSync(file, 'utf-8'), /secret/);
  assert.deepEqual(changes(service, file, 'replace'), []);
  await run(service, file, { mode: 'replace' });
  assert.equal(state.indexers[0].apiKey, 'indexer-secret');
  assert.deepEqual(valueOf(state, 'cs3_media_servers'), servers);
  assert.equal(state.datastore.length, 4);
});

test('nothing passing travels: another computer’s queue, measurements and update check', () => {
  const file = backupOf((state) => {
    state.datastore = ['download_batch_list', 'app_update_releases', 'cs3_provider_attempts', 'cs3_removed_since', 'dep_in_flight_ids'].map(
      (key) => setting(key, 'passing-state')
    );
  });
  assert.doesNotMatch(fs.readFileSync(file, 'utf-8'), /passing-state/);
});

test('paths of another kind of computer are left out and named, the rest is restored', async () => {
  const fill = (state: Install['state']) =>
    (state.datastore = [setting('external_player_custom_paths', { vlc: '/usr/bin/vlc' }), setting('native_engine_policy', 'auto')]);
  const { state, service } = here(() => undefined);
  const elsewhere = backupOf(fill, {}, 'linux 6.8');
  const read = service.analyze(elsewhere);
  assert.ok(read.ok);
  assert.equal(read.analysis.sections.find((row) => row.id === 'settings.externalPlayers')?.status, 'unsupported');
  await run(service, elsewhere);
  assert.deepEqual(state.datastore.map((row) => row.key), ['native_engine_policy']);
  await run(service, backupOf(fill, {}, 'win32 11.0'));
  assert.equal(state.datastore.length, 2, 'another version of the same system is the same system');
});

/** The same stores on two computers, differing in every part. */
function lived(side: 'a' | 'b') {
  const other = side === 'a' ? 20 : 30;
  return (state: Install['state']) => {
    state.entries = [title('A', { urls: [`u:${side}`], updatedAt: other }), title('T', { urls: [`u:${side}`] }), title(side)];
    state.progress = [position('A', { updatedAt: other, positionSeconds: other }), position('T', { positionSeconds: other }), position(side)];
    state.sources = [{ key: 'A', sourceTitle: side, chosenAt: 10 }, { key: side, sourceTitle: side, chosenAt: 1 }];
    state.played = [{ key: 'A', source: { title: side }, playedAt: 10 }, { key: side, source: {}, playedAt: 1 }];
    state.history = [event('A', { positionSeconds: other, title: side }), event(side)];
    state.bookmarks = [page('A', { note: side, playback: playback(side) }), page('B', { playback: playback(side), savedAt: other }), page(side)];
    state.snapshots = [{ url: 'A', title: side, pinned: true, verifiedAt: 10 }, { url: side, title: side, pinned: true, verifiedAt: 1 }];
    state.searches = Array.from({ length: 40 }, (_, i) => ({ query: `${i % 5 ? side : 'both'}${i}`, at: i + (side === 'a' ? 0 : 7) }));
    state.savedSearches = [{ id: side, query: 'both', savedAt: 10, results: [side], providers: [], indexers: [] }];
    state.outcomes = { A: { url: 'A', at: 10, side } as never, [side]: { url: side, at: 1 } };
    state.repositories = ['https://both', `https://${side}`];
    state.disabled = { provider: ['P', side], extension: [side], repository: [side] };
    state.marks = { uninstalled: [side], leftOut: [side], offForLanguage: [side], allowed: [side] };
    state.indexers = [{ id: 'j', name: side, kind: 'x', enabled: side === 'a', ...(side === 'b' ? { apiKey: 'k', baseUrl: 'u' } : {}) }];
    state.preferences = { P: side === 'a' ? 'preferred' : 'blocked', [side]: 'blocked' };
    state.ranking = { mode: side };
    state.votes = { salt: `salt-of-computer-${side}`, votes: [{ provider: 'P', key: 'k', vote: side === 'a' ? 'up' : 'down', at: 10 }, { provider: side, key: side, vote: 'up', at: 1 }] };
    state.sharingOff = side === 'b' ? ['usage'] : [];
    state.view = { 'cs3.experienceMode': side, ...(side === 'b' ? { home_hidden_rows: '[]' } : {}) };
    state.datastore = [
      setting('live_favourites', [{ url: 'both', name: side }, { url: side }]),
      setting('cs3_title_visits', [{ key: 'A', firstAt: other, lastAt: other, count: other }, { key: side, firstAt: 1, lastAt: 1, count: 1 }]),
      setting('cs3_source_profiles', { activeId: side, profiles: [{ id: side, name: 'Same' }, { id: `${side}2`, name: side }] }),
      setting('ott_enabled_platforms', { netflix: side === 'a', [side]: true }),
      setting('native_engine_policy', side),
      setting('a_setting_added_next_year', side),
      setting(`only_${side}`, side),
    ];
  };
}

/**
 * Everything the stores hold, for comparing. The order of a list is left out:
 * a list with an order of its own is sorted by its store.
 */
function held({ viewChanges: _, jobs: _jobs, known: _known, removals: _removals, offered: _offered, unreachable: _down, adultNotified: _told, ...stores }: Install['state']) {
  const plain = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(plain).sort((a, b) => (canonical(a) < canonical(b) ? -1 : 1));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plain(entry)]));
  };
  return JSON.parse(canonical(plain(stores)));
}

for (const mode of ['smart', 'merge', 'replace'] as const) {
  test(`every store at once: the same file restored twice changes nothing the second time (${mode})`, async () => {
    const file = backupOf(lived('b'));
    const { state, service } = here(lived('a'));
    assert.ok(changes(service, file, mode).length >= 14, changes(service, file, mode).join(', '));
    await run(service, file, { mode });
    assert.deepEqual(changes(service, file, mode), []);
    const after = held(state);
    await run(service, file, { mode });
    assert.deepEqual(held(state), after);
  });
}

test('a merge asks about settings only: nothing a person watched or saved is ever a question', () => {
  const read = here(lived('a')).service.analyze(backupOf(lived('b')));
  assert.ok(read.ok);
  const asked = read.analysis.sections.filter((row) => row.conflictTotal > 0);
  assert.deepEqual(asked.filter((row) => row.group === 'content').map((row) => row.id), []);
  assert.deepEqual(asked.map((row) => row.id).sort(), ['providerPreferences', 'settings.other', 'settings.playback', 'view']);
});

test('undo returns every store to what it held', async () => {
  const { state, service } = here(lived('a'));
  const before = held(state);
  await run(service, backupOf(lived('b')), { mode: 'replace' });
  assert.notDeepEqual(held(state), before);
  assert.equal((await service.undo()).ok, true);
  // Two things stay: an added repository is never removed, and an off for sharing is never taken back.
  assert.deepEqual(held(state), { ...before, repositories: ['https://a', 'https://b', 'https://both'], sharingOff: ['usage'] });
});
