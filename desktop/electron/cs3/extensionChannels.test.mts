import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { SearchResponse } from '../../src/types/api.ts';
import { ExtensionChannels, type LiveExtensionHost } from './extensionChannels.ts';

const row = (name: string, type = 'Live') => ({ name, url: `cs3ext://${name}`, apiName: 'x', type }) as SearchResponse;
const settle = async () => { for (let i = 0; i < 20; i++) await turn(); };
const ask = { kind: 'tv' as const, country: '', limit: 50 };

function host(sites: Record<string, { types: string[]; lang?: string; rows: Record<string, SearchResponse[] | Error> }>) {
  const read: string[] = [];
  const fake: LiveExtensionHost = {
    providers: () => Object.entries(sites).map(([name, { types, lang }]) => ({ name, lang, supportedTypes: types })),
    sections: async (name) => ({ sections: Object.keys(sites[name]!.rows).map((section) => ({ name: section, data: '', horizontalImages: false })) }),
    page: async (name, section) => {
      read.push(`${name}/${section.name}`);
      const items = sites[name]!.rows[section.name]!;
      if (items instanceof Error) throw items;
      return { items };
    },
  };
  return { fake, read };
}

test('the first answer never waits; asking again brings the channels', async () => {
  const { fake, read } = host({ Tele: { types: ['Live'], lang: 'it', rows: { News: [row('Rai News')], Sport: [row('Rai Sport')] } } });
  const [source] = new ExtensionChannels(fake).sources();
  const first = source!.live(ask, new Set());
  assert.deepEqual([first.channels.length, first.pending], [0, true]);
  await settle();
  const second = source!.live(ask, new Set());
  assert.deepEqual([second.channels.map((c) => c.name), second.pending], [['Rai News', 'Rai Sport'], false]);
  assert.equal(second.channels[0]!.language, 'Italian');
  assert.equal(read.length, 2, 'and is not read again');
});

test('a site with films too gives its live rows, and only the channels in them', async () => {
  const { fake, read } = host({ Mixed: { types: ['Movie', 'Live'], rows: { 'Latest films': [row('Film', 'Movie')], Canales: [row('One'), row('Film', 'Movie')] } } });
  const [source] = new ExtensionChannels(fake).sources();
  source!.live(ask, new Set());
  await settle();
  assert.deepEqual(source!.live(ask, new Set()).channels.map((c) => c.name), ['One']);
  assert.deepEqual(read, ['Mixed/Canales']);
});

test('films only and adult extensions are no source, and a broken one empties only itself', async () => {
  const { fake } = host({
    Films: { types: ['Movie'], rows: {} },
    Cams: { types: ['Live', 'NSFW'], rows: {} },
    Broken: { types: ['Live'], rows: { A: [row('Kept')], B: new Error('down') } },
    Fine: { types: ['Live'], rows: { A: [row('Two')] } },
  });
  const channels = new ExtensionChannels(fake);
  assert.deepEqual(channels.sources().map((s) => s.name), ['Broken', 'Fine']);
  for (const source of channels.sources()) source.live(ask, new Set());
  await settle();
  const pages = channels.sources().map((s) => s.live(ask, new Set()));
  assert.deepEqual(pages.map((p) => [p.channels.map((c) => c.name), p.pending]), [[['Kept'], false], [['Two'], false]]);
});

test('a row called live is live whatever its items say, and an empty source leaves the choice', async () => {
  const { fake } = host({
    ZDF: { types: ['Movie', 'Live'], rows: { Livestreams: [row('ZDFneo', 'Movie')], 'TV shows': [row('Show', 'TvSeries')] } },
    Down: { types: ['Live'], rows: { A: new Error('not in this country') } },
  });
  const channels = new ExtensionChannels(fake);
  assert.equal(channels.sources().length, 2);
  for (const source of channels.sources()) source.live(ask, new Set());
  await settle();
  const [zdf, ...rest] = channels.sources();
  assert.deepEqual([zdf!.live(ask, new Set()).channels.map((c) => c.name), rest.length], [['ZDFneo'], 0]);
});

test('a site that names no live row is asked for its first one', async () => {
  const { fake, read } = host({ Pluto: { types: ['Movie', 'Live'], rows: { '': [row('Film', 'Movie'), row('Channel')], Drama: [] } } });
  const [source] = new ExtensionChannels(fake).sources();
  source!.live(ask, new Set());
  await settle();
  assert.deepEqual([source!.live(ask, new Set()).channels.map((c) => c.name), read], [['Channel'], ['Pluto/']]);
});

test('beside other sources only what they lack is shown; chosen, all of it is', async () => {
  const { fake } = host({ Tele: { types: ['Live'], rows: { A: [row('Rai 1 (1080p)'), row('Rai 9')] } } });
  const [source] = new ExtensionChannels(fake).sources();
  source!.live(ask, new Set());
  await settle();
  const names = (query: object, listed: string[] = ['rai1']) => source!.live({ ...ask, ...query }, new Set(listed)).channels.map((c) => c.name);
  assert.deepEqual(names({}), ['Rai 9']);
  assert.deepEqual(names({ source: 'ext:Tele', country: 'IT' }), ['Rai 1 (1080p)', 'Rai 9']);
  assert.deepEqual(names({ country: 'IT' }), [], 'one country is chosen, and it names none');
  assert.deepEqual(names({ country: undefined }), [], 'the viewer\'s own country is one country');
  assert.deepEqual(names({ country: 'IT', text: 'rai' }), ['Rai 9']);
});
