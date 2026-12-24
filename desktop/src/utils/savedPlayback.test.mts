import assert from 'node:assert/strict';
import type { Bookmark } from '../../electron/cs3/bookmarkStore.ts';
import type { SavedPlayback } from '../types/library.ts';
import { savedPlaybackTarget, savedSourceName } from './savedPlayback.ts';

const previous: SavedPlayback = {
  savedAt: 100,
  season: 2,
  episode: 3,
  episodeTitle: 'Three',
  positionSeconds: 40,
  preferences: { audioLanguage: 'fr', subtitleLanguage: 'es' },
  source: { providerName: 'Old', title: 'Old cut', resolution: 720 } as SavedPlayback['source'],
};
const page = {
  mediaUrl: 'cs3ext://A/work',
  title: 'Work',
  origin: { provider: 'A' },
  playback: { savedAt: 500, positionSeconds: 200 },
  previousPlaybacks: [previous],
} as Bookmark;
const target = savedPlaybackTarget(page, previous);
assert.equal(target.mediaUrl, page.mediaUrl);
assert.equal(target.episodeTitle, previous.episodeTitle);
assert.equal(target.resumeAt, 40);
assert.equal(target.preferSource, previous.source);
assert.equal(target.preferences, previous.preferences);
assert.equal(target.provenance?.provider, 'Old');
assert.equal(savedSourceName(previous), 'S2·E3 Old · 720p · fr');
const empty = { savedAt: 500 };
assert.equal(savedSourceName(empty), 'Saved source');
assert.equal(savedPlaybackTarget(page, empty).resumeAt, 0);
assert.equal(savedPlaybackTarget(page, empty).preferSource, undefined);
