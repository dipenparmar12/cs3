import assert from 'node:assert/strict';
import test from 'node:test';
import { listensOnly } from './audioPresentation.ts';

const sound = { video: null, audio: [{}] };
const film = { video: {}, audio: [{}] };

test('a station is a music player before anything is read', () => {
  assert.equal(listensOnly({ videoWidth: null, was: true }), true);
  assert.equal(listensOnly({ videoWidth: null, was: false }), false);
});

test('a picture wins over what was expected', () => {
  assert.equal(listensOnly({ videoWidth: 1280, was: true }), false);
  assert.equal(listensOnly({ videoWidth: null, metadata: film, transport: 'hls', was: true }), false);
});

test('a stream that holds no picture is listened to', () => {
  assert.equal(listensOnly({ videoWidth: 0, metadata: film, transport: 'hls', was: false }), true);
  assert.equal(listensOnly({ videoWidth: null, metadata: sound, transport: 'progressive', was: false }), true);
});

test('a playlist that lists no picture yet proves nothing, and neither does an empty read', () => {
  assert.equal(listensOnly({ videoWidth: null, metadata: sound, transport: 'hls', was: false }), false);
  assert.equal(listensOnly({ videoWidth: null, metadata: { video: null, audio: [] }, transport: 'progressive', was: false }), false);
});
