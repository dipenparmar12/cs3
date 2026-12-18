import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  communityCriterion,
  findAggregate,
  MIN_INSTALLS,
  viewerCriterion,
  wilsonLowerBound,
} from './communityScore.ts';
import type { CommunityProviderAggregate } from '../../../src/types/community.ts';

function aggregate(over: Partial<CommunityProviderAggregate>): CommunityProviderAggregate {
  return {
    provider: 'P',
    installs: 50,
    up: 0,
    down: 0,
    reasons: {},
    engaged: 0,
    abandoned: 0,
    clip: 0,
    stages: {},
    ...over,
  };
}

test('Wilson: 9 of 10 ranks below 9,000 of 10,000 (the issue example)', () => {
  const small = wilsonLowerBound(9, 10);
  const large = wilsonLowerBound(9_000, 10_000);
  assert.ok(Math.abs(small - 0.596) < 0.005, `9/10 → ${small}`);
  assert.ok(Math.abs(large - 0.894) < 0.005, `9000/10000 → ${large}`);
  assert.ok(large > small);
});

test('Wilson: vacuous and extreme inputs stay in 0..1', () => {
  assert.equal(wilsonLowerBound(0, 0), 0);
  assert.equal(wilsonLowerBound(5, -1), 0);
  assert.equal(wilsonLowerBound(Number.NaN, 10), 0);
  assert.ok(wilsonLowerBound(10, 10) < 1);
  assert.equal(wilsonLowerBound(0, 10), 0);
});

test('community: too few installations gives no score, so new providers are not punished', () => {
  assert.equal(communityCriterion(undefined).score, null);
  const few = communityCriterion(aggregate({ installs: MIN_INSTALLS - 1, up: 0, down: 4 }));
  assert.equal(few.score, null);
  assert.match(few.detail, /Only 4 installations/);
  // Enough installations but no votes and few plays: still no opinion.
  assert.equal(communityCriterion(aggregate({ installs: 40 })).score, null);
});

test('community: approval uses installs voting, accuracy counts wrong titles, adverts and clips', () => {
  const good = communityCriterion(
    aggregate({ up: 45, down: 5, stages: { playback: { success: 200, empty: 0, failure: 10 } } })
  );
  const misleading = communityCriterion(
    aggregate({
      up: 45,
      down: 5,
      reasons: { advert: 30, wrong_title: 20 },
      clip: 30,
      stages: { playback: { success: 200, empty: 0, failure: 10 } },
    })
  );
  assert.ok(good.score! > misleading.score!, `${good.score} > ${misleading.score}`);
  assert.match(misleading.detail, /80 of 200 plays were the wrong title or an advert/);
  // Plays that "work" technically but show adverts must not score as right content.
  assert.ok(misleading.score! < 0.8);
});

test('community: votes alone or plays alone each suffice', () => {
  assert.ok(communityCriterion(aggregate({ up: 8, down: 2 })).score! > 0);
  assert.ok(communityCriterion(aggregate({ stages: { playback: { success: 30, empty: 0, failure: 0 } } })).score! > 0.8);
});

test('viewer: own thumbs move the score, smoothed so one vote never buries a source', () => {
  assert.equal(viewerCriterion(undefined).score, null);
  assert.equal(viewerCriterion({ up: 0, down: 0 }).score, null);
  assert.equal(viewerCriterion({ up: 0, down: 1 }).score, 1 / 3);
  assert.equal(viewerCriterion({ up: 1, down: 0 }).score, 2 / 3);
  assert.match(viewerCriterion({ up: 2, down: 1 }).detail, /up 2 and down 1/);
});

test('findAggregate matches by extension when names collide, and refuses to guess', () => {
  const list = [
    aggregate({ provider: 'Same', extension: 'ExtA', up: 1 }),
    aggregate({ provider: 'Same', extension: 'ExtB', up: 2 }),
    aggregate({ provider: 'Unique', extension: 'ExtC', up: 3 }),
  ];
  assert.equal(findAggregate(list, 'Same', 'ExtB')?.up, 2);
  assert.equal(findAggregate(list, 'Same'), undefined);
  assert.equal(findAggregate(list, 'Unique')?.up, 3);
  assert.equal(findAggregate(list, 'Unique', 'Renamed')?.up, 3);
  assert.equal(findAggregate([], 'Any'), undefined);
});
