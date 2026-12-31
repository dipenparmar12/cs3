import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { SearchResponse } from '../../src/types/api.ts';
import { ExtensionChannels, type LiveExtensionHost } from './extensionChannels.ts';
import { readHeading } from './liveHeadings.ts';

const row = (name: string, type = 'Live') => ({ name, url: `cs3ext://${name}`, apiName: 'x', type }) as SearchResponse;
const settle = async () => { for (let i = 0; i < 40; i++) await turn(); };

type Rows = SearchResponse[] | Error | Record<string, SearchResponse[]>;
interface Site { types: string[]; lang?: string; rows: Record<string, Rows>; pages?: number }

function host(sites: Record<string, Site>) {
  const read: string[] = [];
  const fake: LiveExtensionHost = {
    providers: () => Object.entries(sites).map(([name, { types, lang }]) => ({ name, lang, supportedTypes: types })),
    sections: async (name) => ({ sections: Object.keys(sites[name]!.rows).map((section) => ({ name: section, data: '' })) }),
    page: async (name, section, page) => {
      read.push(`${name}/${section.name}${page > 1 ? `/${page}` : ''}`);
      const site = sites[name]!;
      const rows = site.rows[section.name]!;
      if (rows instanceof Error) throw rows;
      const lists = Array.isArray(rows) ? [{ name: section.name, items: rows }] : Object.entries(rows).map(([heading, items]) => ({ name: heading, items }));
      const paged = lists.map((list) => ({ ...list, items: page === 1 ? list.items : list.items.map((item) => ({ ...item, url: `${item.url}#${page}` })) }));
      return { items: paged.flatMap((list) => list.items), lists: paged, hasNext: page < (site.pages ?? 1) };
    },
  };
  return { fake, read };
}
const namesOf = (channels: ExtensionChannels) => channels.lists().map((list) => list.rows.map((r) => r.name));

test('the first answer never waits; asking again brings the channels, read once', async () => {
  const { fake, read } = host({ Tele: { types: ['Live'], lang: 'it', rows: { News: [row('Rai News')], Sport: [row('Rai Sport')] } } });
  const channels = new ExtensionChannels(fake);
  const [first] = channels.lists();
  assert.deepEqual([first!.rows.length, first!.pending, first!.id, first!.language], [0, true, 'ext:Tele', 'Italian']);
  await settle();
  const [second] = channels.lists();
  assert.deepEqual([second!.rows.map((c) => c.name), second!.pending], [['Rai News', 'Rai Sport'], false]);
  assert.equal(channels.lists()[0]!.rows, second!.rows, 'the same list is the same array');
  assert.equal(read.length, 2);
});

test('a platform answers one unnamed row with its headings, and each says what it can', async () => {
  const { fake } = host({ JioTV: { types: ['Live'], rows: { '': { 'Hindi News': [row('Aaj Tak')], Pakistan: [row('Geo News')], Premium: [row('Colors')] } } } });
  const channels = new ExtensionChannels(fake);
  channels.lists();
  await settle();
  assert.deepEqual(
    channels.lists()[0]!.rows.map((c) => [c.name, c.group, c.country, c.language, c.categories]),
    [['Aaj Tak', 'Hindi News', '', 'Hindi', ['news']], ['Geo News', 'Pakistan', 'PK', '', []], ['Colors', 'Premium', '', '', []]]
  );
});

test('a site with films too gives its live rows, and only the channels in them', async () => {
  const { fake, read } = host({ Mixed: { types: ['Movie', 'Live'], rows: { 'Latest films': [row('Film', 'Movie')], Canales: [row('One'), row('Film', 'Movie')] } } });
  const channels = new ExtensionChannels(fake);
  channels.lists();
  await settle();
  assert.deepEqual(namesOf(channels), [['One']]);
  assert.deepEqual(read, ['Mixed/Canales']);
});

test('films only and adult extensions are no source, and a broken one empties only itself', async () => {
  const { fake } = host({
    Films: { types: ['Movie'], rows: {} },
    Cams: { types: ['Live', 'NSFW'], rows: {} },
    Broken: { types: ['Live'], rows: { A: [row('Kept')], B: new Error('down') } },
    Fine: { types: ['Live'], rows: { A: [row('Two'), row('')] } },
  });
  const channels = new ExtensionChannels(fake);
  assert.deepEqual(channels.lists().map((list) => list.name), ['Broken', 'Fine']);
  await settle();
  assert.deepEqual(namesOf(channels), [['Kept'], ['Two']]);
  assert.ok(channels.lists().every((list) => !list.pending));
});

test('a row called live is live whatever its items say; a site that names none is asked for its first', async () => {
  const { fake, read } = host({
    ZDF: { types: ['Movie', 'Live'], rows: { Livestreams: [row('ZDFneo', 'Movie')], 'TV shows': [row('Show', 'TvSeries')] } },
    Pluto: { types: ['Movie', 'Live'], rows: { '': [row('Film', 'Movie'), row('Channel')], Drama: [] } },
  });
  const channels = new ExtensionChannels(fake);
  channels.lists();
  await settle();
  assert.deepEqual(namesOf(channels), [['ZDFneo'], ['Channel']]);
  assert.ok(read.includes('Pluto/') && !read.includes('Pluto/Drama'));
});

test('further pages are read, three at most, and not again when a site repeats itself', async () => {
  const { fake, read } = host({ Long: { types: ['Live'], pages: 9, rows: { A: [row('One')] } } });
  const channels = new ExtensionChannels(fake);
  channels.lists();
  await settle();
  assert.deepEqual([channels.lists()[0]!.rows.length, read], [3, ['Long/A', 'Long/A/2', 'Long/A/3']]);

  const same = host({ Same: { types: ['Live'], rows: { A: [row('One')] } } });
  const page = same.fake.page;
  same.fake.page = async (name, section) => ({ ...(await page(name, section, 1)), hasNext: true });
  const repeating = new ExtensionChannels(same.fake);
  repeating.lists();
  await settle();
  assert.deepEqual([repeating.lists()[0]!.rows.length, same.read.length], [1, 2]);
});

test('a new reading replaces the last one, which stays in view until it is complete', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    let reading = 0;
    const { fake } = host({ Tele: { types: ['Live'], rows: { A: [row('One')] } } });
    fake.page = async () => ({ items: [{ ...row('One'), url: `cs3ext://one?token=${++reading}` }], hasNext: false });
    const channels = new ExtensionChannels(fake);
    channels.lists();
    await settle();
    mock.timers.tick(11 * 60_000);
    const [again] = channels.lists();
    assert.deepEqual([again!.pending, again!.rows.map((r) => r.url)], [true, ['cs3ext://one?token=1']]);
    await settle();
    assert.deepEqual(channels.lists()[0]!.rows.map((r) => r.url), ['cs3ext://one?token=2']);
  } finally {
    mock.timers.reset();
  }
});

test('a heading is read for a country, a language and a category', () => {
  const read = (heading: string) => {
    const { country, language, categories } = readHeading(heading);
    return [country, language, categories.join()];
  };
  assert.deepEqual(read('INDIA | Hindi News'), ['IN', 'Hindi', 'news']);
  assert.deepEqual(read('🇵🇰 Entertainment'), ['PK', '', 'entertainment']);
  assert.deepEqual(read('South Korea'), ['KR', '', '']);
  assert.deepEqual(read('Cricket & Football'), ['', '', 'sports']);
  assert.deepEqual(read('Romania'), ['RO', '', ''], 'not Oman');
  assert.deepEqual(read('Indian Channels'), ['', '', ''], 'a guess is not made');
  assert.deepEqual(read(''), ['', '', '']);
  assert.equal(readHeading('Bangla Movies').language, readHeading('Bengali').language);
  assert.deepEqual(read('Bangla Movies').slice(2), ['movies']);
});
