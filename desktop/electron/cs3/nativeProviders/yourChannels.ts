/** What the viewer adds: a playlist of channels, or the address of one stream. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  TvType,
  type ExtractorLink,
  type LoadResponse,
  type SearchResponse,
} from '../../../src/types/api.ts';
import type { LiveChannel, LiveProgramme } from '../../../src/types/live.ts';
import { isStreamAddress } from '../../media/networkStream.ts';
import { plain } from '../liveChannels.ts';
import { nameOfAddress, parseChannelPlaylist, type ChannelPlaylist, type PlaylistEntry } from './channelPlaylist.ts';
import { KeptList } from './keptList.ts';
import { downloadGuide, type TvGuide } from './tvGuide.ts';
import { nativeAddress, type NativeCapabilities, type NativeProvider } from './types.ts';

/** A provider's list with its films runs to tens of megabytes. */
const MAX_BYTES = 128 * 1024 * 1024;
/** Enough of an answer to tell a list from a stream, which never ends. */
const SNIFF_BYTES = 16 * 1024;
const TIMEOUT_MS = 60_000;
const SEARCH_ROWS = 40;
/** The channels are shown without their guide rather than wait longer for it. */
const GUIDE_WAIT_MS = 1_000;
const PROGRAMMES = 6;
/** What the guide view is sent: its last window starts a day from now. */
const DAY_MS = 28 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** A guide that did not come is not asked for again at every keystroke. */
const GUIDE_RETRY_MS = 10 * 60 * 1000;

export interface StoredPlaylist {
  localId: string;
  name: string;
  /** A web address, or the full path of a file. */
  source: string;
  addedAt: number;
}

export const playlistId = (source: string): string =>
  `playlist:${createHash('sha256').update(source).digest('hex').slice(0, 12)}`;

/** The list at an address or in a file; null when what is there is not a list of channels. */
export async function readPlaylist(source: string): Promise<ChannelPlaylist | null> {
  if (!isStreamAddress(source)) return parseChannelPlaylist(await fs.readFile(source, 'utf8'));

  const response = await fetch(source, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The address answered HTTP ${response.status}.`);
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  let known = false;
  const reader = response.body!.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BYTES) throw new Error('This playlist is larger than 128 MB.');
      text += decoder.decode(value, { stream: true });
      if (!known && bytes >= SNIFF_BYTES) {
        if (!parseChannelPlaylist(text)) return null;
        known = true;
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return parseChannelPlaylist(text);
}

const isFile = (url: string): boolean => /\.(mp4|m4v|mkv|webm|avi|mov|wmv|mpg|mp3|m4a|flac)$/i.test(url.split(/[?#]/)[0]!);

function linkOf(entry: PlaylistEntry, source: string, index = 0): ExtractorLink {
  return {
    source,
    name: index > 0 ? `${entry.name} · stream ${index + 1}` : entry.name,
    url: entry.url,
    referer: entry.headers?.Referer ?? '',
    quality: 0,
    linkType: /\.m3u8/i.test(entry.url) ? 'M3U8' : /\.mpd/i.test(entry.url) ? 'DASH' : 'VIDEO',
    ...(entry.headers ? { headers: entry.headers } : {}),
  };
}

const liveResponse = (entry: PlaylistEntry, url: string, apiName: string): LoadResponse => ({
  name: entry.name,
  url,
  apiName,
  type: TvType.Live,
  posterUrl: entry.logo,
  tags: entry.groups,
  isLive: !isFile(entry.url),
});

export class PlaylistProvider implements NativeProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly types = [TvType.Live];
  readonly liveKinds = ['tv'] as const;
  readonly yours = true;
  private readonly list: KeptList<ChannelPlaylist>;
  private readonly guide: KeptList<TvGuide>;
  private guideFailedAt = 0;

  constructor(stored: StoredPlaylist, directory?: string) {
    this.id = stored.localId;
    this.name = stored.name;
    this.description = 'A playlist you added.';
    const file = stored.localId.replace(':', '-');
    this.guide = new KeptList(directory, `${file}-guide.json`, async () => {
      const { guide, entries } = await this.list.get(AbortSignal.timeout(TIMEOUT_MS));
      try {
        return await downloadGuide(guide!, new Set(entries.flatMap((e) => e.guideId?.toLowerCase() ?? [])));
      } catch (error) {
        this.guideFailedAt = Date.now();
        throw error;
      }
    });
    this.list = new KeptList(directory, `${file}.json`, async () => {
      const playlist = await readPlaylist(stored.source);
      if (!playlist) throw new Error(`${stored.name} no longer holds a list of channels.`);
      return playlist;
    });
  }

  keep(playlist: ChannelPlaylist): void {
    this.list.put(playlist);
  }

  forget(): void {
    this.list.forget();
    this.guide.forget();
  }

  capabilities(): NativeCapabilities {
    return { search: true, catalog: false, resolve: true };
  }

  private listed: { playlist: ChannelPlaylist; rows: LiveChannel[] } | null = null;

  async channels(signal: AbortSignal): Promise<readonly LiveChannel[]> {
    const playlist = await this.list.get(signal);
    if (this.listed?.playlist !== playlist) this.listed = { playlist, rows: this.rowsOf(playlist) };
    return this.listed.rows;
  }

  private rowsOf({ entries }: ChannelPlaylist): LiveChannel[] {
    const seen = new Set<string>();
    const rows: LiveChannel[] = [];
    for (const entry of entries) {
      // The same name again is another stream of the same channel.
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      rows.push({
        name: entry.name,
        url: nativeAddress(this.id, entry.name),
        apiName: this.name,
        type: TvType.Live,
        posterUrl: entry.logo,
        country: entry.country ?? '',
        language: entry.language ?? '',
        // "News" here and "news" in the open list are one category.
        categories: entry.groups.map((group) => (/^[A-Z][a-z]+$/.test(group) ? group.toLowerCase() : group)),
      });
    }
    return rows;
  }

  async search(query: string, signal: AbortSignal): Promise<SearchResponse[]> {
    const wanted = plain(query.trim());
    if (wanted.length < 2) return [];
    return (await this.channels(signal))
      .filter((row) => plain(row.name).includes(wanted))
      .slice(0, SEARCH_ROWS)
      .map(({ country: _country, language: _language, categories: _categories, ...row }) => row);
  }

  async withGuide(rows: LiveChannel[]): Promise<{ rows: LiveChannel[]; pending?: boolean }> {
    const guide = await this.readGuide();
    if (guide === 'pending') return { rows, pending: true };
    if (!guide) return { rows };
    const now = Date.now();
    return {
      rows: rows.map((channel) =>
        channel.apiName === this.name
          ? { ...channel, programmes: guide(channel.name).filter((p) => p.stop > now).slice(0, PROGRAMMES) }
          : channel
      ),
    };
  }

  /** Known once the channels are read. */
  get namesGuide(): boolean {
    return Boolean(this.listed?.playlist.guide);
  }

  private guided: { of: readonly LiveChannel[]; guide: TvGuide; hour: number; rows: LiveChannel[] } | null = null;

  async guideRows(signal: AbortSignal): Promise<{ rows: readonly LiveChannel[]; pending?: boolean }> {
    const channels = await this.channels(signal);
    const guide = await this.readGuide();
    if (guide === 'pending') return { rows: [], pending: true };
    if (!guide) return { rows: [] };
    // The same array until something in it changes: that is what the pages are cut from.
    const hour = Math.floor(Date.now() / HOUR_MS);
    if (this.guided?.of !== channels || this.guided.guide !== guide.all || this.guided.hour !== hour) {
      const from = hour * HOUR_MS;
      const rows = channels.flatMap((channel) => {
        const programmes = guide(channel.name).filter((p) => p.stop > from && p.start < from + DAY_MS);
        return programmes.length > 0 ? [{ ...channel, programmes }] : [];
      });
      this.guided = { of: channels, guide: guide.all, hour, rows };
    }
    return { rows: this.guided.rows };
  }

  /** What a channel shows, by its name in the playlist; null when there is no guide, or none just now. */
  private async readGuide(): Promise<(((name: string) => LiveProgramme[]) & { all: TvGuide }) | 'pending' | null> {
    const { guide: address, entries } = await this.list.get(AbortSignal.timeout(GUIDE_WAIT_MS));
    if (!address || Date.now() - this.guideFailedAt < GUIDE_RETRY_MS) return null;
    const all = await this.guide.get(AbortSignal.timeout(GUIDE_WAIT_MS)).catch((error: unknown) =>
      (error as Error)?.name === 'TimeoutError' ? 'pending' : null
    );
    if (all === 'pending' || !all) return all;
    const ids = new Map(entries.map((entry) => [entry.name, entry.guideId?.toLowerCase() ?? '']));
    return Object.assign((name: string) => all[ids.get(name) ?? ''] ?? [], { all });
  }

  private async entries(name: string): Promise<PlaylistEntry[]> {
    const { entries } = await this.list.get(AbortSignal.timeout(TIMEOUT_MS));
    const found = entries.filter((entry) => entry.name === name);
    if (found.length === 0) throw new Error(`${name} is no longer in ${this.name}.`);
    return found;
  }

  async load(handle: string): Promise<LoadResponse> {
    const [entry] = await this.entries(handle);
    return liveResponse(entry!, nativeAddress(this.id, handle), this.name);
  }

  async loadLinks(handle: string): Promise<ExtractorLink[]> {
    return (await this.entries(handle)).map((entry, index) => linkOf(entry, this.name, index));
  }
}

/** One stream by its address, so that history and favourites can open it again. */
export class StreamAddressProvider implements NativeProvider {
  readonly id = 'stream-address';
  readonly name = 'Stream address';
  readonly description = 'Plays an address you add on the Live screen: http, rtsp, rtmp, srt, udp, rtp or mms.';
  readonly types = [TvType.Live];

  capabilities(): NativeCapabilities {
    return { search: false, catalog: false, resolve: true };
  }

  async search(): Promise<SearchResponse[]> {
    return [];
  }

  /** `name` when a playlist of one gave it. */
  channel(entry: PlaylistEntry): LiveChannel {
    return {
      name: entry.name,
      url: nativeAddress(this.id, JSON.stringify([entry.url, entry.name])),
      apiName: this.name,
      type: TvType.Live,
      posterUrl: entry.logo,
      country: '',
      language: '',
      categories: [],
    };
  }

  private entry(handle: string): PlaylistEntry {
    const [url, name] = JSON.parse(handle) as [string, string];
    if (!isStreamAddress(url)) throw new Error('This is not the address of a stream.');
    return { url, name, groups: [] };
  }

  async load(handle: string): Promise<LoadResponse> {
    return liveResponse(this.entry(handle), nativeAddress(this.id, handle), this.name);
  }

  async loadLinks(handle: string): Promise<ExtractorLink[]> {
    return [linkOf(this.entry(handle), this.name)];
  }
}

/** What to call a playlist: its own name, else its file's, else its site's. */
export function playlistName(playlist: ChannelPlaylist, source: string): string {
  if (playlist.name) return playlist.name;
  const file = path.basename(isStreamAddress(source) ? new URL(source).pathname : source).replace(/\.\w+$/, '');
  const site = isStreamAddress(source) ? new URL(source).hostname : '';
  return [file || 'Playlist', site && `(${site})`].filter(Boolean).join(' ');
}

export const addressEntry = (url: string): PlaylistEntry => ({ name: nameOfAddress(url), url, groups: [] });
