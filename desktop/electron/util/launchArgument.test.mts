import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { openableFromArgv } from './launchArgument.ts';

const cwd = path.resolve('some', 'folder');
const open = (...argv: string[]) => openableFromArgv(['CloudStream.exe', ...argv], cwd);
const film = path.resolve('films', 'A Film (2024).MKV');

test('a video given at start is opened, whatever stands before it', () => {
  assert.equal(open(film), film);
  assert.equal(open('--inspect=9335', '.', film), film);
  assert.equal(open('old.vob'), path.join(cwd, 'old.vob'), 'a name typed in a folder');
});

test('torrents and links still open, and links stay as they are', () => {
  assert.equal(open('magnet:?xt=urn:btih:abc'), 'magnet:?xt=urn:btih:abc');
  assert.equal(open(path.join(cwd, 'x.torrent')), path.join(cwd, 'x.torrent'));
});

test('switches, folders, other files and web addresses are not files to open', () => {
  assert.equal(open('--file=film.mkv', '.', 'notes.txt', 'https://example.com/film.mp4'), null);
});
