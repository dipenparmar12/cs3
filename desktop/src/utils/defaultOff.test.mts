import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  allowedExtensionKey,
  allowedProviderKey,
  defaultOffPlatform,
  extensionHeldOff,
  isDefaultOffExtension,
  isDefaultOffProvider,
  providerHeldOff,
  providerHeldOffIn,
} from './defaultOff.ts';

/**
 * Which extensions start off. Both directions are quiet failures: a video
 * platform left on answers every search with noise, and a film catalogue
 * caught by a loose pattern simply never shows up.
 */

test('video platforms in the live catalogue are off by default', () => {
  // Names as the repositories publish them (read 2026-12-19).
  for (const name of [
    'YoutubeProvider',
    'YouTube',
    'Youtube',
    'YouTubeDiziFilm',
    'YouTube Özel - Latte',
    'YoutubePlaylistsProvider',
    'SmartTube',
    'InvidiousProvider',
    'DailymotionProvider',
    'PeerTube',
    'TwitchProvider',
    'Twitch',
    'KickTR',
    'KICK Türkiye - Latte',
    'Internet Archive',
    'InternetArchiveProvider',
    'Archive.org',
  ]) {
    assert.ok(isDefaultOffProvider(name), name);
  }
});

test('film and series catalogues that only resemble one stay on', () => {
  for (const name of [
    'Kickassanime',
    'DoramasYTProvider',
    'T18',
    'Vilibazmio Archive',
    'BilibiliProvider',
    'PlutoTV',
    'Netflix',
    'Kicker',
    '',
  ]) {
    assert.equal(isDefaultOffProvider(name), false, name);
  }
});

test('an extension matches by its internal name or its display name', () => {
  assert.ok(isDefaultOffExtension({ internalName: 'YT', name: 'YouTube' }));
  assert.ok(isDefaultOffExtension({ internalName: 'DailymotionProvider', name: 'Daily' }));
  assert.equal(isDefaultOffExtension({ internalName: 'MovieBox', name: 'MovieBox' }), false);
  assert.equal(defaultOffPlatform(undefined, null), null, 'nothing named is nothing matched');
});

test('the viewer’s allowance lifts the default, per item', () => {
  const allowed = new Set([allowedExtensionKey('YoutubeProvider'), allowedProviderKey('Dailymotion')]);
  assert.equal(extensionHeldOff({ internalName: 'YoutubeProvider' }, allowed), false);
  assert.equal(extensionHeldOff({ internalName: 'DailymotionProvider' }, allowed), true);
  assert.equal(providerHeldOff('Dailymotion', allowed), false);
  assert.equal(providerHeldOff('YoutubePlaylists', allowed), true, 'allowing the extension is not allowing every name');
  assert.equal(extensionHeldOff({ internalName: 'MovieBox' }, new Set()), false);
});

test('a video-platform extension carries its own providers; an ordinary one is decided per provider', () => {
  const youtube = { internalName: 'YoutubeProvider', name: 'YouTube' };
  const mixed = { internalName: 'TurkPack', name: 'Turk Pack' };
  assert.equal(providerHeldOffIn(youtube, 'YoutubePlaylists', new Set()), true);
  assert.equal(
    providerHeldOffIn(youtube, 'YoutubePlaylists', new Set([allowedExtensionKey('YoutubeProvider')])),
    false,
    'allowing YouTube allows its playlist provider'
  );
  assert.equal(providerHeldOffIn(mixed, 'YouTube', new Set()), true);
  assert.equal(providerHeldOffIn(mixed, 'DiziBox', new Set()), false);
  assert.equal(providerHeldOffIn(mixed, 'YouTube', new Set([allowedProviderKey('YouTube')])), false);
});
