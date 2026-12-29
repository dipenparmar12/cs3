import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { openableFromArgv, openablesFromArgv } from './launchArgument.ts';

const cwd = path.resolve('some', 'folder');
const open = (...argv: string[]) => openableFromArgv(['CloudStream.exe', ...argv], cwd);
const film = path.resolve('films', 'A Film (2024).MKV');
const film2 = path.resolve('films', 'B Film (2024).mp4');

test('a video given at start is opened, whatever stands before it', () => {
  assert.equal(open(film), film);
  assert.equal(open('--inspect=9335', '.', film), film);
  assert.equal(open('old.vob'), path.join(cwd, 'old.vob'), 'a name typed in a folder');
});

test('multiple files and media folders are all captured in order', () => {
  const mediaFolder = path.resolve('media', 'Season 1');
  const all = openablesFromArgv(['CloudStream.exe', '--flag', film, film2, mediaFolder], cwd, {
    isMediaDirectory: (candidate) => candidate === mediaFolder,
  });
  assert.deepEqual(all, [film, film2, mediaFolder]);
});

test('dot directories are never treated as media folders even when predicate accepts dirs', () => {
  const all = openablesFromArgv(['CloudStream.exe', '.', '..'], cwd, {
    isMediaDirectory: () => true,
  });
  assert.deepEqual(all, []);
});

test('torrents and links still open, and links stay as they are', () => {
  assert.equal(open('magnet:?xt=urn:btih:abc'), 'magnet:?xt=urn:btih:abc');
  assert.equal(open(path.join(cwd, 'x.torrent')), path.join(cwd, 'x.torrent'));
});

test('switches, folders, other files and web addresses are not files to open', () => {
  assert.equal(open('--file=film.mkv', '.', 'notes.txt', 'https://example.com/film.mp4'), null);
});
