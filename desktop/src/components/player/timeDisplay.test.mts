/**
 * Unit tests for player clock and buffering metrics helpers.
 *
 *   node --experimental-strip-types src/components/player/timeDisplay.test.mts
 */
import assert from 'node:assert/strict';
import { formatBufferAhead, formatBufferingMetrics, rightHandSeconds } from './timeDisplay.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('formatBufferingMetrics formats received bytes and speed cleanly', () => {
  assert.equal(
    formatBufferingMetrics({ receivedBytes: 15 * 1024 * 1024, speedBytesPerSec: 2.5 * 1024 * 1024 }),
    '15.0 MB received · 2.50 MB/s'
  );
  assert.equal(
    formatBufferingMetrics({ receivedBytes: 512 * 1024, speedBytesPerSec: 640 * 1024 }),
    '512 KB received · 640 KB/s'
  );
  assert.equal(
    formatBufferingMetrics({ receivedBytes: 2 * 1024 * 1024 * 1024, speedBytesPerSec: 0 }),
    '2.00 GB received'
  );
});

test('formatBufferingMetrics falls back to buffered duration when byte stats are absent, and null when empty', () => {
  assert.equal(
    formatBufferingMetrics({ receivedBytes: 0, speedBytesPerSec: 0, bufferAheadLabel: '+12s' }),
    'Buffered +12s'
  );
  assert.equal(
    formatBufferingMetrics({ receivedBytes: 0, speedBytesPerSec: 0, bufferAheadLabel: null }),
    null
  );
});

test('formatBufferAhead and rightHandSeconds handle normal and unknown bounds', () => {
  assert.equal(formatBufferAhead(100, 55), '+45s');
  assert.equal(formatBufferAhead(200, 50), '+2m 30s');
  assert.equal(formatBufferAhead(10, 10), null);
  assert.deepEqual(rightHandSeconds('remaining', 60, 180), { seconds: 120, negative: true });
  assert.deepEqual(rightHandSeconds('remaining', 60, 0), { seconds: 0, negative: false });
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
