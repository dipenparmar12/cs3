import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DownloadState } from '../../src/types/download.ts';
import { completedFileState } from './fileState.ts';

test('reconciles a deleted file and recovers a reconnected download folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs3-download-file-'));
  const library = join(root, 'library');
  const file = join(library, 'film.mp4');
  const offline = join(root, 'offline');
  try {
    await mkdir(library);
    assert.equal(await completedFileState(file, 10), DownloadState.Missing);
    await writeFile(file, Buffer.alloc(1));
    assert.equal(await completedFileState(file, 10), DownloadState.Unavailable);
    await writeFile(file, Buffer.alloc(10));
    assert.equal(await completedFileState(file, 10), DownloadState.Completed);
    await rename(library, offline);
    assert.equal(await completedFileState(file, 10), DownloadState.Unavailable);
    await rename(offline, library);
    assert.equal(await completedFileState(file, 10), DownloadState.Completed);
    await rm(file);
    assert.equal(await completedFileState(file, 10), DownloadState.Missing);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
