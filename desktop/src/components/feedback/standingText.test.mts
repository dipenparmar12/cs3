import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ViewerStanding } from '../../types/community';
import { describeStanding, rowTier, voteMessage } from './standingText.ts';

const standing = (over: Partial<ViewerStanding>): ViewerStanding => ({
  provider: 'Noisy',
  tier: null,
  points: 0,
  fadedUp: 0,
  fadedDown: 0,
  up: 0,
  down: 0,
  ...over,
});

test('the toast never claims a single thumbs-down moved a provider', () => {
  assert.match(voteMessage('Noisy', 'down', standing({ down: 1, points: 1 })), /keeps missing/);
  assert.match(voteMessage('Noisy', 'down', standing({ down: 2, points: 2, tier: 'penalised' })), /after other providers/);
  assert.match(voteMessage('Noisy', 'up', standing({ up: 2, points: -2, tier: 'liked' })), /before other providers/);
  assert.match(voteMessage('Noisy', null, standing({})), /^Rating removed for Noisy/);
  assert.match(voteMessage('Noisy', null, standing({ down: 3, points: 3, tier: 'penalised' })), /still asked after/);
});

test('a row is lowered if any provider is, raised if any is and none is lowered', () => {
  const map = new Map([
    ['Bad', standing({ provider: 'Bad', tier: 'penalised', down: 2, points: 2 })],
    ['Good', standing({ provider: 'Good', tier: 'liked', up: 2, points: -2 })],
    ['Once', standing({ provider: 'Once', down: 1, points: 1 })],
  ]);
  assert.equal(rowTier(['Good', 'Bad'], map), 'Lowered');
  assert.equal(rowTier(['Good', 'Once'], map), 'Raised');
  assert.equal(rowTier(['Once'], map), '', 'one thumb does not mark a row');
  assert.equal(rowTier([], map), '');
});

test('the description says what the thumbs do, and nothing for no thumbs', () => {
  assert.equal(describeStanding(undefined), null);
  assert.equal(describeStanding(standing({})), null);
  assert.match(describeStanding(standing({ down: 1, points: 1 }))!, /down on 1 title\. Not enough/);
  const lowered = describeStanding(
    standing({ down: 3, up: 1, points: 2, tier: 'penalised', lapsesAt: Date.parse('2027-03-01T00:00:00Z') })
  )!;
  assert.match(lowered, /down on 3 titles and up on 1 title\. Searches ask it after other providers\. This fades by /);
});
