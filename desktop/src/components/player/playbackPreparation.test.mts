import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PlaybackStreamResponse } from '../../types/media.ts';
import { PlaybackPreparation } from './playbackPreparation.ts';

test('replacing a request discards and closes a late conversion even when cancellation reached main too late', async () => {
  const preparation = new PlaybackPreparation();
  const requests: string[] = [], cancelled: string[] = [], closed: string[] = [];
  let finish!: (value: PlaybackStreamResponse) => void;
  const first = new Promise<PlaybackStreamResponse>(resolve => { finish = resolve; });
  const api = {
    async preparePlaybackStream(_request: unknown, id?: string) {
      requests.push(id!);
      return requests.length === 1 ? first : { ok: true, sessionId: 'current' } as PlaybackStreamResponse;
    },
    async cancelMediaPreparation(id: string) { cancelled.push(id); },
    async closePlaybackStream(id: string) { closed.push(id); },
  };
  preparation.cancel();
  const old = preparation.start(api, { url: 'first' });
  const current = await preparation.start(api, { url: 'second' });
  assert.equal(current?.sessionId, 'current');
  assert.notEqual(requests[0], requests[1]);
  assert.deepEqual(cancelled, [requests[0]]);
  finish({ sessionId: 'late' } as PlaybackStreamResponse);
  assert.equal(await old, undefined);
  preparation.cancel();
  assert.deepEqual(closed, ['late']);
  assert.equal(cancelled.length, 1);
});
