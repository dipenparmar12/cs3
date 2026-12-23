import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainJobFailure } from './jobFailure.ts';

test('a failed install or update is explained as what it is, never as a stream', () => {
  const table: Array<[string, RegExp]> = [
    ['HTTP 404 for https://example.test/a.cs3', /a file that is not there/],
    ['HTTP 429', /refusing downloads/],
    ['HTTP 503 Service Unavailable', /not working just now/],
    ['SHA-256 mismatch — example.test did not match the hash example.test published for it. Install aborted.', /not the one its repository describes/],
    ["EPERM: operation not permitted, rename 'a.tmp' -> 'a.cs3'", /still in use/],
    ['ENOSPC: no space left on device', /disk is full/],
    ['Could not reach the host (ENOTFOUND)', /Check the connection/],
    ['The request timed out.', /Check the connection/],
    ['Anime v4 does not load (HTTP 404); v3 has been restored.', /The one you had is back/],
    ['Anime v4 does not load (x); no previous version backup was available to restore.', /does not run here\.$/],
  ];
  for (const [message, expected] of table) assert.match(plainJobFailure(message), expected, message);
});

test('anything else is shown as written, and nothing at all still says something', () => {
  assert.equal(plainJobFailure('Plugin has no download URL.'), 'Plugin has no download URL.');
  assert.ok(plainJobFailure(undefined).length > 0);
  // A port or a version is not a status code.
  assert.equal(plainJobFailure('Version 4040 is older than the one installed.'), 'Version 4040 is older than the one installed.');
});
