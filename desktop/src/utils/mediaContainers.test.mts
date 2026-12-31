import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  AUDIO_EXTENSIONS,
  PLAYLIST_EXTENSIONS,
  SUBTITLE_EXTENSIONS,
  VIDEO_CONTAINER_EXTENSIONS,
  isPlayableFile,
  isPlaylistFile,
  videoContainerOf,
} from './mediaContainers.ts';

test('every container the three old lists knew is still known', () => {
  // torrentEngine, mediaDownloadResolver and resumePlan, before #64.
  const before = ['mp4', 'mkv', 'avi', 'mov', 'm4v', 'wmv', 'flv', 'webm', 'mpg', 'mpeg', 'm2ts', 'ts', 'ogv', '3gp', 'divx', 'vob'];
  for (const extension of before) assert.ok(VIDEO_CONTAINER_EXTENSIONS.includes(extension), extension);
});

test('legacy and broadcast containers from the issue are recognised', () => {
  for (const name of ['Film.rmvb', 'film.RM', 'clip.3g2', 'old.ogm', 'cam.MTS', 'broadcast.mxf', 'flash.f4v', 'stream.asf', 'x.nut', 'hd.evo', 'news.gxf', 'raw.y4m']) {
    assert.notEqual(videoContainerOf(name), null, name);
  }
});

test('all extension lists are lower case, dot-free and free of duplicates or disc images', () => {
  for (const list of [VIDEO_CONTAINER_EXTENSIONS, AUDIO_EXTENSIONS, PLAYLIST_EXTENSIONS, SUBTITLE_EXTENSIONS]) {
    assert.equal(new Set(list).size, list.length);
    for (const extension of list) assert.match(extension, /^[a-z0-9]{2,5}$/);
  }
  assert.equal(videoContainerOf('disc.iso'), null);
  assert.equal(isPlayableFile('disc.iso'), false);
});

test('playlists and lossless/audiophile audio files count as playable on disk', () => {
  for (const file of ['channels.m3u', 'live.m3u8', 'radio.pls', 'queue.xspf', 'album.cue', 'manifest.mpd']) {
    assert.equal(isPlaylistFile(file), true, file);
    assert.equal(isPlayableFile(file), true, file);
  }
  for (const audio of ['song.flac', 'book.m4b', 'master.aif', 'voice.caf', 'rip.tta', 'sacd.dsf']) {
    assert.equal(isPlaylistFile(audio), false, audio);
    assert.equal(isPlayableFile(audio), true, audio);
  }
});

test('a file on disk may have # or ? in its name', () => {
  for (const file of ['D:\\Films\\Tom #1.mkv', '/m/#Alive (2020).mp4', '/m/Who?.mkv', 'C:\\M\\Track #3.flac']) {
    assert.equal(isPlayableFile(file), true, file);
  }
  assert.equal(isPlaylistFile('/m/Mix #2.m3u'), true);
});

test('query strings and fragments are ignored; unknown or missing extensions are null', () => {
  assert.equal(videoContainerOf('https://cdn.example/a/film.MKV?Expires=1&Signature=x'), 'mkv');
  assert.equal(videoContainerOf('https://cdn.example/film.mp4#t=10'), 'mp4');
  assert.equal(videoContainerOf('https://cdn.example/get?id=abc.mkv'), null);
  assert.equal(videoContainerOf('subs.srt'), null);
  assert.equal(videoContainerOf('film'), null);
});
