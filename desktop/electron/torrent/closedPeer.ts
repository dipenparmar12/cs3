/**
 * WebTorrent's own failure when a torrent is closed while one of its peers is
 * still in the encrypted handshake: the peer answers a torrent that is gone
 * (`peer.js` reads `this.swarm`, already null). It is thrown from a socket
 * callback, so no caller can catch it. The connection is dead either way.
 *
 * Recognised by the top frame, so a null of ours is never taken for it.
 */
export function isClosedTorrentPeerError(error: unknown): boolean {
  if (!(error instanceof TypeError) || !error.message.startsWith('Cannot read properties of null')) return false;
  const top = (error.stack ?? '').split('\n').find((line) => line.trimStart().startsWith('at ')) ?? '';
  return /webtorrent[\\/]lib[\\/]peer\.js/.test(top);
}
