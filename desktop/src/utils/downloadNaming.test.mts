/**
 *   node --experimental-strip-types src/utils/downloadNaming.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { downloadName, safeName } from './downloadNaming.ts';

const film = (more = {}) => downloadName({ title: 'Interstellar', year: 2014, resolution: 1080, providerName: 'Provider A', ...more });
const episode = (more = {}) => downloadName({
  title: "Breaking Bad - Cat's in the Bag", parentTitle: 'Breaking Bad', episodeTitle: "Cat's in the Bag",
  seasonNumber: 1, episodeNumber: 2, resolution: 720, providerName: 'Provider B', year: 2008, ...more,
});

test('the layout the issue asks for', () => {
  assert.deepEqual(film(), { folder: 'Interstellar (2014)', folderWithYear: 'Interstellar (2014)', stem: 'Interstellar (2014) - 1080p - Provider A' });
  assert.equal(episode().folder, 'Breaking Bad');
  assert.equal(episode().stem, "Breaking Bad - S01E02 - Cat's in the Bag - 720p - Provider B");
});

test('every episode, season, quality and provider of a series shares one folder', () => {
  const folders = [episode(), episode({ episodeNumber: 9, title: 'Breaking Bad - Ozymandias', episodeTitle: 'Ozymandias' }),
    episode({ seasonNumber: 5, resolution: 2160, providerName: 'C' }), episode({ episodeNumber: undefined })].map((n) => n.folder);
  assert.deepEqual([...new Set(folders)], ['Breaking Bad']);
});

test('what tells two copies apart is in the name', () => {
  const names = [film(), film({ resolution: 2160 }), film({ providerName: 'Provider B' }), film({ quality: 'BluRay' }), film({ languages: ['Hindi'] })].map((n) => n.stem);
  assert.equal(new Set(names).size, names.length);
  assert.equal(film({ quality: 'BluRay', languages: ['Hindi', 'English'] }).stem, 'Interstellar (2014) - 1080p BluRay - Hindi+English - Provider A');
  assert.equal(film({ languages: ['Hindi', 'English', 'Tamil'] }).stem, 'Interstellar (2014) - 1080p - Multi - Provider A');
});

test('what is not known is left out, and nothing is said twice', () => {
  assert.equal(downloadName({ title: 'Interstellar' }).stem, 'Interstellar');
  assert.equal(downloadName({}).stem, 'Download');
  assert.equal(film({ resolution: undefined, quality: 'Unknown' }).stem, 'Interstellar (2014) - Provider A');
  assert.equal(film({ quality: '1080p' }).stem, 'Interstellar (2014) - 1080p - Provider A');
  for (const dull of ['Episode 2', 'E2', '2', 'S01E02', 'Breaking Bad']) assert.equal(episode({ episodeTitle: dull }).stem, 'Breaking Bad - S01E02 - 720p - Provider B', dull);
  assert.equal(episode({ seasonNumber: undefined, episodeTitle: undefined }).stem, 'Breaking Bad - E02 - 720p - Provider B');
  assert.equal(episode({ seasonNumber: 0, episodeTitle: undefined }).stem, 'Breaking Bad - S00E02 - 720p - Provider B');
});

test("a provider's row name is tidied, a year that is part of the title is not", () => {
  const folder = (title: string, year?: number) => downloadName({ title, year }).folder;
  assert.equal(folder('Interstellar (2014)', 2014), 'Interstellar (2014)');
  assert.equal(folder('Interstellar (2014)'), 'Interstellar (2014)');
  assert.equal(folder('Interstellar 2014', 2014), 'Interstellar (2014)');
  assert.equal(folder('Avengers End Game 720p Hindi Dubbed', 2019), 'Avengers End Game (2019)');
  assert.equal(folder('Wonder Woman 1984', 2020), 'Wonder Woman 1984 (2020)');
  assert.equal(folder('Blade Runner 2049', 2017), 'Blade Runner 2049 (2017)');
  assert.equal(folder('1917', 2019), '1917 (2019)');
});

test('names every file system takes', () => {
  assert.equal(safeName('Dune: Part Two'), 'Dune - Part Two');
  assert.equal(safeName('Face/Off'), 'Face-Off');
  assert.equal(safeName('What If...?'), 'What If');
  assert.equal(safeName('..\\..\\Startup\\x'), '..-..-Startup-x');
  assert.equal(safeName('..'), '');
  assert.equal(safeName('a\u0000b\nc <d> "e" *'), "abc d 'e'");
  assert.equal(safeName('CON'), 'CON_');
  assert.equal(safeName('nul.txt'), 'nul_.txt');
  assert.equal(safeName('Constantine'), 'Constantine');
  assert.equal(safeName('千と千尋の神隠し'), '千と千尋の神隠し');
  assert.equal([...safeName('🎬'.repeat(200))].length, 80);
});

test('long names stay short enough for Windows', () => {
  const long = episode({ parentTitle: 'x'.repeat(300), episodeTitle: 'y'.repeat(300), providerName: 'z'.repeat(300), languages: ['Hindi', 'English'], quality: 'WEB-DL' });
  assert.ok(long.stem.length <= 180, String(long.stem.length));
  assert.ok(long.stem.includes('S01E02') && long.stem.includes('720p WEB-DL'), 'what tells copies apart is kept');
});
