import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioContainer } from './audioContainer.ts';

test('empty data, wrappers, truncated metadata and implausible audio frames provide no evidence', () => {
  for (const prefix of ['', 'ID3', 'OggS', 'fLaC', 'RIFF', 'RIFF....WEBP', '<html>', '#EXTM3U']) {
    const bytes = Buffer.alloc(128);
    bytes.write(prefix);
    for (let length = 0; length <= bytes.length; length++) {
      assert.equal(audioContainer(bytes.subarray(0, length), bytes.length), undefined);
    }
  }
  const fake = Buffer.alloc(300);
  fake.write('OggS');
  fake[5] = 2;
  fake[26] = 255;
  fake.fill(255, 27, 282);
  fake.write('OpusHead', 282);
  assert.equal(audioContainer(fake, fake.length), undefined);
});

test('MP3 needs two matching Layer III frames after the declared tag', () => {
  const bytes = Buffer.alloc(1000);
  bytes.write('ID3');
  bytes[3] = 4;
  bytes[9] = 20;
  const frame = Buffer.from([0xff, 0xfb, 0x90, 0]);
  frame.copy(bytes, 30);
  assert.equal(audioContainer(bytes, bytes.length), undefined);
  frame.copy(bytes, 447);
  assert.equal(audioContainer(bytes, bytes.length), 'mp3');
  bytes[449] = 0x94;
  assert.equal(audioContainer(bytes, bytes.length), undefined);
  bytes[449] = 0x90;
  bytes[9] = 0xff;
  assert.equal(audioContainer(bytes, bytes.length), undefined);
});

test('a WAV payload must fit the RIFF size and declare a supported format first', () => {
  const b = Buffer.alloc(80);
  b.write('RIFF');
  b.writeUInt32LE(72, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24);
  b.write('data', 36);
  b.writeUInt32LE(36, 40);
  assert.equal(audioContainer(b, b.length), 'wav');
  b.writeUInt32LE(37, 40);
  assert.equal(audioContainer(b, b.length), undefined);
  b.writeUInt32LE(36, 40);
  b.writeUInt16LE(0xffff, 20);
  assert.equal(audioContainer(b, b.length), undefined);
});
