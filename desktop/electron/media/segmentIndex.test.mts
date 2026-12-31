import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyframeAtOrBefore, keyframeTimes } from './segmentIndex.ts';

function box(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'ascii');
  return Buffer.concat([head, body]);
}

interface Ref { duration: number; sap?: boolean; sapDelta?: number; index?: boolean }

/** A `sidx` box as YouTube's DASH rungs carry it. */
function sidx(timescale: number, earliest: number, refs: Ref[], version: 0 | 1 = 0): Buffer {
  const parts: Buffer[] = [];
  const fixed = Buffer.alloc(8);
  fixed.writeUInt8(version, 0);
  fixed.writeUInt32BE(1, 4); // reference_ID
  parts.push(fixed);
  const scale = Buffer.alloc(4);
  scale.writeUInt32BE(timescale, 0);
  parts.push(scale);
  if (version === 0) {
    const times = Buffer.alloc(8);
    times.writeUInt32BE(earliest, 0);
    parts.push(times);
  } else {
    const times = Buffer.alloc(16);
    times.writeUInt32BE(Math.floor(earliest / 2 ** 32), 0);
    times.writeUInt32BE(earliest % 2 ** 32, 4);
    parts.push(times);
  }
  const count = Buffer.alloc(4);
  count.writeUInt16BE(refs.length, 2);
  parts.push(count);
  for (const ref of refs) {
    const entry = Buffer.alloc(12);
    entry.writeUInt32BE((ref.index ? 2 ** 31 : 0) + 1000, 0);
    entry.writeUInt32BE(ref.duration, 4);
    entry.writeUInt32BE(((ref.sap ?? true) ? 2 ** 31 : 0) + 2 ** 28 + (ref.sapDelta ?? 0), 8);
    parts.push(entry);
  }
  return box('sidx', Buffer.concat(parts));
}

const ftyp = box('ftyp', Buffer.from('dash0000iso6mp41'));
const moov = box('moov', Buffer.alloc(32));

test('the keyframes of a DASH rung are read from its segment index', () => {
  const index = sidx(1000, 0, [{ duration: 5000 }, { duration: 5000 }, { duration: 4500 }, { duration: 5000 }]);
  const bytes = Buffer.concat([ftyp, moov, index, box('moof', Buffer.alloc(8))]);
  assert.deepEqual(keyframeTimes(bytes), [0, 5, 10, 14.5]);
});

test('a 64-bit index and a non-zero start are read the same way', () => {
  const index = sidx(90_000, 90_000, [{ duration: 450_000 }, { duration: 450_000 }], 1);
  assert.deepEqual(keyframeTimes(Buffer.concat([ftyp, moov, index])), [1, 6]);
});

test('subsegments that do not open on a keyframe, and references to other indexes, are skipped', () => {
  const index = sidx(1000, 0, [
    { duration: 4000 },
    { duration: 4000, sap: false },
    { duration: 4000, index: true },
    { duration: 4000, sapDelta: 500 },
  ]);
  assert.deepEqual(keyframeTimes(Buffer.concat([ftyp, moov, index])), [0, 12.5]);
});

test('a file whose media comes before any index has none to offer', () => {
  const late = Buffer.concat([ftyp, moov, box('moof', Buffer.alloc(8)), sidx(1000, 0, [{ duration: 1000 }])]);
  assert.equal(keyframeTimes(late), null);
  assert.equal(keyframeTimes(Buffer.concat([ftyp, moov])), null);
  assert.equal(keyframeTimes(Buffer.alloc(0)), null);
});

test('an index cut short by the read keeps the keyframes it got to', () => {
  const index = sidx(1000, 0, [{ duration: 5000 }, { duration: 5000 }, { duration: 5000 }]);
  const bytes = Buffer.concat([ftyp, moov, index]);
  assert.deepEqual(keyframeTimes(bytes.subarray(0, bytes.length - 6)), [0, 5]);
});

test('a seek starts from the last keyframe at or before the target', () => {
  const times = [0, 5, 10, 14.5];
  assert.equal(keyframeAtOrBefore(times, 13), 10);
  assert.equal(keyframeAtOrBefore(times, 10), 10);
  // Floating-point noise on a target that is a keyframe does not cost a segment.
  assert.equal(keyframeAtOrBefore(times, 14.4999999), 14.5);
  assert.equal(keyframeAtOrBefore(times, 90), 14.5);
  assert.equal(keyframeAtOrBefore([2, 7], 1), 2);
});
