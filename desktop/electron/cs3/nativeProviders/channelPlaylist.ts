/** Reading a playlist of channels: M3U as IPTV lists use it, a bare list of addresses, and PLS. */
import { isStreamAddress } from '../../media/networkStream.ts';

export interface PlaylistEntry {
  name: string;
  url: string;
  logo?: string;
  groups: string[];
  language?: string;
  country?: string;
  /** What the programme guide calls this channel. */
  guideId?: string;
  headers?: Record<string, string>;
}

export interface ChannelPlaylist {
  name?: string;
  /** Address of its programme guide. */
  guide?: string;
  entries: PlaylistEntry[];
}

const attributes = (line: string): Record<string, string> =>
  Object.fromEntries([...line.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key!.toLowerCase(), value!.trim()]));

/** The part after the first comma that is not inside quotes. */
const titleOf = (line: string): string => {
  const bare = line.replace(/"[^"]*"/g, (quoted) => '_'.repeat(quoted.length));
  const comma = bare.indexOf(',');
  return comma < 0 ? '' : line.slice(comma + 1).trim();
};

/** The file or host an address ends in; never the whole of it, which may hold a password. */
export function nameOfAddress(url: string): string {
  try {
    const { hostname, pathname } = new URL(url);
    const last = decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '');
    return [hostname, last].filter(Boolean).join(' / ');
  } catch {
    return 'Stream';
  }
}

/** Players let an address carry its headers: `http://…|User-Agent=…&Referer=…`. */
function splitHeaders(line: string): { url: string; headers: Record<string, string> } {
  const [url = '', tail] = line.split('|', 2);
  return { url: url.trim(), headers: tail ? Object.fromEntries(new URLSearchParams(tail)) : {} };
}

/** Null when this is not a list of channels; one HLS stream's own playlist is not. */
export function parseChannelPlaylist(text: string): ChannelPlaylist | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const first = lines[0] ?? '';
  if (/^\[playlist\]$/i.test(first)) return parsePls(lines);
  if (!/^#EXT(M3U|INF)/i.test(first) && !isStreamAddress(splitHeaders(first).url)) return null;
  if (lines.some((line) => /^#EXT-X-/i.test(line))) return null;

  const head = /^#EXTM3U/i.test(first) ? attributes(first) : {};
  const playlist: ChannelPlaylist = {
    guide: (head['x-tvg-url'] || head['url-tvg'])?.split(',')[0] || undefined,
    entries: [],
  };
  let info: Record<string, string> = {};
  let title = '';
  let group = '';
  let headers: Record<string, string> = {};

  for (const line of lines) {
    const option = line.match(/^#EXTVLCOPT:http-(user-agent|referrer)=(.+)$/i);
    if (/^#EXTINF/i.test(line)) {
      info = attributes(line);
      title = titleOf(line);
    } else if (/^#EXTGRP:/i.test(line)) {
      group = line.slice(8).trim();
    } else if (/^#PLAYLIST:/i.test(line)) {
      playlist.name = line.slice(10).trim() || undefined;
    } else if (option) {
      headers[option[1]!.toLowerCase() === 'referrer' ? 'Referer' : 'User-Agent'] = option[2]!.trim();
    } else if (!line.startsWith('#')) {
      const address = splitHeaders(line);
      if (isStreamAddress(address.url)) {
        const all = { ...headers, ...address.headers };
        playlist.entries.push({
          name: title || info['tvg-name'] || nameOfAddress(address.url),
          url: address.url,
          logo: info['tvg-logo'] || undefined,
          groups: (info['group-title'] || group).split(';').map((part) => part.trim()).filter(Boolean),
          language: info['tvg-language']?.split(/[;,]/)[0] || undefined,
          country: info['tvg-country']?.split(/[;,]/)[0]?.toUpperCase() || undefined,
          guideId: info['tvg-id'] || undefined,
          ...(Object.keys(all).length > 0 ? { headers: all } : {}),
        });
      }
      info = {};
      title = '';
      group = '';
      headers = {};
    }
  }
  return playlist.entries.length > 0 ? playlist : null;
}

function parsePls(lines: string[]): ChannelPlaylist | null {
  const values = new Map(lines.map((line) => {
    const equals = line.indexOf('=');
    return [line.slice(0, equals).toLowerCase(), line.slice(equals + 1).trim()];
  }));
  const entries: PlaylistEntry[] = [];
  for (let n = 1; values.has(`file${n}`); n++) {
    const url = values.get(`file${n}`)!;
    if (isStreamAddress(url)) entries.push({ name: values.get(`title${n}`) || nameOfAddress(url), url, groups: [] });
  }
  return entries.length > 0 ? { entries } : null;
}
