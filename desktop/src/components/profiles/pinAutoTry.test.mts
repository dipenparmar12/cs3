import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldTryPin } from './pinAutoTry.ts';

const none = new Set<string>();

test('a 4- or 6-digit entry is tried as it is typed', () => {
  assert.equal(shouldTryPin('1234', none), true);
  assert.equal(shouldTryPin('123456', none), true);
});

test('anything else waits for Enter', () => {
  for (const secret of ['', '1', '123', '12345', '1234567', '12345678', 'abcd', '12a4', '12 34', '١٢٣٤']) {
    assert.equal(shouldTryPin(secret, none), false, JSON.stringify(secret));
  }
});

test('the same text is never tried twice', () => {
  assert.equal(shouldTryPin('1234', new Set(['1234'])), false);
  assert.equal(shouldTryPin('123456', new Set(['1234'])), true);
});

test('an 8-digit PIN can be typed through the guesses (AUDIT-0002)', () => {
  // Each wrong guess is silent and keeps the text, so typing goes on.
  const tried = new Set<string>();
  const triedAt: string[] = [];
  const pin = '12345678';
  for (let length = 1; length <= pin.length; length++) {
    const typed = pin.slice(0, length);
    if (shouldTryPin(typed, tried)) {
      tried.add(typed);
      triedAt.push(typed);
    }
  }
  assert.deepEqual(triedAt, ['1234', '123456']);
  // Deleting back to a guess already tried does not spend another attempt.
  assert.equal(shouldTryPin('1234', tried), false);
});
