import { test } from 'node:test';
import assert from 'node:assert/strict';

import { VIDEO_CONTAINER_EXTENSIONS, videoContainerOf } from './mediaContainers.ts';

test('every container the three old lists knew is still known', () => {
  // torrentEngine, mediaDownloadResolver and resumePlan, before #64.
  const before = ['mp4', 'mkv', 'avi', 'mov', 'm4v', 'wmv', 'flv', 'webm', 'mpg', 'mpeg', 'm2ts', 'ts', 'ogv', '3gp', 'divx', 'vob'];
  for (const extension of before) assert.ok(VIDEO_CONTAINER_EXTENSIONS.includes(extension), extension);
});

test('legacy containers from the issue are recognised', () => {
  for (const name of ['Film.rmvb', 'film.RM', 'clip.3g2', 'old.ogm', 'cam.MTS', 'broadcast.mxf', 'flash.f4v', 'stream.asf', 'x.nut']) {
    assert.notEqual(videoContainerOf(name), null, name);
  }
});

test('the list is lower case, dot-free and has no duplicates or disc images', () => {
  assert.equal(new Set(VIDEO_CONTAINER_EXTENSIONS).size, VIDEO_CONTAINER_EXTENSIONS.length);
  for (const extension of VIDEO_CONTAINER_EXTENSIONS) assert.match(extension, /^[a-z0-9]{2,5}$/);
  assert.equal(videoContainerOf('disc.iso'), null);
});

test('query strings and fragments are ignored; unknown or missing extensions are null', () => {
  assert.equal(videoContainerOf('https://cdn.example/a/film.MKV?Expires=1&Signature=x'), 'mkv');
  assert.equal(videoContainerOf('https://cdn.example/film.mp4#t=10'), 'mp4');
  assert.equal(videoContainerOf('https://cdn.example/get?id=abc.mkv'), null);
  assert.equal(videoContainerOf('subs.srt'), null);
  assert.equal(videoContainerOf('film'), null);
});
