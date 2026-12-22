import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error WebTorrent ships no types for its own parts.
import Peer from 'webtorrent/lib/peer.js';
import { isClosedTorrentPeerError } from './closedPeer.ts';

const thrownBy = (fn: () => void): unknown => {
  try { fn(); } catch (error) { return error; }
  return undefined;
};

test('a handshake finishing after its torrent closed is recognised, from WebTorrent itself', () => {
  const error = thrownBy(() => Peer.prototype.handshake.call({ swarm: null }));
  assert.ok(error instanceof TypeError);
  assert.equal(isClosedTorrentPeerError(error), true);
});

test('the same null read in our own code still ends in the crash report', () => {
  const nothing = null as unknown as { dht: unknown };
  assert.equal(isClosedTorrentPeerError(thrownBy(() => nothing.dht)), false);
  assert.equal(isClosedTorrentPeerError(new Error('boom')), false);
});
