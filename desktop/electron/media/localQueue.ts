/**
 * Expands any mix of local media files, folders, and playlists (`.m3u`, `.m3u8`,
 * `.pls`, `.xspf`, `.asx`, `.cue`) into an ordered, naturally sorted playback
 * queue without scanning subtitles up front.
 *
 * Pure filesystem traversal with explicit depth and item caps so dropping a
 * large folder stays fast and bounded.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderDrm } from '../../src/types/api.ts';
import { isPlayableFile, isPlaylistFile } from '../../src/utils/mediaContainers.ts';
import { parsePlaylist } from './playlistParser.ts';

export interface LocalMediaItem {
  /** Absolute local path or remote URL (for playlist entries pointing at streams). */
  target: string;
  isRemote: boolean;
  title: string;
  artist?: string;
  startSeconds?: number;
  headers?: Record<string, string>;
  drm?: ProviderDrm;
}

export interface LocalMediaQueue {
  /** Human-readable name for the queue (playlist title, folder name, or first file). */
  label: string;
  items: LocalMediaItem[];
  /** True when the input exceeded the item cap and was truncated. */
  truncated: boolean;
}

export interface ExpandLocalOptions {
  maxDepth?: number;
  maxItems?: number;
  maxPlaylistBytes?: number;
}

const DEFAULT_MAX_DEPTH = 4;
const DEFAULT_MAX_ITEMS = 500;
const DEFAULT_MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
const REMOTE_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

const naturalSort = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function fileTitle(filePath: string): string {
  const base = path.basename(filePath);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function remoteTitle(url: string): string {
  try {
    const parsed = new URL(url);
    const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() ?? '');
    if (segment) {
      const dot = segment.lastIndexOf('.');
      return dot > 0 ? segment.slice(0, dot) : segment;
    }
    return parsed.hostname || url;
  } catch {
    return url;
  }
}

async function expandPlaylistFile(
  filePath: string,
  maxPlaylistBytes: number
): Promise<{ title?: string; items: LocalMediaItem[] } | null> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size > maxPlaylistBytes) return null;

  let content: string;
  try {
    content = await fs.promises.readFile(filePath, 'utf8');
  } catch {
    return null;
  }

  const parsed = parsePlaylist(content, filePath);
  if (parsed.kind === 'manifest') {
    // Genuine HLS/DASH manifest: keep intact for the adaptive playback engine.
    return {
      title: fileTitle(filePath),
      items: [{ target: filePath, isRemote: false, title: fileTitle(filePath) }],
    };
  }

  const items: LocalMediaItem[] = [];
  for (const entry of parsed.entries) {
    const isRemote = REMOTE_SCHEME.test(entry.target);
    if (!isRemote && !fs.existsSync(entry.target)) continue;
    const baseTitle = entry.title?.trim() || (isRemote ? remoteTitle(entry.target) : fileTitle(entry.target));
    const displayTitle = entry.artist?.trim() && !baseTitle.includes(entry.artist.trim())
      ? `${entry.artist.trim()} — ${baseTitle}`
      : baseTitle;
    items.push({
      target: entry.target,
      isRemote,
      title: displayTitle,
      artist: entry.artist,
      startSeconds: entry.startSeconds,
      headers: entry.headers,
      drm: entry.drm,
    });
  }
  return { title: parsed.title || fileTitle(filePath), items };
}

async function collectFromDirectory(
  dirPath: string,
  depth: number,
  maxDepth: number,
  maxItems: number,
  out: LocalMediaItem[],
  seen: Set<string>,
  state: { truncated: boolean }
): Promise<void> {
  if (depth > maxDepth || out.length >= maxItems) {
    if (out.length >= maxItems) state.truncated = true;
    return;
  }
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  // Sort files before subdirectories at each level, both in natural alphanumeric order.
  const files: fs.Dirent[] = [];
  const dirs: fs.Dirent[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) dirs.push(entry);
    else if (entry.isFile()) files.push(entry);
  }
  files.sort((a, b) => naturalSort.compare(a.name, b.name));
  dirs.sort((a, b) => naturalSort.compare(a.name, b.name));

  for (const file of files) {
    if (out.length >= maxItems) {
      state.truncated = true;
      return;
    }
    const full = path.join(dirPath, file.name);
    // Avoid auto-expanding playlists inside a folder scan so files in the same
    // folder are not played twice; direct playlist selection expands them explicitly.
    if (isPlayableFile(full) && !isPlaylistFile(full)) {
      const key = `${full}@`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ target: full, isRemote: false, title: fileTitle(full) });
      }
    }
  }

  for (const dir of dirs) {
    if (out.length >= maxItems) {
      state.truncated = true;
      return;
    }
    await collectFromDirectory(path.join(dirPath, dir.name), depth + 1, maxDepth, maxItems, out, seen, state);
  }
}

export async function expandLocalMediaTargets(
  rawPaths: readonly string[],
  options: ExpandLocalOptions = {}
): Promise<LocalMediaQueue> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const maxPlaylistBytes = options.maxPlaylistBytes ?? DEFAULT_MAX_PLAYLIST_BYTES;

  const items: LocalMediaItem[] = [];
  const seen = new Set<string>();
  const state = { truncated: false };
  let label = '';

  const pushItem = (item: LocalMediaItem) => {
    if (items.length >= maxItems) {
      state.truncated = true;
      return;
    }
    const key = `${item.target}@${item.startSeconds ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  for (const raw of rawPaths) {
    if (!raw || items.length >= maxItems) {
      if (items.length >= maxItems) state.truncated = true;
      break;
    }
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(raw);
    } catch {
      continue;
    }

    if (stat.isDirectory()) {
      if (!label) label = path.basename(raw) || raw;
      await collectFromDirectory(raw, 0, maxDepth, maxItems, items, seen, state);
      continue;
    }

    if (!stat.isFile()) continue;

    if (isPlaylistFile(raw)) {
      const expanded = await expandPlaylistFile(raw, maxPlaylistBytes);
      if (expanded) {
        if (!label && expanded.title) label = expanded.title;
        for (const item of expanded.items) pushItem(item);
      }
      continue;
    }

    if (isPlayableFile(raw)) {
      if (!label) label = fileTitle(raw);
      pushItem({ target: raw, isRemote: false, title: fileTitle(raw) });
    }
  }

  if (!label) {
    label = items[0]?.title ?? 'Local playlist';
  }

  return { label, items, truncated: state.truncated };
}
