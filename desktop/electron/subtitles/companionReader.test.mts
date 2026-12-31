import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { companionLabel, companionsOf } from './companion.ts';
import { readCompanions } from './companionReader.ts';

test('the subtitles beside a film are its own, whatever their language or case', () => {
  const beside = ['Film.srt', 'film.en.SRT', 'Film.pt-BR.ass', 'Film.es.ttml', 'Film 2.srt', 'Other.srt', 'Film.mkv', 'Film.txt'];
  assert.deepEqual(companionsOf('Film.mkv', beside).sort(), ['Film.es.ttml', 'Film.pt-BR.ass', 'Film.srt', 'film.en.SRT'].sort());
});

test('a subtitle is called by its language when its name says one', () => {
  assert.equal(companionLabel('Film.mkv', 'Film.en.srt'), 'English');
  assert.equal(companionLabel('Film.mkv', 'Film.srt'), 'Film.srt');
});

test('text and TTML are read as WebVTT, VobSub/PGS sidecars are kept as bitmap files, and binary .sub is never misread as MicroDVD', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-companions-'));
  try {
    fs.writeFileSync(path.join(dir, 'Film.fr.srt'), Buffer.from('1\r\n00:00:01,000 --> 00:00:02,000\r\nD\xe9j\xe0 vu, tr\xe8s dr\xf4le\r\n', 'latin1'));
    fs.writeFileSync(path.join(dir, 'Film.es.ttml'), '<tt><body><div><p begin="00:00:01.000" end="00:00:02.500">Hola</p></div></body></tt>');
    fs.writeFileSync(path.join(dir, 'Film.en.idx'), '# VobSub index file, v7');
    fs.writeFileSync(path.join(dir, 'Film.en.sub'), Buffer.from([0x00, 0x00, 0x01, 0xba]));
    fs.writeFileSync(path.join(dir, 'Film.ja.sup'), Buffer.from('PG\x00\x00'));
    fs.writeFileSync(path.join(dir, 'Film.de.idx'), '# Orphan idx with no .sub');
    fs.writeFileSync(path.join(dir, 'Film.srt'), 'not a subtitle');
    const found = await readCompanions(path.join(dir, 'Film.mkv'), null);
    assert.equal(found.length, 4);
    const fr = found.find((s) => s.name === 'French');
    const es = found.find((s) => s.name === 'Spanish');
    const en = found.find((s) => s.name === 'English');
    const ja = found.find((s) => s.name === 'Japanese');
    assert.match(fr?.vtt ?? '', /^WEBVTT[\s\S]*Déjà vu, très drôle/);
    assert.match(es?.vtt ?? '', /^WEBVTT[\s\S]*Hola/);
    assert.equal(en?.bitmap, true);
    assert.equal(en?.filePath, path.join(dir, 'Film.en.idx'));
    assert.equal(ja?.bitmap, true);
    assert.equal(ja?.filePath, path.join(dir, 'Film.ja.sup'));
    assert.deepEqual(await readCompanions(path.join(dir, 'gone', 'Film.mkv'), null), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
