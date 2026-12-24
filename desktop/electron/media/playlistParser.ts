/**
 * Parses playlist files (`.m3u`, `.m3u8`, `.pls`, `.xspf`, `.asx`, `.cue`)
 * into playable entries, while leaving genuine HLS/DASH streaming manifests
 * alone so the adaptive engines (`hls.js`, Shaka, mpv) open them untouched.
 */
import path from 'node:path';
import type { ProviderDrm } from '../../src/types/api.ts';

export interface PlaylistEntry {
  /** Absolute local path or remote URL. */
  target: string;
  title?: string;
  artist?: string;
  posterUrl?: string;
  durationSeconds?: number;
  startSeconds?: number;
  headers?: Record<string, string>;
  drm?: ProviderDrm;
}

export type ParsedPlaylist =
  | { kind: 'manifest' }
  | { kind: 'playlist'; title?: string; entries: PlaylistEntry[] };

const HLS_MANIFEST_TAGS = /^#EXT-X-(?:TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE|PART-INF|MAP|KEY|ENCRYPTED)\b/im;

function isRemoteUrl(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(target);
}

function resolveEntryTarget(raw: string, baseDir?: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const pathname = decodeURIComponent(parsed.pathname);
      return /^\/[a-z]:/i.test(pathname) ? pathname.slice(1) : pathname;
    } catch {
      return trimmed;
    }
  }
  if (isRemoteUrl(trimmed) || !baseDir || path.isAbsolute(trimmed)) return trimmed;
  return path.resolve(baseDir, trimmed);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function parseKodiDrm(licenseType: string, licenseKey: string): ProviderDrm | undefined {
  const kind = licenseType.trim().toLowerCase();
  const key = licenseKey.trim();
  if (!kind || !key) return undefined;

  if (kind.includes('clearkey')) {
    // Either JSON `{"keys":[...]}` / `{"kid":"key"}` or Kodi's `kid:key` pairs (comma-separated).
    if (key.startsWith('{')) {
      try {
        const parsed = JSON.parse(key) as Record<string, unknown>;
        if (Array.isArray(parsed.keys)) {
          const keys: Record<string, string> = {};
          for (const item of parsed.keys) {
            if (item && typeof item === 'object') {
              const kid = (item as Record<string, unknown>).kid;
              const k = (item as Record<string, unknown>).k;
              if (typeof kid === 'string' && typeof k === 'string') keys[kid] = k;
            }
          }
          if (Object.keys(keys).length > 0) {
            const first = Object.entries(keys)[0];
            return { scheme: 'clearkey', kid: first[0], key: first[1], clearKeys: keys };
          }
        }
        const direct: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') direct[k] = v;
        }
        if (Object.keys(direct).length > 0) {
          const first = Object.entries(direct)[0];
          return { scheme: 'clearkey', kid: first[0], key: first[1], clearKeys: direct };
        }
      } catch {
        // Fall through to URL or colon-pair check.
      }
    }
    if (/^https?:\/\//i.test(key)) {
      return { scheme: 'clearkey', licenseUrl: key.split('|')[0] };
    }
    const pairs: Record<string, string> = {};
    for (const pair of key.split(',')) {
      const [kid, secret] = pair.trim().split(':');
      if (kid && secret) pairs[kid.trim()] = secret.trim();
    }
    if (Object.keys(pairs).length > 0) {
      const first = Object.entries(pairs)[0];
      return { scheme: 'clearkey', kid: first[0], key: first[1], clearKeys: pairs };
    }
    return undefined;
  }

  // Kodi writes `https://license.server|Header=Val&Header2=Val2|R{SSM}|`.
  const [urlPart, headerPart] = key.split('|');
  if (!urlPart || !/^https?:\/\//i.test(urlPart)) return undefined;
  const keyRequestParameters: Record<string, string> = {};
  if (headerPart && !headerPart.startsWith('R{')) {
    for (const field of headerPart.split('&')) {
      const eq = field.indexOf('=');
      if (eq > 0) {
        keyRequestParameters[decodeURIComponent(field.slice(0, eq).trim())] =
          decodeURIComponent(field.slice(eq + 1).trim());
      }
    }
  }
  const scheme = kind.includes('widevine')
    ? 'widevine'
    : kind.includes('playready')
      ? 'playready'
      : undefined;
  if (!scheme) return undefined;
  return {
    scheme,
    licenseUrl: urlPart.trim(),
    ...(Object.keys(keyRequestParameters).length > 0 ? { keyRequestParameters } : {}),
  };
}

function parseM3u(text: string, baseDir?: string): ParsedPlaylist {
  if (HLS_MANIFEST_TAGS.test(text)) return { kind: 'manifest' };

  const entries: PlaylistEntry[] = [];
  let playlistTitle: string | undefined;
  let pendingTitle: string | undefined;
  let pendingPoster: string | undefined;
  let pendingDuration: number | undefined;
  let pendingHeaders: Record<string, string> = {};
  let pendingLicenseType = '';
  let pendingLicenseKey = '';

  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#PLAYLIST:')) {
      playlistTitle = line.slice('#PLAYLIST:'.length).trim() || undefined;
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const rest = line.slice('#EXTINF:'.length);
      const comma = rest.indexOf(',');
      const meta = comma >= 0 ? rest.slice(0, comma) : rest;
      const title = comma >= 0 ? rest.slice(comma + 1).trim() : '';
      const durMatch = /^\s*(-?\d+(?:\.\d+)?)/.exec(meta);
      if (durMatch) {
        const dur = Number(durMatch[1]);
        if (Number.isFinite(dur) && dur > 0) pendingDuration = dur;
      }
      const logoMatch = /tvg-logo="([^"]+)"/i.exec(meta);
      if (logoMatch) pendingPoster = logoMatch[1];
      if (title) pendingTitle = title;
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length);
      const eq = opt.indexOf('=');
      if (eq > 0) {
        const key = opt.slice(0, eq).trim().toLowerCase();
        const val = opt.slice(eq + 1).trim();
        if (val) {
          if (key === 'http-referrer' || key === 'http-referer') pendingHeaders.Referer = val;
          else if (key === 'http-user-agent') pendingHeaders['User-Agent'] = val;
          else if (key === 'http-origin') pendingHeaders.Origin = val;
          else if (key === 'http-cookie') pendingHeaders.Cookie = val;
        }
      }
      continue;
    }

    if (line.startsWith('#KODIPROP:')) {
      const prop = line.slice('#KODIPROP:'.length);
      const eq = prop.indexOf('=');
      if (eq > 0) {
        const key = prop.slice(0, eq).trim().toLowerCase();
        const val = prop.slice(eq + 1).trim();
        if (key.endsWith('license_type')) pendingLicenseType = val;
        else if (key.endsWith('license_key')) pendingLicenseKey = val;
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    // Inline Kodi/VLC pipe headers: `https://stream/live.m3u8|Referer=https://site&User-Agent=Mozilla`
    let rawTarget = line;
    if (isRemoteUrl(line) && line.includes('|')) {
      const pipe = line.indexOf('|');
      rawTarget = line.slice(0, pipe);
      const tail = line.slice(pipe + 1);
      for (const pair of tail.split('&')) {
        const eq = pair.indexOf('=');
        if (eq > 0) {
          const k = decodeURIComponent(pair.slice(0, eq).trim());
          const v = decodeURIComponent(pair.slice(eq + 1).trim());
          if (k && v) pendingHeaders[k] = v;
        }
      }
    }

    const target = resolveEntryTarget(rawTarget, baseDir);
    if (target) {
      const drm = parseKodiDrm(pendingLicenseType, pendingLicenseKey);
      entries.push({
        target,
        ...(pendingTitle ? { title: pendingTitle } : {}),
        ...(pendingPoster ? { posterUrl: pendingPoster } : {}),
        ...(pendingDuration ? { durationSeconds: pendingDuration } : {}),
        ...(Object.keys(pendingHeaders).length > 0 ? { headers: pendingHeaders } : {}),
        ...(drm ? { drm } : {}),
      });
    }

    pendingTitle = undefined;
    pendingPoster = undefined;
    pendingDuration = undefined;
    pendingHeaders = {};
    pendingLicenseType = '';
    pendingLicenseKey = '';
  }

  return { kind: 'playlist', ...(playlistTitle ? { title: playlistTitle } : {}), entries };
}

function parsePls(text: string, baseDir?: string): ParsedPlaylist {
  const files = new Map<number, string>();
  const titles = new Map<number, string>();
  const lengths = new Map<number, number>();

  for (const rawLine of text.split(/\r?\n/)) {
    const match = /^(File|Title|Length)(\d+)\s*=\s*(.+)$/i.exec(rawLine.trim());
    if (!match) continue;
    const [, kind, idxStr, value] = match;
    const idx = Number(idxStr);
    const key = kind.toLowerCase();
    if (key === 'file') files.set(idx, value.trim());
    else if (key === 'title') titles.set(idx, value.trim());
    else if (key === 'length') {
      const len = Number(value.trim());
      if (Number.isFinite(len) && len > 0) lengths.set(idx, len);
    }
  }

  const entries: PlaylistEntry[] = [...files.keys()]
    .sort((a, b) => a - b)
    .map((idx) => {
      const target = resolveEntryTarget(files.get(idx) ?? '', baseDir);
      const title = titles.get(idx);
      const durationSeconds = lengths.get(idx);
      return {
        target,
        ...(title ? { title } : {}),
        ...(durationSeconds ? { durationSeconds } : {}),
      };
    })
    .filter((entry) => Boolean(entry.target));

  return { kind: 'playlist', entries };
}

function parseXspf(text: string, baseDir?: string): ParsedPlaylist {
  const entries: PlaylistEntry[] = [];
  const playlistTitleMatch = /<playlist\b[\s\S]*?<title>([\s\S]*?)<\/title>/i.exec(text);
  const trackRegex = /<track\b[^>]*>([\s\S]*?)<\/track>/gi;
  let match: RegExpExecArray | null;
  while ((match = trackRegex.exec(text)) !== null) {
    const block = match[1];
    const loc = /<location>([\s\S]*?)<\/location>/i.exec(block)?.[1];
    if (!loc) continue;
    const target = resolveEntryTarget(decodeXmlEntities(loc), baseDir);
    if (!target) continue;
    const title = /<title>([\s\S]*?)<\/title>/i.exec(block)?.[1];
    const creator = /<creator>([\s\S]*?)<\/creator>/i.exec(block)?.[1];
    const image = /<image>([\s\S]*?)<\/image>/i.exec(block)?.[1];
    const durationMs = Number(/<duration>(\d+)<\/duration>/i.exec(block)?.[1] ?? NaN);
    entries.push({
      target,
      ...(title ? { title: decodeXmlEntities(title.trim()) } : {}),
      ...(creator ? { artist: decodeXmlEntities(creator.trim()) } : {}),
      ...(image ? { posterUrl: decodeXmlEntities(image.trim()) } : {}),
      ...(Number.isFinite(durationMs) && durationMs > 0
        ? { durationSeconds: Math.round(durationMs / 1000) }
        : {}),
    });
  }
  const topTitle = playlistTitleMatch && !/<track\b[\s\S]*<title>/i.test(text.slice(0, playlistTitleMatch.index))
    ? decodeXmlEntities(playlistTitleMatch[1].trim())
    : undefined;
  return { kind: 'playlist', ...(topTitle ? { title: topTitle } : {}), entries };
}

function parseAsx(text: string, baseDir?: string): ParsedPlaylist {
  const entries: PlaylistEntry[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(text)) !== null) {
    const block = match[1];
    const href = /<ref\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i.exec(block)?.[1];
    if (!href) continue;
    const target = resolveEntryTarget(decodeXmlEntities(href), baseDir);
    if (!target) continue;
    const title = /<title>([\s\S]*?)<\/title>/i.exec(block)?.[1];
    const author = /<author>([\s\S]*?)<\/author>/i.exec(block)?.[1];
    entries.push({
      target,
      ...(title ? { title: decodeXmlEntities(title.trim()) } : {}),
      ...(author ? { artist: decodeXmlEntities(author.trim()) } : {}),
    });
  }
  return { kind: 'playlist', entries };
}

/** CUE index timestamps are `mm:ss:ff` where 75 Red Book CD frames equal 1 second. */
function cueIndexToSeconds(stamp: string): number | undefined {
  const match = /^(\d+):(\d{2}):(\d{2})$/.exec(stamp.trim());
  if (!match) return undefined;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const frames = Number(match[3]);
  return minutes * 60 + seconds + frames / 75;
}

function unquoteCue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseCue(text: string, baseDir?: string): ParsedPlaylist {
  let albumTitle: string | undefined;
  let albumPerformer: string | undefined;
  let currentFile = '';

  interface CueTrack {
    file: string;
    title?: string;
    artist?: string;
    startSeconds?: number;
  }
  const tracks: CueTrack[] = [];
  let active: CueTrack | null = null;

  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const fileMatch = /^FILE\s+("[^"]+"|\S+)/i.exec(line);
    if (fileMatch) {
      currentFile = resolveEntryTarget(unquoteCue(fileMatch[1]), baseDir);
      continue;
    }

    if (/^TRACK\s+\d+\s+AUDIO\b/i.test(line)) {
      active = { file: currentFile };
      tracks.push(active);
      continue;
    }

    const titleMatch = /^TITLE\s+(.+)$/i.exec(line);
    if (titleMatch) {
      const value = unquoteCue(titleMatch[1]);
      if (active) active.title = value;
      else albumTitle = value;
      continue;
    }

    const perfMatch = /^PERFORMER\s+(.+)$/i.exec(line);
    if (perfMatch) {
      const value = unquoteCue(perfMatch[1]);
      if (active) active.artist = value;
      else albumPerformer = value;
      continue;
    }

    const indexMatch = /^INDEX\s+01\s+(\d+:\d{2}:\d{2})\b/i.exec(line);
    if (indexMatch && active) {
      active.startSeconds = cueIndexToSeconds(indexMatch[1]);
    }
  }

  const entries: PlaylistEntry[] = tracks
    .filter((track) => Boolean(track.file))
    .map((track, i, list) => {
      const next = list[i + 1];
      const durationSeconds =
        next && next.file === track.file && next.startSeconds !== undefined && track.startSeconds !== undefined
          ? Math.max(0, next.startSeconds - track.startSeconds)
          : undefined;
      const artist = track.artist ?? albumPerformer;
      return {
        target: track.file,
        ...(track.title ? { title: track.title } : {}),
        ...(artist ? { artist } : {}),
        ...(track.startSeconds !== undefined ? { startSeconds: track.startSeconds } : {}),
        ...(durationSeconds ? { durationSeconds } : {}),
      };
    });

  return { kind: 'playlist', ...(albumTitle ? { title: albumTitle } : {}), entries };
}

/**
 * Decides from the body first and extension second: an `.m3u8` file on disk
 * can be an HLS media playlist (`#EXT-X-TARGETDURATION`) or an IPTV channel
 * list (`#EXTINF`), and only the body knows which.
 */
export function parsePlaylist(content: string, filePath?: string): ParsedPlaylist {
  const head = content.replace(/^\uFEFF/, '').trimStart().slice(0, 4096);
  const baseDir = filePath ? path.dirname(filePath) : undefined;
  const ext = filePath ? path.extname(filePath).slice(1).toLowerCase() : '';

  if (/^(?:<\?xml[^>]*>\s*)?<MPD\b/i.test(head) || ext === 'mpd') {
    return { kind: 'manifest' };
  }
  if (/^\[playlist\]/im.test(head) || ext === 'pls') {
    return parsePls(content, baseDir);
  }
  if (/<playlist\b[^>]*xmlns[^>]*xspf/i.test(head) || ext === 'xspf') {
    return parseXspf(content, baseDir);
  }
  if (/<asx\b/i.test(head) || ext === 'asx') {
    return parseAsx(content, baseDir);
  }
  if (/^(?:REM\b|PERFORMER\b|TITLE\b|FILE\s+.+\s+(?:WAVE|MP3|FLAC|AIFF|BINARY)\b)/im.test(head) || ext === 'cue') {
    return parseCue(content, baseDir);
  }
  return parseM3u(content, baseDir);
}
