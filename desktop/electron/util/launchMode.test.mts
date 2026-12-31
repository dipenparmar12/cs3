import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyLaunchMode,
  isStandaloneMediaTarget,
  LaunchModeController,
} from './launchMode.ts';

describe('launchMode', () => {
  it('classifies vacuous, torrent, magnet, and share launches as streaming mode', () => {
    assert.equal(classifyLaunchMode([]), 'streaming');
    assert.equal(classifyLaunchMode(['magnet:?xt=urn:btih:abc']), 'streaming');
    assert.equal(classifyLaunchMode(['C:\\Downloads\\movie.torrent']), 'streaming');
    assert.equal(classifyLaunchMode(['cloudstream://share/abc']), 'streaming');
    assert.equal(classifyLaunchMode(['C:\\Movies\\film.mkv', 'C:\\Downloads\\a.torrent']), 'streaming');
  });

  it('classifies local media files, folders, and playlists as standalone-media mode', () => {
    assert.equal(classifyLaunchMode(['C:\\Movies\\film.mkv']), 'standalone-media');
    assert.equal(classifyLaunchMode(['C:\\Movies\\Season 1']), 'standalone-media');
    assert.equal(classifyLaunchMode(['C:\\Music\\a.flac', 'C:\\Music\\b.mp3']), 'standalone-media');
    assert.equal(classifyLaunchMode(['C:\\Playlists\\mix.m3u']), 'standalone-media');
    assert.equal(classifyLaunchMode(['C:\\Movies\\film.mkv'], true), 'streaming');
  });

  it('rejects empty strings in isStandaloneMediaTarget', () => {
    assert.equal(isStandaloneMediaTarget(''), false);
    assert.equal(isStandaloneMediaTarget('   '), false);
    assert.equal(isStandaloneMediaTarget('/media/clip.mp4'), true);
  });

  it('runs streaming activators immediately in streaming mode', () => {
    const ran: string[] = [];
    const controller = new LaunchModeController('streaming');
    assert.equal(controller.isStandalone, false);
    assert.equal(controller.streamingActivated, true);

    controller.registerStreamingActivator(() => ran.push('providers'));
    controller.registerStreamingActivator(() => ran.push('torrents'));
    assert.deepEqual(ran, ['providers', 'torrents']);
    assert.equal(controller.promoteToStreaming(), false);
  });

  it('defers streaming activators in standalone-media mode and runs them exactly once on promote', () => {
    const ran: string[] = [];
    const errors: unknown[] = [];
    const controller = new LaunchModeController('standalone-media', (err) => errors.push(err));
    assert.equal(controller.isStandalone, true);
    assert.equal(controller.streamingActivated, false);

    controller.registerStreamingActivator(() => ran.push('downloads'));
    controller.registerStreamingActivator(() => {
      ran.push('broken');
      throw new Error('boom');
    });
    controller.registerStreamingActivator(() => ran.push('providers'));

    assert.equal(ran.length, 0);
    assert.equal(controller.deferredCount, 3);

    assert.equal(controller.promoteToStreaming(), true);
    assert.equal(controller.isStandalone, false);
    assert.equal(controller.streamingActivated, true);
    assert.equal(controller.deferredCount, 0);
    assert.deepEqual(ran, ['downloads', 'broken', 'providers']);
    assert.equal(errors.length, 1);

    // Subsequent promotions are idempotent no-ops; newly registered activators run immediately.
    assert.equal(controller.promoteToStreaming(), false);
    controller.registerStreamingActivator(() => ran.push('late'));
    assert.deepEqual(ran, ['downloads', 'broken', 'providers', 'late']);
  });
});
