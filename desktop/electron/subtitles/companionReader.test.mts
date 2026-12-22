import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { companionLabel, companionsOf } from './companion.ts';
import { readCompanions } from './companionReader.ts';

test('the subtitles beside a film are its own, whatever their language or case', () => {
  const beside = ['Film.srt', 'film.en.SRT', 'Film.pt-BR.ass', 'Film 2.srt', 'Other.srt', 'Film.mkv', 'Film.txt'];
  assert.deepEqual(companionsOf('Film.mkv', beside).sort(), ['Film.pt-BR.ass', 'Film.srt', 'film.en.SRT'].sort());
});

test('a subtitle is called by its language when its name says one', () => {
  assert.equal(companionLabel('Film.mkv', 'Film.en.srt'), 'English');
  assert.equal(companionLabel('Film.mkv', 'Film.srt'), 'Film.srt');
});

test('they are read as WebVTT, and one that is not a subtitle is left out', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-companions-'));
  try {
    fs.writeFileSync(path.join(dir, 'Film.fr.srt'), Buffer.from('1\r\n00:00:01,000 --> 00:00:02,000\r\nD\xe9j\xe0 vu, tr\xe8s dr\xf4le\r\n', 'latin1'));
    fs.writeFileSync(path.join(dir, 'Film.srt'), 'not a subtitle');
    const [only, ...rest] = await readCompanions(path.join(dir, 'Film.mkv'), null);
    assert.equal(rest.length, 0);
    assert.equal(only.name, 'French');
    assert.match(only.vtt, /^WEBVTT/);
    assert.match(only.vtt, /Déjà vu, très drôle/);
    assert.deepEqual(await readCompanions(path.join(dir, 'gone', 'Film.mkv'), null), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
