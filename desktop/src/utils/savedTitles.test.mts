import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bookmark } from '../../electron/cs3/bookmarkStore.ts';
import { faceOf, groupSavedTitles, sameSavedTitle, savesOfTitle } from './savedTitles.ts';

let at = 0;
const save = (title: string, year?: number, patch: Partial<Bookmark> = {}): Bookmark => ({
  id: `${title}${at}`, mediaUrl: `https://p.test/${++at}`, title, year, type: 'Movie', origin: {}, savedAt: at, openCount: 0, ...patch,
});
const groups = (...saves: Bookmark[]) => groupSavedTitles(saves).map((g) => g.map((b) => b.title).sort());

test('one film saved from several providers is one group', () => {
  const names = ['Green Book', 'Green Book (Hindi)', 'Green Book Hindi Dubbed', 'Green Book (2018) [Dual Audio] 1080p', 'Green.Book.2018.2160p.WEB-DL.x265', 'Green Book (Hindi Dubbed)'];
  assert.equal(groups(...names.map((name) => save(name, 2018))).length, 1);
  assert.ok(sameSavedTitle(save('Green Book (2018)'), save('Green Book', 2018)), 'the year may be in the name');
  assert.ok(sameSavedTitle(save('Das Boot', 1981), save('The Boat', 1981, { originalTitle: 'Das Boot' })));
});

test('the films of one series stay apart', () => {
  const films = [
    save('Spider-Man', 2002), save('Spider-Man 2', 2004), save('Spider-Man 3', 2007),
    save('Spider-Man: Into the Spider-Verse', 2018), save('Spider-Man: Across the Spider-Verse', 2023),
    save('Dune (Part One)', 2021), save('Dune: Part Two', 2024), save('Dune', 1984),
    save('Kill Bill Vol. 1', 2003), save('Kill Bill Vol. 2', 2004),
  ];
  assert.equal(groups(...films).length, films.length);
  assert.ok(!sameSavedTitle(save('It Part 1', 2017), save('It Part 2', 2017)), 'even in one year');
  assert.ok(!sameSavedTitle(save('Dune (Part One)', 2021), save('Dune (Part Two)', 2021)), 'a part in brackets is not a note');
  assert.ok(!sameSavedTitle(save('Wonder Woman 1984', 2020), save('Wonder Woman', 2020)), 'a year that is not the film\'s own is part of the name');
  assert.ok(!sameSavedTitle(save('Justice League', 2021), save("Justice League Director's Cut", 2021)));
});

test('not sure means apart', () => {
  assert.ok(!sameSavedTitle(save('Halloween', 1978), save('Halloween', 2018)), 'a remake');
  assert.ok(!sameSavedTitle(save('Halloween', 1978), save('Halloween')), 'a year missing on one side');
  assert.ok(!sameSavedTitle(save('Halloween'), save('Halloween')), 'or on both');
  assert.ok(!sameSavedTitle(save('Fargo', 1996), save('Fargo', 1996, { type: 'TvSeries' })));
  assert.ok(!sameSavedTitle(save('The Italian', 2005), save('The', 2005)), 'a language alone is part of the name');
});

test('an IMDb id settles it either way', () => {
  const id = (imdbId: string) => ({ origin: { imdbId } });
  assert.ok(sameSavedTitle(save('Grüne Buch', 2019, id('tt6966692')), save('Green Book', 2018, id('tt6966692'))));
  assert.ok(!sameSavedTitle(save('Green Book', 2018, id('tt1')), save('Green Book', 2018, id('tt2'))));
});

test('two films are never joined through a third', () => {
  const a = save('Twin', 2020, { origin: { imdbId: 'tt1' } });
  const b = save('Twin', 2020, { origin: { imdbId: 'tt2' } });
  assert.deepEqual(groupSavedTitles([a, save('Twin', 2020), b]).map((g) => g.length), [2, 1]);
});

test('the player lists the other pages of the title that is playing', () => {
  const hindi = save('Green Book (Hindi)', 2018);
  const english = save('Green Book', 2018);
  const all = [english, save('Green Zone', 2010), hindi];
  assert.deepEqual(savesOfTitle({ mediaUrl: english.mediaUrl, title: 'Green Book', year: 2018, type: 'Movie' }, all), [hindi]);
  assert.deepEqual(savesOfTitle({ mediaUrl: 'x', title: 'Green Book', type: 'Movie' }, all), [], 'no year, no guess');
});

test('a group is named by a title, not by a file, and pictured by whichever has a picture', () => {
  const file = save('Green.Book.2018.720p.WEB-DL', undefined, { posterUrl: 'poster' });
  assert.deepEqual(faceOf([file, save('Green Book', 2018)]), { title: 'Green Book', year: 2018, posterUrl: 'poster' });
  assert.equal(faceOf([file]).title, file.title);
});

test('the last one used leads, and groups keep the order they came in', () => {
  const old = save('Green Book', 2018, { updatedAt: 9_000 });
  const film = save('Alien', 1979);
  const recent = save('Green Book', 2018);
  const made = groupSavedTitles([recent, film, old]);
  assert.deepEqual(made.map((g) => g[0]), [old, film]);
});
