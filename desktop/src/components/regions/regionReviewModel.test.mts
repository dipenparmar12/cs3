import { test } from 'node:test';
import assert from 'node:assert/strict';

import { groupReview, isTicked, reviewChanges, reviewSummary, setTicked, narrowReview, NO_FILTER, selectable } from './regionReviewModel.ts';
import type { RegionalPreviewExtension } from '../../../electron/cs3/bootstrap.ts';

/**
 * Onboarding's review. What it sends back decides what installs, so a change
 * that silently drops an untick (or sends a no-op as an include) is the bug.
 */

const item = (internalName: string, over: Partial<RegionalPreviewExtension> = {}): RegionalPreviewExtension => ({
  internalName,
  name: internalName,
  language: 'hi',
  repositoryName: 'Repo',
  repositoryUrl: 'https://example.test/repo.json',
  selected: true,
  defaultOff: null,
  ...over,
});

const items = [
  item('HindiA'),
  item('HindiB', { selected: false }),
  item('TamilA', { language: 'ta' }),
  item('Multi', { language: null }),
  item('YoutubeProvider', { language: null, selected: false, defaultOff: 'youtube' }),
];

test('groups follow the plan’s language order, multilingual and video platforms last', () => {
  const groups = groupReview([items[3], ...items.slice(0, 3), items[4]], new Map());
  assert.deepEqual(
    groups.map((group) => group.key),
    ['hi', 'ta', '*', 'off']
  );
  assert.equal(groups[0].label, 'Hindi');
  assert.equal(groups[0].selected, 1);
  assert.equal(groups[3].label, 'Video platforms');
});

test('nothing changed sends nothing', () => {
  assert.deepEqual(reviewChanges(items, new Map()), { include: [], exclude: [] });
  assert.deepEqual(
    reviewChanges(items, new Map([['HindiA', true]])),
    { include: [], exclude: [] },
    'an override equal to the plan is not a change'
  );
});

test('ticks and unticks against the plan become include and exclude', () => {
  const overrides = new Map([
    ['HindiA', false],
    ['HindiB', true],
    ['YoutubeProvider', true],
    ['Gone', true],
  ]);
  assert.deepEqual(reviewChanges(items, overrides), {
    include: ['HindiB', 'YoutubeProvider'],
    exclude: ['HindiA'],
  });
});

test('a group toggle overrides every item in it', () => {
  const [hindi] = groupReview(items, new Map());
  const next = setTicked(new Map(), hindi.items, false);
  assert.equal(isTicked(items[0], next), false);
  assert.equal(isTicked(items[1], next), false);
  assert.equal(isTicked(items[2], next), true, 'other languages untouched');
});

test('the summary counts ticks and names languages that have one', () => {
  const summary = reviewSummary(groupReview(items, new Map()));
  assert.equal(summary.count, 3);
  assert.equal(summary.languages, 'Hindi, Tamil, Multilingual');
  assert.equal(reviewSummary([]).count, 0, 'empty plan');
});

const names = (list: readonly RegionalPreviewExtension[]) => list.map((one) => one.internalName);

test('the list narrows by name, language, repository and tick', () => {
  const list = [...items, item('Dubbed', { repositoryName: 'Dub Repo', selected: false })];
  const ticks = new Map([['TamilA', false]]);
  const narrow = (change: object) => names(narrowReview(list, ticks, { ...NO_FILTER, ...change }));
  assert.deepEqual(narrow({ text: ' TAMIL ' }), ['TamilA']);
  assert.deepEqual(narrow({ text: 'hindi' }), ['HindiA', 'HindiB', 'Dubbed'], 'by its language too');
  assert.deepEqual(narrow({ repository: 'Dub Repo' }), ['Dubbed']);
  assert.deepEqual(narrow({ show: 'selected' }), ['HindiA', 'Multi']);
  assert.deepEqual(narrow({ show: 'not-selected', text: 'tamil' }), ['TamilA'], 'what the viewer unticked');
  assert.equal(narrow({}).length, list.length);
});

test('select all changes what is shown, and never a video platform', () => {
  const shown = narrowReview(items, new Map(), { ...NO_FILTER, show: 'not-selected' });
  assert.deepEqual(names(shown), ['HindiB', 'YoutubeProvider']);
  const kept = new Map([['TamilA', false]]);
  assert.deepEqual([...setTicked(kept, selectable(shown), true)], [['TamilA', false], ['HindiB', true]]);
});
