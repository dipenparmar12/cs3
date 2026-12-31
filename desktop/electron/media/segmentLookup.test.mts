/**
 *   node --experimental-strip-types electron/media/segmentLookup.test.mts
 *
 * The answers are what the three databases said on 2026-12-27, shortened.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { agreeOn, fromIntroDb, fromSkipDb, fromTheIntroDb, SegmentLookup } from './segmentLookup.ts';
import { HttpError } from '../torrent/http.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-segments-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ms = (start: number, end: number | null, more = {}) => ({ start_ms: start * 1000, end_ms: end === null ? null : end * 1000, ...more });
const breakingBad = {
  skip: { segments: { intro: ms(183, 200, { match: 'exact' }), recap: null, outro: ms(2844, 2901, { match: 'exact' }), preview: null } },
  intro: { intro: ms(183, 199, { submission_count: 2 }), recap: null, outro: ms(2847, 2901), post_credits: null },
  the: { intro: [ms(183, 199)], credits: [ms(2843, null)] },
};
const read = ({ skip, intro, the }: { skip?: unknown; intro?: unknown; the?: unknown }) => [fromSkipDb(skip), fromIntroDb(intro), fromTheIntroDb(the)];
const brief = (parts: ReturnType<typeof agreeOn>) => parts.map((p) => [p.kind, p.start, p.end, p.sure ? 'sure' : 'one', ...(p.last ? ['last'] : [])]);

test('two that agree are sure, and only what they share is skipped', () => {
  assert.deepEqual(brief(agreeOn(read(breakingBad), 2901)), [['intro', 183, 199, 'sure'], ['credits', 2847, 2901, 'sure', 'last']]);
});

test('one alone is offered but not sure; two that disagree give nothing', () => {
  const [, , mirzapur] = read({ the: { intro: [ms(243, 295)], credits: [ms(2228, null)] } });
  assert.deepEqual(brief(agreeOn([[], [], mirzapur], 2700)), [['intro', 243, 295, 'one'], ['credits', 2228, 2700, 'one', 'last']]);
  // The Family Man: 0:00 in one, 2:21 in the other.
  assert.deepEqual(brief(agreeOn(read({ intro: { intro: ms(0, 14) }, the: { intro: [ms(141, 156)] } }), 2600)), []);
  // Two against one is still two.
  assert.deepEqual(brief(agreeOn(read({ skip: { segments: { intro: ms(141, 157) } }, intro: { intro: ms(0, 14) }, the: { intro: [ms(141, 156)] } }), 2600)), [['intro', 141, 156, 'sure']]);
});

test('an "intro" in the closing credits is not one, and the scene after the credits is kept', () => {
  // Iron Man, IntroDB.
  const ironMan = fromIntroDb({ intro: ms(7512, 7545), outro: ms(7038, 7540), post_credits: ms(7540, 7580) });
  assert.deepEqual(brief(agreeOn([ironMan], 7580)), [['credits', 7038, 7540, 'one']]);
  assert.equal(fromIntroDb({ outro: ms(7038, 7580), post_credits: ms(7300, 7400) })[0].end, 7300);
  // Stranger Things: the credits begin alike and end differently, so the nearer end counts.
  assert.deepEqual(brief(agreeOn(read({ skip: { segments: { outro: ms(2818, 3063) } }, intro: { outro: ms(2812, 2931) }, the: { credits: [ms(2817, null)] } }), 3063)), [
    ['credits', 2818, 2931, 'sure'],
  ]);
});

test('times from another cut are not used', () => {
  assert.deepEqual(brief(agreeOn(read(breakingBad), 2700)), [], 'its credits are past our end');
  assert.deepEqual(fromSkipDb({ segments: { intro: ms(183, 200, { match: 'out-of-range' }) } }), []);
});

test('0 to 0 means there is none, and nonsense is read as nothing', () => {
  assert.deepEqual(fromTheIntroDb({ recap: [ms(0, 0)], intro: [null, { end_ms: 'x' }] }), []);
  for (const body of [null, undefined, 'x', 7, [], { segments: null }]) {
    assert.deepEqual([fromSkipDb(body), fromIntroDb(body), fromTheIntroDb(body)], [[], [], []], String(body));
  }
});

function lookup(name: string, answer: (url: string) => unknown = () => ({})) {
  const asked: string[] = [];
  const titles: unknown[] = [];
  const make = () =>
    new SegmentLookup(
      path.join(dir, name),
      async (title, hint) => { titles.push([title, hint]); return title === 'Unknown' ? null : { imdbId: 'tt0903747' }; },
      async (url) => { asked.push(url); return answer(url); }
    );
  return { service: make(), again: make, asked, titles };
}
const query = { title: 'Breaking Bad', year: 2008, isEpisode: true, season: 1, episode: 3, durationSeconds: 2901.4 };
const answers = (url: string) => (url.includes('skipdb') ? breakingBad.skip : url.includes('api.introdb') ? breakingBad.intro : breakingBad.the);

test('asks each once, by number, episode and length; never by title', async () => {
  const { service, asked, titles } = lookup('a.json', answers);
  const [one, two] = await Promise.all([service.find(query), service.find(query)]);
  assert.equal(one.length, 2);
  assert.deepEqual(one, two);
  await service.find(query);
  assert.equal(asked.length, 3, 'one question each, however often it is asked');
  assert.ok(asked.every((url) => url.includes('imdb_id=tt0903747&season=1&episode=3')) && !asked.some((url) => /Breaking/i.test(url)), asked.join());
  assert.ok(asked[0].endsWith('duration=2901') && asked[2].endsWith('duration_ms=2901000'));
  assert.deepEqual(titles[0], ['Breaking Bad', { type: 'TvSeries', year: 2008 }]);
  await service.find({ ...query, durationSeconds: 2700 });
  assert.equal(asked.length, 6, 'another length is another copy');
});

test('a film is asked for as a film, and a known number needs no search', async () => {
  const { service, asked, titles } = lookup('b.json');
  await service.find({ title: 'Iron Man', isEpisode: false, imdbId: 'tt0371746', durationSeconds: 7560 });
  assert.equal(titles.length, 0);
  assert.ok(asked[1].endsWith('imdb_id=tt0371746&is_movie=true') && !asked.join().includes('season'), asked.join());
});

test('nothing is asked for an episode without its number, an unknown title, or a clip', async () => {
  const { service, asked } = lookup('c.json');
  assert.deepEqual(await service.find({ ...query, episode: undefined }), []);
  assert.deepEqual(await service.find({ ...query, title: 'Unknown' }), []);
  assert.deepEqual(await service.find({ ...query, durationSeconds: 45 }), []);
  assert.deepEqual(await service.find({ ...query, durationSeconds: Infinity }), []);
  assert.equal(asked.length, 0);
});

test('one that is down does not stop the others, and is asked again within the day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { service, asked } = lookup('d.json', (url) => {
    if (url.includes('theintrodb')) throw new Error('500');
    if (url.includes('api.introdb')) throw new HttpError('none', 404);
    return breakingBad.skip;
  });
  assert.deepEqual((await service.find(query)).map((p) => [p.kind, p.sure]), [['intro', false], ['credits', false]]);
  t.mock.timers.tick(2 * 60 * 60 * 1000);
  await service.find(query);
  assert.equal(asked.length, 6);
});

test('answers are kept over a restart, and cleared when asked', async () => {
  const { service, again, asked } = lookup('e.json', answers);
  await service.find(query);
  (service as unknown as { store: { flush(): void } }).store.flush();
  assert.equal((await again().find(query)).length, 2);
  assert.equal(asked.length, 3);
  service.clear();
  await again().find(query);
  assert.equal(asked.length, 6);
});
