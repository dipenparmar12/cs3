import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelKey, LiveLists, type LiveList } from './liveChannels.ts';
import type { LiveChannel, LiveQuery, LiveRegion } from '../../src/types/live.ts';

const channel = (name: string, country: string, language: string, ...categories: string[]): LiveChannel => ({
  name, country, language, categories, url: `cs3native://list/${name}/${country}`, apiName: 'List', type: 'Live',
});
const open: LiveList = {
  id: 'open', name: 'Open', origin: 'open',
  rows: [
    channel('Télé Sport', 'FR', 'French', 'sports'),
    channel('Arte', 'FR', 'German', 'culture'),
    channel('Arte France', 'FR', 'French', 'culture', 'news'),
    channel('BBC News', 'GB', 'English', 'news'),
    channel('Star Plus', 'IN', 'Hindi', 'entertainment'),
    channel('One', 'GB', 'English'),
    channel('One', 'IN', 'Hindi'),
  ],
};
const platform = (name: string, rows: LiveChannel[], language = ''): LiveList => ({ id: `ext:${name}`, name, origin: 'extension', rows, language });
const INDIA: LiveRegion = { countries: ['IN'], languages: ['Hindi', 'Tamil'] };
const ask = (lists: LiveList[], query: Partial<LiveQuery> = {}, region?: LiveRegion) =>
  new LiveLists().page(lists, { kind: 'tv', limit: 50, ...query }, region);
const names = (page: { channels: LiveChannel[] }) => page.channels.map((c) => c.name);
const options = (list: Array<{ value: string; count: number }>) => list.map((o) => [o.value, o.count]);

test('no list and no choice are both fine', () => {
  const page = ask([]);
  assert.deepEqual([page.total, page.channels, page.options.sources], [0, [], []]);
  assert.equal(ask([open]).total, 7);
});

test('within a filter any choice matches, between filters all must', () => {
  assert.deepEqual(names(ask([open], { countries: ['FR', 'GB'], categories: ['news', 'sports'] })), ['Arte France', 'BBC News', 'Télé Sport']);
  assert.deepEqual(names(ask([open], { countries: ['FR'], languages: ['French', 'Hindi'], categories: ['news'] })), ['Arte France']);
});

const world: LiveList = {
  id: 'world', name: 'World', origin: 'open',
  rows: [
    channel('Aastha', 'IN', 'Hindi'),
    channel('A News', '', ''),
    channel('Al Jazeera', 'QA', 'English'),
    channel('Bharat', 'US', 'Hindi'),
    channel('Bhutan TV', 'BT', 'Dzongkha'),
    channel('Republic', 'IN', 'English'),
    channel('Zee', 'IN', 'Hindi'),
  ],
};
const mine: LiveList = { id: 'mine', name: 'Mine', origin: 'yours', rows: [channel('My Camera', '', '')], everywhere: true };

test('the region first: its languages, its others, its languages elsewhere, the world, and what says nothing', () => {
  const page = ask([mine, world], {}, INDIA);
  assert.deepEqual(names(page), ['Aastha', 'My Camera', 'Zee', 'Republic', 'Bharat', 'Al Jazeera', 'Bhutan TV', 'A News']);
  assert.equal(page.near, 4);
  assert.equal(page.total, 8, 'nothing is left out');
});

test('by name or by country, a chosen country and a search have their own order', () => {
  assert.deepEqual(names(ask([world], { order: 'name' }, INDIA)), ['A News', 'Aastha', 'Al Jazeera', 'Bharat', 'Bhutan TV', 'Republic', 'Zee']);
  assert.deepEqual(names(ask([world], { order: 'country' }, INDIA)), ['Bhutan TV', 'Aastha', 'Republic', 'Zee', 'Al Jazeera', 'Bharat', 'A News']);
  const chosen = ask([world], { countries: ['IN', 'QA'] }, INDIA);
  assert.deepEqual([names(chosen), chosen.near], [['Aastha', 'Al Jazeera', 'Republic', 'Zee', 'A News'], undefined]);
});

test('each filter is counted with the others and without itself', () => {
  const { options: offered } = ask([open], { countries: ['FR'], languages: ['French'] });
  assert.deepEqual(options(offered.languages), [['French', 2], ['German', 1]]);
  assert.deepEqual(options(offered.countries), [['FR', 2]], 'French is spoken in one of them');
  assert.deepEqual(offered.categories.map((o) => o.value).sort(), ['culture', 'news', 'sports']);
});

test('a name: best match first, then the viewer’s countries, without accents or spaces', () => {
  assert.deepEqual(names(ask([open], { text: 'tele' })), ['Télé Sport']);
  assert.deepEqual(names(ask([open], { text: 'news' })), ['BBC News']);
  assert.deepEqual(names(ask([open], { text: 'arte' })), ['Arte', 'Arte France']);
  assert.deepEqual(names(ask([open], { text: 'starplus' })), ['Star Plus']);
  assert.deepEqual(names(ask([open], { text: 'sport tele' })), ['Télé Sport']);
  assert.deepEqual(ask([open], { text: 'one' }, INDIA).channels.map((c) => c.country), ['IN', 'GB']);
  assert.deepEqual(names(ask([open], { text: 'one', countries: ['GB'] })), ['One']);
});

test('a platform and its headings are found after channels of that name', () => {
  const jio = platform('JioTV', [{ ...channel('Colors', '', ''), group: 'Movies' }, { ...channel('Jio Cricket', '', ''), group: 'Sports' }]);
  assert.deepEqual(names(ask([open, jio], { text: 'jio' })), ['Jio Cricket', 'Colors']);
  assert.deepEqual(names(ask([open, jio], { text: 'jiotv movies' })), ['Colors']);
});

test('a channel of an extension says its platform, and what the open list knows of it', () => {
  const page = ask([open, platform('JioTV', [channel('Star Plus HD', '', ''), channel('One HD', '', '')], 'Tamil')]);
  const star = page.channels.find((c) => c.name === 'Star Plus HD')!;
  assert.deepEqual([star.from, star.country, star.language, star.categories], ['JioTV', 'IN', 'Hindi', ['entertainment']]);
  const one = page.channels.find((c) => c.name === 'One HD')!;
  assert.deepEqual([one.country, one.language], ['', 'Tamil'], 'a name used in two countries tells nothing');
  assert.equal(page.channels.find((c) => c.name === 'BBC News')!.from, undefined);
});

test('with a country chosen, a channel from nowhere shows unless its language is not heard there', () => {
  const lists = [open, platform('JioTV', [channel('Zee', '', 'Hindi'), channel('Unknown', '', ''), channel('Kanal', '', 'Turkish'), channel('Geo', 'PK', 'Urdu')])];
  assert.deepEqual(names(ask(lists, { countries: ['IN'] })), ['One', 'Star Plus', 'Unknown', 'Zee'], 'and after those known to be from there');
});

test('a channel on two lists is shown once, from the first; a chosen source shows all it has', () => {
  const jio = platform('JioTV', [channel('STAR PLUS (1080p)', '', ''), channel('Sony', '', '')]);
  assert.deepEqual(names(ask([open, jio], { text: 'star' })), ['Star Plus']);
  const page = ask([open, jio], { sources: ['ext:JioTV'] });
  assert.deepEqual(names(page), ['Sony', 'STAR PLUS (1080p)']);
  assert.deepEqual(page.options.sources.map((s) => [s.value, s.origin, s.count]), [['open', 'open', 7], ['ext:JioTV', 'extension', 2]]);
  assert.equal(ask([open, jio], { sources: ['open', 'ext:JioTV'] }).total, 8);
});

test('the viewer’s own list shows whichever country is chosen', () => {
  const own: LiveList = { id: 'playlist:1', name: 'Home', origin: 'yours', everywhere: true, rows: [channel('Camera', 'DE', '')] };
  assert.deepEqual(names(ask([own, open], { countries: ['GB'] })), ['BBC News', 'Camera', 'One']);
});

test('pages follow each other, and stay one list when a source changes in between', () => {
  const lists = new LiveLists();
  const query = { kind: 'tv' as const, limit: 3 };
  const first = lists.page([open], query);
  assert.deepEqual([first.offset, first.total, first.channels.length], [0, 7, 3]);
  const more = [open, platform('JioTV', [channel('AAA', '', '')])];
  const second = lists.page(more, { ...query, offset: 3, revision: first.revision });
  assert.equal(second.revision, first.revision);
  assert.deepEqual([...names(first), ...names(second)], names(lists.page([open], { ...query, limit: 6 })));
  const fresh = lists.page(more, query);
  assert.notEqual(fresh.revision, first.revision);
  assert.equal(names(fresh)[0], 'AAA');
  assert.equal(lists.page([{ ...open }], query).revision, first.revision, 'the same rows are the same list');
  assert.deepEqual(names(lists.page([open], { ...query, offset: 7 })), []);
});

test('a key is the name without what a list adds to it', () => {
  assert.equal(channelKey('Rai 1 (1080p) [Geo-blocked]'), channelKey('RAI 1'));
  assert.notEqual(channelKey('Rai 1'), channelKey('Rai 1+'));
});
