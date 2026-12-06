import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DownloadState } from '../../src/types/download.ts';

export async function completedFileState(file: string, expected: number) {
  try {
    const entry = await stat(file);
    return entry.isFile() && entry.size > 0 && (expected <= 0 || entry.size >= expected * 0.99)
      ? DownloadState.Completed : DownloadState.Unavailable;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      // A missing mount must recover when reconnected. Only offer a new
      // download when the directory itself is accessible.
      try { if ((await stat(dirname(file))).isDirectory()) return DownloadState.Missing; } catch {}
    }
    return DownloadState.Unavailable;
  }
}
