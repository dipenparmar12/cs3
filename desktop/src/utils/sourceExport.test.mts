/**
 * The source-list export format.
 *
 *   node --experimental-strip-types src/utils/sourceExport.test.mts
 *
 * Pure, and worth pinning for two reasons that are invisible from the UI.
 *
 * The first is quoting. Release names carry commas (`Dune, Part Two`), quotes,
 * and — via `directHeaders` — semicolons and colons; a CSV that does not escape
 * them does not fail, it silently shifts every later column by one, so a
 * spreadsheet full of plausible-looking rows attributes each link to the wrong
 * provider. Nothing about that is visible until someone acts on it.
 *
 * The second is which URL is exported. By the time a stream is playing its URL
 * is `http://127.0.0.1:<ephemeral>/…` — our own proxy, dead when the app
 * closes. Exporting it would hand a viewer a link that *looks* like it should
 * work in a downloader and cannot. The provider's own address is the only
 * useful answer, and that is the whole point of the "feed it to something else"
 * feature.
 */
import assert from 'node:assert/strict';
import {
  SOURCE_EXPORT_COLUMNS,
  provenanceChain,
  sourceAddress,
  sourceHost,
  sourceReportFile,
  toSourceCsv,
  toSourceDetails,
  toSourceText,
} from './sourceExport.ts';
import type { TorrentResult } from '../types/torrent.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

function source(overrides: Partial<TorrentResult> = {}): TorrentResult {
  return {
    infoHash: 'ext-abc',
    title: 'Dune Part Two 2024 1080p WEB-DL',
    magnet: '',
    directUrl: 'https://gdshine.example.workers.dev/file?id=9&Expires=1',
    sizeBytes: 2.24e9,
    seeders: 1,
    leechers: 0,
    indexerId: 'gdshine',
    indexerName: 'Gdshine',
    providerName: 'Hindmoviez',
    parsed: {
      cleanTitle: 'Dune Part Two',
      isSeasonPack: false,
      isCompleteSeries: false,
      resolution: 1080,
      source: 'WEB-DL',
      videoCodec: 'x264',
      audioCodecs: ['EAC3'],
      hdr: [],
      languages: ['en', 'hi'],
      isMultiAudio: true,
      isDualAudio: true,
      hasHardcodedSubs: false,
      isRepack: false,
      isProper: false,
      isRemastered: false,
      is3D: false,
    },
    score: 0,
    scoreReasons: [],
    ...overrides,
  } as TorrentResult;
}

const rows = (csv: string) => csv.split('\r\n');

/**
 * A minimal RFC 4180 reader, so the assertions read the export the way a
 * spreadsheet will rather than the way it was written. Counting commas would
 * pass on exactly the output this file exists to rule out.
 */
function parseRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
}

// --- the address ------------------------------------------------------------

test('the exported address is the provider link, never the loopback proxy', () => {
  // The bug this guards is a link that looks usable and is not: a `127.0.0.1`
  // URL pasted into a downloader names a port that closed with the app.
  const result = source();
  assert.equal(sourceAddress(result), result.directUrl);
  assert.ok(!toSourceCsv([result]).includes('127.0.0.1'));
});

test('a torrent exports its magnet, and a torrent-file source its .torrent URL', () => {
  assert.match(sourceAddress(source({ directUrl: undefined, magnet: 'magnet:?xt=urn:btih:aa' })), /^magnet:/);
  assert.equal(
    sourceAddress(source({ directUrl: undefined, magnet: '', torrentUrl: 'https://x/y.torrent' })),
    'https://x/y.torrent'
  );
});

test('a source with no address at all exports an empty cell, not "undefined"', () => {
  // A report full of the string "undefined" reads as broken rather than absent.
  const csv = toSourceCsv([source({ directUrl: undefined, magnet: '' })]);
  assert.ok(!csv.includes('undefined'));
});

// --- quoting ----------------------------------------------------------------

test('a comma in a release name does not shift every later column', () => {
  /**
   * The failure mode is silent: without quoting the row still parses, just one
   * column short, so the link lands under Identity and the provider under
   * Host — a spreadsheet of plausible rows, all misattributed.
   */
  const csv = toSourceCsv([source({ title: 'Dune, Part Two' })]);
  const header = rows(csv)[0].split(',');
  const body = rows(csv)[1];
  assert.ok(body.includes('"Dune, Part Two"'));
  // Cheap structural check: the quoted field keeps the column count honest.
  assert.equal(header.length, SOURCE_EXPORT_COLUMNS.length);
});

test('a quote in a release name is doubled, per RFC 4180', () => {
  assert.ok(toSourceCsv([source({ title: 'The "Director\'s" Cut' })]).includes('"The ""Director\'s"" Cut"'));
});

test('headers survive the export intact, commas and all', () => {
  /**
   * A `Referer` is what makes half these links answer at all, so it has to come
   * back out of the export unaltered or the link is not reusable anywhere else.
   * `Accept` routinely contains commas, which is the case that would corrupt
   * the row.
   */
  const csv = toSourceCsv([
    source({
      directHeaders: {
        Referer: 'https://host.example/a',
        Accept: 'text/html,application/xhtml+xml',
      },
    }),
  ]);
  const cells = parseRow(rows(csv)[1]);
  assert.equal(
    cells[SOURCE_EXPORT_COLUMNS.indexOf('Headers')],
    'Referer: https://host.example/a; Accept: text/html,application/xhtml+xml'
  );
});

test('every row has exactly as many cells as there are columns', () => {
  const csv = toSourceCsv([
    source(),
    source({ title: 'A, B, C' }),
    source({ title: 'Quote " and, comma' }),
    source({ directUrl: undefined, magnet: '' }),
  ]);
  for (const line of rows(csv)) {
    assert.equal(parseRow(line).length, SOURCE_EXPORT_COLUMNS.length);
  }
});

test('a link read back out of the CSV is byte-identical to the one on the row', () => {
  // The end-to-end property the whole export exists for: paste this into a
  // downloader and it is the same link the provider handed us.
  const result = source({ directUrl: 'https://h.example/f?a=1&b=2,3&t=x"y' });
  const cells = parseRow(rows(toSourceCsv([result]))[1]);
  assert.equal(cells[SOURCE_EXPORT_COLUMNS.indexOf('URL')], result.directUrl);
});

// --- provenance -------------------------------------------------------------

test('the chain names the provider, not the extractor the provider picked', () => {
  /**
   * `indexerName` for an extension link is a file host — "Gdshine", "Voe",
   * "Server 3". Reporting it as the origin ranks hosts instead of extensions
   * and tells nobody which of their sources to turn off.
   */
  const chain = provenanceChain(source(), {
    provider: 'Hindmoviez',
    extensionName: 'PhisherProviders',
    repositoryName: 'phisher98',
  });
  assert.equal(chain, 'phisher98 ▸ PhisherProviders ▸ Hindmoviez');
  assert.ok(!chain.includes('Gdshine'));
});

test('an unresolved chain falls back to the provider name rather than going blank', () => {
  assert.equal(provenanceChain(source(), undefined), 'Hindmoviez');
});

test('the extractor keeps its own column beside the provider', () => {
  const csv = toSourceCsv([source()], () => ({ provider: 'Hindmoviez', extensionName: 'Ext' }));
  const cells = rows(csv)[1].split(',');
  assert.equal(cells[SOURCE_EXPORT_COLUMNS.indexOf('Provider')], 'Hindmoviez');
  assert.equal(cells[SOURCE_EXPORT_COLUMNS.indexOf('Host/extractor')], 'Gdshine');
});

// --- host -------------------------------------------------------------------

test('the host is the one part of a URL worth showing inline', () => {
  assert.equal(sourceHost(source()), 'gdshine.example.workers.dev');
  assert.equal(sourceHost(source({ directUrl: undefined })), null);
  // Providers hand back malformed URLs often enough that this must not throw.
  assert.equal(sourceHost(source({ directUrl: 'not a url' })), null);
});

// --- text form --------------------------------------------------------------

test('the text form carries the link and drops empty facts', () => {
  const text = toSourceText([source({ parsed: { ...source().parsed, hdr: [] } })]);
  assert.ok(text.includes('Dune Part Two 2024 1080p WEB-DL'));
  assert.ok(text.includes('URL: https://gdshine.example.workers.dev/file?id=9&Expires=1'));
  assert.ok(!/HDR:/.test(text));
});

test('the details of one source carry the provenance a bare link cannot', () => {
  const text = toSourceDetails(source(), {
    provider: 'Gdshine',
    extensionName: 'PhisherProvider',
    repositoryName: 'phisher98',
  });
  assert.ok(text.startsWith('Dune Part Two 2024 1080p WEB-DL\n'));
  assert.ok(text.includes('Provider: Gdshine'));
  assert.ok(text.includes('Repository: phisher98'));
  assert.ok(text.includes('URL: https://gdshine.example.workers.dev/file?id=9&Expires=1'));
  // No list ordinal and no caption: this is one row, not a list of one.
  assert.ok(!text.includes('1. '));
  assert.ok(!/^Sources/m.test(text));
});

// --- saved reports -----------------------------------------------------------

test('an empty list has a header in each format, without a fabricated source', () => {
  const csv = sourceReportFile([], 'csv');
  const md = sourceReportFile([], 'md');
  assert.match(csv.filename, /^cloudstream-sources-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(md.filename, /\.md$/);
  assert.equal(rows(csv.text).length, 1);
  assert.equal(md.text.split('\n').filter((line) => line.startsWith('|')).length, 2);
});

test('CSV and Markdown agree on columns, provider ancestry, release metadata and actual link state', () => {
  const sources = [
    source({ infoHash: 'one', isDash: true }),
    source({ infoHash: 'two', directUrl: undefined, seeders: 0 }),
    source({ infoHash: 'three', directUrl: undefined, seeders: 0, seedersUnknown: true }),
  ];
  const options = {
    heading: 'Dune (3)',
    provenanceFor: () => ({ provider: 'Provider A', extensionName: 'Extension B', repositoryName: 'Repo C' }),
    sourceStates: { one: { state: 'played' }, two: { state: 'failed', verdict: 'invalid' } },
  } as const;
  const csv = sourceReportFile(sources, 'csv', options);
  const md = sourceReportFile(sources, 'md', options);
  const [head, ...body] = rows(csv.text.trimStart()).map(parseRow);
  assert.match(md.text, /^# Dune \(3\)\n\n/);
  assert.deepEqual(md.text.split('\n')[2].slice(2, -2).split(' | '), head);
  assert.equal(body.length, 3);
  for (const row of body) assert.equal(row.length, head.length);
  const field = (name: string) => body.map((row) => row[head.indexOf(name)]);
  assert.deepEqual(field('Link state'), ['Played', 'Link does not work', 'Unverified']);
  assert.deepEqual(field('Seeders'), ['', '0', '']);
  assert.deepEqual(field('Type'), ['dash', 'torrent', 'torrent']);
  assert.equal(field('Languages')[0], 'en/hi');
  assert.equal(field('Size')[0], '2.24 GB');
  assert.equal(field('Resolution')[0], '1080p');
  assert.ok(md.text.includes('Provider A | Extension B | Repo C | Gdshine'));
});

test('reports omit credentials and transport data, including links hidden in display names', () => {
  const rows = [
    source({
      infoHash: 'private-id', directUrl: 'https://private.example/a?Signature=private-value',
      directHeaders: { Cookie: 'private-cookie', Authorization: 'private-auth' },
      title: 'ABC https://cdn.test/private-key',
    }),
    source({ directUrl: undefined, magnet: 'magnet:?xt=private-magnet', title: 'magnet:?tr=private-tracker' }),
  ];
  for (const format of ['md', 'csv'] as const) {
    const report = sourceReportFile(rows, format, {
      heading: 'https://account.test/private-path',
      provenanceFor: () => ({ provider: 'Cookie: private-name' }),
      sourceStates: { 'private-id': { state: 'failed', reason: 'private-reason' } },
    });
    assert.doesNotMatch(report.text, /private-|https?:|magnet:|Cookie:|Authorization:|Signature=/i);
  }
});

test('a malicious title cannot add a row, a Markdown link or a spreadsheet formula', () => {
  const row = source({ title: '  =SUM(2,3)\r\n| ![image](https://cdn.test/image) <b>X</b> `file`' });
  const csv = sourceReportFile([row], 'csv');
  const md = sourceReportFile([row], 'md');
  assert.equal(rows(csv.text).length, 2);
  assert.match(parseRow(rows(csv.text)[1])[1], /^'=SUM\(2,3\)/);
  assert.equal(md.text.split('\n').filter((line) => line.startsWith('|')).length, 3);
  assert.doesNotMatch(md.text, /!\[|<b>|https?:/);
  assert.ok(md.text.includes('\\|'));
  assert.ok(md.text.includes('&lt;b&gt;'));
});

test('clipboard CSV masks credentials and neutralises formulas in provider names', () => {
  const data = toSourceCsv([source({
    directHeaders: { Cookie: 'private-cookie', Authorization: 'private-auth' },
    directUrl: 'https://example.test/file?token=private-token',
    providerName: '@cmd',
  })]);
  assert.doesNotMatch(data, /private-/);
  assert.equal(parseRow(rows(data)[1])[SOURCE_EXPORT_COLUMNS.indexOf('Provider')], "'@cmd");
});

test('comprehensive Markdown report includes current media, playing source, providers and retrievable stream info with secrets redacted', () => {
  const s1 = source({
    infoHash: 'hash-playing',
    title: 'Dune Part Two 2024 1080p WEB-DL',
    directUrl: 'https://cdn.example/video.m3u8?token=secret-tok',
    directHeaders: { Referer: 'https://ref.example/', Cookie: 'secret-cookie' },
    providerName: 'Hindmoviez',
  });
  const s2 = source({
    infoHash: 'hash-alt',
    title: 'Dune Part Two 2024 2160p Remux',
    directUrl: undefined,
    magnet: 'magnet:?xt=urn:btih:0123456789abcdef',
    providerName: 'Torrentio',
    indexerName: 'Torrentio',
    seeders: 120,
  });

  const md = sourceReportFile([s1, s2], 'md', {
    provenanceFor: (s) =>
      s.infoHash === 'hash-playing'
        ? { provider: 'Hindmoviez', extensionName: 'Phisher', repositoryName: 'phisher98' }
        : { provider: 'Torrentio' },
    sourceStates: { 'hash-playing': { state: 'played' } },
    mediaContext: {
      title: 'Dune: Part Two',
      year: 2024,
      mediaType: 'Movie',
      imdbId: 'tt15239678',
      mediaUrl: 'cs3ext://Hindmoviez/dune-part-two',
      provider: 'Hindmoviez',
      extensionName: 'Phisher',
      repositoryName: 'phisher98',
      activeInfoHash: 'hash-playing',
      positionSeconds: 185,
      durationSeconds: 9960,
      engine: 'native (mpv)',
      strategy: 'NATIVE_MPV',
      container: 'hls',
      videoCodec: 'hevc 10-bit',
      videoResolution: '1920x1080',
      videoHdr: true,
      audioTracks: ['eac3/6ch:en', 'aac/2ch:hi'],
      subtitleCount: 3,
      searchSummary: '12 of 40 providers checked',
    },
  });

  assert.match(md.filename, /^cloudstream-dune-part-two-\d{4}-\d{2}-\d{2}\.md$/);
  assert.ok(md.text.includes('## Current Media'));
  assert.ok(md.text.includes('tt15239678'));
  assert.ok(md.text.includes('cs3ext://Hindmoviez/dune-part-two'));
  assert.ok(md.text.includes('native (mpv)'));
  assert.ok(md.text.includes('NATIVE_MPV'));
  assert.ok(md.text.includes('3:05 / 2:46:00'));
  assert.ok(md.text.includes('## Currently Playing Source'));
  assert.ok(md.text.includes('phisher98 ▸ Phisher ▸ Hindmoviez'));
  assert.ok(md.text.includes('## Providers (2)'));
  assert.ok(md.text.includes('## All Available Sources (2)'));
  assert.ok(md.text.includes('hash-playing'));
  assert.ok(md.text.includes('magnet:?xt=urn:btih:0123456789abcdef'));
  assert.ok(md.text.includes('Referer: https://ref.example/'));
  // Credentials must remain scrubbed even in the comprehensive Markdown report.
  assert.doesNotMatch(md.text, /secret-tok|secret-cookie/);
});

// --- runner -----------------------------------------------------------------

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
