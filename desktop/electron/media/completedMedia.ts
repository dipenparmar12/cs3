import { createHash } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import { DownloadState, type DownloadTask } from '../../src/types/download.ts';
import type { PlaybackStreamRequest, SourceCapabilityModel } from '../../src/types/media.ts';
import { isPrivateSession } from '../cs3/privacyMode.ts';
import { activeProfileId, currentProfileId, runAsProfile } from '../profiles/profileContext.ts';
import { sniff } from '../cs3/audit/sourceSniff.ts';
import { matroskaType } from './matroska.ts';
import { audioContainer } from './audioContainer.ts';

/** Scoped to the live queue. A restored task or renderer-supplied path is never evidence. */
export interface Receipt {
  key: string;
  file: string;
  revision: string;
  at: number;
  allowed: () => boolean;
}

export type DownloadSource = Pick<PlaybackStreamRequest, 'url' | 'provider' | 'headers'>;

function sourceKey(source: DownloadSource, profile: string, referer?: string): string | undefined {
  if (!/^https?:\/\//i.test(source.url) || !URL.canParse(source.url) || !source.provider) return;
  const headers = new Map<string, string>();
  for (const [name, value] of Object.entries(source.headers ?? {})) {
    const key = name.toLowerCase();
    if (headers.has(key) || typeof value !== 'string' || /[\r\n\0]/.test(name + value)) return;
    headers.set(key, value);
  }
  // A downloader-only referrer cannot establish request equivalence.
  if (referer && headers.get('referer') !== referer) return;
  return createHash('sha256').update(JSON.stringify([
    profile, source.provider, source.url, [...headers].sort(),
  ])).digest('hex');
}

export function fileRevision(stat: Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join('/');
}

export class CompletedMedia {
  private receipts = new WeakMap<DownloadTask, Receipt>();
  private queue: ReadonlyMap<string, DownloadTask>;

  constructor(queue: ReadonlyMap<string, DownloadTask>) {
    this.queue = queue;
  }

  remember(task: DownloadTask, stat: Stats, reportedBytes: number): void {
    this.receipts.delete(task);
    if (!task.profileId || task.isPrivate || task.skipMediaRecovery || runAsProfile(task.profileId, isPrivateSession) ||
        task.state !== DownloadState.Completed ||
        task.link.drm || task.link.playlist?.length || task.link.isM3u8 || task.link.isDash ||
        !stat.isFile() || !stat.size || stat.size !== reportedBytes) return;
    const key = sourceKey({ url: task.link.url, headers: task.headers, provider: task.providerName },
      task.profileId, task.link.referer);
    if (!key) return;
    const file = task.targetFilePath;
    const profile = task.profileId;
    const receipt: Receipt = {
      key, file, revision: fileRevision(stat), at: Date.now(),
      allowed: () => activeProfileId() === profile && !runAsProfile(profile, isPrivateSession) &&
        task.profileId === profile && !task.isPrivate && task.state === DownloadState.Completed &&
        task.targetFilePath === file && this.queue.get(task.id) === task && this.receipts.get(task) === receipt,
    };
    this.receipts.set(task, receipt);
  }

  find(source: DownloadSource): Receipt | undefined {
    if (isPrivateSession() || currentProfileId() !== activeProfileId()) return;
    const key = sourceKey(source, currentProfileId());
    if (!key) return;
    for (const task of this.queue.values()) {
      const receipt = this.receipts.get(task);
      if (receipt?.key === key && receipt.allowed() && Date.now() - receipt.at < 30 * 60_000) return receipt;
    }
  }
}

export function recoveryReason(request: PlaybackStreamRequest, model: SourceCapabilityModel) {
  if (request.drm || request.isDash || request.isM3u8 || model.requiresEmeDecryption ||
      model.drm.type !== 'none' || model.transport !== 'progressive') return;
  const failure = model.failure;
  if (failure) {
    if (failure.kind) return;
    if (failure.status === 416) return 'range';
    if ([408, 500, 502, 503, 504].includes(failure.status ?? 0)) return 'transport';
    return;
  }
  if (request.force && model.inspectionStatus === 'inspected' && !model.supportsRangeRequests) return 'range';
}

// Only built-in handlers may supply a demuxer or MIME type. No provider or file
// metadata becomes an ffprobe argument.
const formats = {
  mp4: { demuxer: 'mov', mime: 'video/mp4' },
  matroska: { demuxer: 'matroska', mime: 'video/x-matroska' },
  webm: { demuxer: 'matroska', mime: 'video/webm' },
  flac: { demuxer: 'flac', mime: 'audio/flac' },
  ogg: { demuxer: 'ogg', mime: 'audio/ogg' },
  mp3: { demuxer: 'mp3', mime: 'audio/mpeg' },
  wav: { demuxer: 'wav', mime: 'audio/wav' },
} as const;
export type CompletedFormat = typeof formats[keyof typeof formats];

/**
 * Accept self-contained files only. Skip the MP4 payload by box length,
 * including a multi-GB mdat before a tail index. No manifest or playlist parser
 * ever sees the download. Reject uncertain protection before calling ffprobe,
 * which can report valid-looking tracks for encrypted samples.
 */
export async function completedContainer(receipt: Receipt): Promise<CompletedFormat | null> {
  const file = await fs.open(receipt.file, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || fileRevision(stat) !== receipt.revision) return null;
    for (const suffix of ['.part', '.aria2']) {
      try { await fs.stat(receipt.file + suffix); return null; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
    }
    const head = Buffer.alloc(16);
    if ((await file.read(head, 0, head.length, 0)).bytesRead !== head.length) return null;
    const { kind } = sniff(head);
    if (kind === 'mkv') {
      const prefix = Buffer.alloc(Math.min(stat.size, 2 * 1024 * 1024));
      head.copy(prefix);
      const read = await file.read(prefix, head.length, prefix.length - head.length, head.length);
      const type = matroskaType(prefix.subarray(0, head.length + read.bytesRead), stat.size);
      return type ? formats[type] : null;
    }
    if (kind !== 'mp4') {
      const prefix = Buffer.alloc(Math.min(stat.size, 64 * 1024));
      head.copy(prefix);
      const read = await file.read(prefix, head.length, prefix.length - head.length, head.length);
      const type = audioContainer(prefix.subarray(0, head.length + read.bytesRead), stat.size);
      return type ? formats[type] : null;
    }
    let offset = 0, index = false, payload = false;
    for (let count = 0; offset < stat.size && count < 64; count++) {
      if ((await file.read(head, 0, 8, offset)).bytesRead !== 8) return null;
      let size = head.readUInt32BE();
      const type = head.toString('latin1', 4, 8);
      const header = size === 1 ? 16 : 8;
      if (header === 16) {
        if ((await file.read(head, 8, 8, offset + 8)).bytesRead !== 8) return null;
        size = Number(head.readBigUInt64BE(8));
      }
      if (size < header || size > stat.size - offset) return null;
      if (!offset && type !== 'ftyp') return null;
      if (type === 'moov') {
        if (index || size > 2 * 1024 * 1024 - 1040) return null;
        const body = Buffer.alloc(size - header);
        if ((await file.read(body, 0, body.length, offset + header)).bytesRead !== body.length) return null;
        const boxes = body.toString('latin1');
        if (!boxes.includes('trak') || !boxes.includes('stsd') ||
            /pssh|sinf|tenc|senc|encv|enca|drms|drmi|mvex|uuid|schm|cenc|cbcs/.test(boxes)) return null;
        index = true;
      } else if (type === 'mdat') {
        payload ||= size > header;
      } else if (!['ftyp', 'free', 'skip', 'wide'].includes(type)) return null;
      offset += size;
    }
    return offset === stat.size && index && payload ? formats.mp4 : null;
  } finally {
    await file.close();
  }
}
