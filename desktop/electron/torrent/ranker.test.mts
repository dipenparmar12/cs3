import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyPreferences, dedupeByInfoHash, rankResults } from './ranker.ts';
import { linkWeight } from '../../src/utils/sourceQuality.ts';
import { parseReleaseName } from './releaseParser.ts';
import { DEFAULT_SOURCE_PREFERENCES, type TorrentResult } from '../../src/types/torrent.ts';

function torrent(title: string, seeders: number | undefined, hash = title): TorrentResult {
  return {
    infoHash: hash.padEnd(40, '0').slice(0, 40),
    title,
    magnet: `magnet:?xt=urn:btih:${hash}`,
    sizeBytes: 0,
    seeders: seeders ?? 0,
    ...(seeders === undefined ? { seedersUnknown: true } : {}),
    leechers: 0,
    indexerId: 'x',
    indexerName: 'X',
    parsed: parseReleaseName(title),
    score: 0,
    scoreReasons: [],
  };
}

/** A provider's link, scored as `ContentService.sourcesFrom` scores it. */
function link(title: string, sizeBytes = 0): TorrentResult {
  const row = torrent(title, 1);
  return { ...row, magnet: '', directUrl: `https://cdn.example/${encodeURIComponent(title)}`, sizeBytes, score: linkWeight(row.parsed.resolution) };
}
const order = (titles: Array<string | TorrentResult>, prefs = {}, episode?: number) =>
  applyPreferences(titles.map((t) => (typeof t === 'string' ? link(t) : t)), { ...DEFAULT_SOURCE_PREFERENCES, ...prefs }, episode)
    .sort((a, b) => b.score - a.score).map((s) => s.title);

const ctx = { expectedTitle: 'Dune', expectedYear: 2021, preferences: DEFAULT_SOURCE_PREFERENCES };

test('a known zero-seeder torrent is rejected; an unreported count is kept', () => {
  const { accepted, rejected } = rankResults(
    [torrent('Dune.2021.1080p.WEB-DL', 0, 'a'), torrent('Dune.2021.720p.WEB-DL', undefined, 'b')],
    ctx
  );
  assert.deepEqual(accepted.map((r) => r.infoHash[0]), ['b']);
  assert.match(rejected[0].reason, /Below minimum seeders/);
});

test('an unreported count ranks below a measured healthy swarm', () => {
  const { accepted } = rankResults(
    [torrent('Dune.2021.1080p.WEB-DL', undefined, 'a'), torrent('Dune.2021.1080p.WEB-DL.x', 40, 'b')],
    ctx
  );
  assert.equal(accepted[0].infoHash[0], 'b');
});

test('a scarce-seeder torrent is penalised below a healthy swarm and direct streams', () => {
  const { accepted } = rankResults(
    [torrent('Dune.2021.1080p.WEB-DL', 1, 'a'), torrent('Dune.2021.1080p.WEB-DL.x', 20, 'b')],
    ctx
  );
  assert.equal(accepted[0].infoHash[0], 'b');
  assert.ok(accepted[1].score < accepted[0].score - 150, 'scarce swarm ranks clearly below a healthy one');
  assert.ok(accepted[1].scoreReasons.some((r) => /scarce swarm/i.test(r)));
});

test('an exact title outranks a close one with the same swarm', () => {
  const { accepted } = rankResults(
    [torrent('Dune.The.Sisterhood.2021.1080p.WEB-DL', 30, 'a'), torrent('Dune.2021.1080p.WEB-DL', 30, 'b')],
    ctx
  );
  assert.equal(accepted[0].infoHash[0], 'b');
  assert.ok(accepted[0].scoreReasons.includes('Exact title (+80)'));
});

test('a duplicate from an indexer that knows the count makes the merged row known', () => {
  const [merged] = dedupeByInfoHash([torrent('Dune.2021.1080p', undefined, 'a'), torrent('Dune.2021.1080p', 12, 'a')]);
  assert.equal(merged.seeders, 12);
  assert.equal(merged.seedersUnknown, undefined);
  const [unknownLast] = dedupeByInfoHash([torrent('Dune.2021.1080p', 12, 'c'), torrent('Dune.2021.1080p', undefined, 'c')]);
  assert.equal(unknownLast.seeders, 12, 'an unknown count never lowers a known one');
});

test('provider links: the preferred quality comes first, then the ones above it, then below', () => {
  const all = ['Dune 480p', 'Dune 2160p', 'Dune 720p', 'Dune 1080p', 'Dune 1440p'];
  assert.deepEqual(order(all), ['Dune 1080p', 'Dune 1440p', 'Dune 2160p', 'Dune 720p', 'Dune 480p']);
  assert.deepEqual(order(all, { preferredResolution: 720 }), ['Dune 720p', 'Dune 1080p', 'Dune 1440p', 'Dune 2160p', 'Dune 480p']);
  assert.deepEqual(order(all, { preferredResolution: 2160 }), ['Dune 2160p', 'Dune 1440p', 'Dune 1080p', 'Dune 720p', 'Dune 480p']);
});

test('provider links: language and codec preferences outweigh a step of quality', () => {
  assert.deepEqual(order(['Dune 1080p Italian', 'Dune 720p English']), ['Dune 720p English', 'Dune 1080p Italian']);
  assert.deepEqual(order(['Dune 1080p Italian', 'Dune 720p'], { preferredLanguages: [] })[0], 'Dune 1080p Italian');
  assert.deepEqual(order(['Dune 1080p x265', 'Dune 720p x264'], { preferH264: true })[0], 'Dune 720p x264');
  assert.deepEqual(order(['Dune 1080p x265', 'Dune 720p x264'])[0], 'Dune 1080p x265');
});

test('provider links: a file too large to stream well, or too small to be real, goes after a normal one', () => {
  const rows = [link('Dune 1080p BluRay A', 32e9), link('Dune 1080p BluRay B', 6e9), link('Dune 1080p BluRay C', 0.3e9)];
  assert.deepEqual(order(rows), ['Dune 1080p BluRay B', 'Dune 1080p BluRay A', 'Dune 1080p BluRay C']);
  // Nobody knows how long the episode is, so its size proves nothing.
  assert.deepEqual(order(rows, {}, 3), rows.map((r) => r.title));
});

test('provider links: applied twice is applied once, and a changed preference replaces the old one', () => {
  const once = applyPreferences([link('Dune 2160p WEB-DL')], DEFAULT_SOURCE_PREFERENCES);
  const [twice] = applyPreferences(once, DEFAULT_SOURCE_PREFERENCES);
  assert.equal(twice.score, once[0].score);
  assert.equal(twice.scoreReasons.length, once[0].scoreReasons.length);
  const [fourK] = applyPreferences(once, { ...DEFAULT_SOURCE_PREFERENCES, preferredResolution: 2160 });
  assert.equal(fourK.score, applyPreferences([link('Dune 2160p WEB-DL')], { ...DEFAULT_SOURCE_PREFERENCES, preferredResolution: 2160 })[0].score);
  const magnet = torrent('Dune 2160p', 5);
  assert.equal(applyPreferences([magnet], DEFAULT_SOURCE_PREFERENCES)[0], magnet, 'a torrent is ranked already');
});
