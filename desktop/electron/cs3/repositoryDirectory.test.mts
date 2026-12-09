import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directoryAddresses, RepositoryDirectory } from './repositoryDirectory.ts';

test('validates both directory document shapes and collapses raw GitHub aliases', () => {
  const address = 'https://raw.githubusercontent.com/owner/repo/main/repo.json';
  assert.deepEqual(directoryAddresses([
    address, { url: address.replace('/main/', '/refs/heads/main/'), verified: true },
    'http://repo.test', 'https://user:pass@repo.test', {}, null,
  ]), [address]);
  assert.deepEqual(directoryAddresses([]), []);
});

test('concurrent requests share a fetch and an unavailable first load stays retryable', async () => {
  const directory = new RepositoryDirectory();
  let sends = 0;
  const address = 'https://repo.test/repo.json';
  const fetchIndex = async () => {
    sends++;
    return sends === 1 ? new Response(null, { status: 503 }) : Response.json([address]);
  };
  assert.deepEqual(await Promise.all([directory.read(fetchIndex), directory.read(fetchIndex)]), [
    { addresses: [], stale: true }, { addresses: [], stale: true },
  ]);
  assert.deepEqual(await directory.read(fetchIndex), { addresses: [address], stale: false });
  assert.deepEqual(await directory.read(fetchIndex), { addresses: [address], stale: false });
  assert.equal(sends, 2);
});
