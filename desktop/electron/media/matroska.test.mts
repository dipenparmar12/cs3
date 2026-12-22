import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matroskaType } from './matroska.ts';

function element(id: string, ...parts: Buffer[]) {
  const body = Buffer.concat(parts);
  assert.ok(body.length < 127);
  return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x80 + body.length]), body]);
}
const doc = (name: string) => element('1a45dfa3', element('4282', Buffer.from(name)));
const video = (extra = Buffer.alloc(0)) => element('ae',
  element('83', Buffer.of(1)), element('86', Buffer.from('V_VP9')), extra);
const media = (...tracks: Buffer[]) => element('18538067',
  element('1654ae6b', ...tracks), element('1f43b675', Buffer.of(1, 2, 3)));
const webm = Buffer.concat([doc('webm'), media(video())]);

test('requires a bounded document and at least one declared media track before a cluster', () => {
  for (const length of [0, 1, 7, 12, webm.length - 1]) {
    assert.equal(matroskaType(webm.subarray(0, length), length), undefined);
  }
  assert.equal(matroskaType(webm.subarray(0, webm.length - 3), webm.length), 'webm');
  for (const sample of [
    Buffer.concat([doc('matroska'), media()]),
    Buffer.concat([doc('anything'), media(video())]),
    Buffer.concat([doc('webm'), media(element('ae'))]),
    Buffer.concat([doc('webm'), media(video()), media(video())]),
    Buffer.concat([doc('webm'), Buffer.from('18538067ff', 'hex'), media(video())]),
  ]) assert.equal(matroskaType(sample, sample.length), undefined);
});

test('ContentEncodings on any track vetoes recovery but codec bytes cannot inject fields', () => {
  const encoded = element('6d80', element('6240', element('5035')));
  const protectedFile = Buffer.concat([doc('matroska'), media(video(), video(encoded))]);
  assert.equal(matroskaType(protectedFile, protectedFile.length), undefined);
  const clear = Buffer.concat([doc('matroska'), media(video(element('63a2', encoded)))]);
  assert.equal(matroskaType(clear, clear.length), 'matroska');
});

test('does not walk into the next element on corrupt or unknown lengths', () => {
  for (let i = 0; i < webm.length; ++i) {
    for (const value of [0, 1, 255]) {
      const bytes = Buffer.from(webm);
      bytes[i] = value;
      assert.doesNotThrow(() => matroskaType(bytes, bytes.length));
    }
  }
});
