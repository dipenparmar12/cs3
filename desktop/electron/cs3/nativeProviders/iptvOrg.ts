/**
 * Free-to-air live television, from an open dataset rather than a scraper.
 *
 * `iptv-org` publishes a keyless, structured JSON index of publicly broadcast
 * channels. Measured 2026-12-22: 19,075 streams; of 32,305 channels, 10,573
 * have one. `iptvIndex.ts` joins the files; the result is kept on disk.
 *
 * ## The number that matters, and why it is on screen
 *
 * A random sample of 40 streams, each fetched with its own declared
 * `user_agent`/`referrer`: **28 alive, 3 answering 403/451, 9 dead or timing
 * out — roughly 70%.** PRD-43 asserted "a meaningful share are dead" without
 * counting, which is both vaguer and more pessimistic than the truth.
 *
 * 70% is a usable product and an unusable surprise. A channel list that silently
 * contains dead rows is the exact failure this codebase keeps fixing — the
 * `deadRows` work, the `titleOutcomes` badge, `ottCatalog`'s `origin` label —
 * so the count is stated in the section subtitle rather than discovered by
 * clicking. That is also why this provider does not pre-flight streams: probing
 * 19,000 URLs to hide the dead ones would take longer than the session and would
 * still be wrong by the time anyone clicked.
 *
 * ## Why a dataset beats the M3U-wrapper extension already in the catalogue
 *
 * A wrapper is one opaque playlist. This is structured records, so the list can
 * be searched, faceted by country and category, deduplicated across the several
 * streams most channels have, and gated on `is_nsfw` by the app's own adult
 * switch rather than by trusting a playlist's ordering.
 *
 * ## Two things that are load-bearing
 *
 * **Only 1,041 of 17,230 streams carry a `user_agent` or `referrer`** — so
 * header injection matters for 6% of them, not all, and the other 94% must not
 * be pushed through the proxy for nothing. `MediaProxy.wrap` already declines to
 * wrap a link with no headers, so the links are emitted with headers only where
 * the dataset supplies them and the proxy makes that decision itself.
 *
 * **`TvType.Live` is already handled end to end.** `LiveStreamLoadResponse` was
 * the fix recorded in AGENTS.md §5 — a live channel has no duration to seek in,
 * no position worth resuming, and a stream that ends is a channel going off air
 * rather than a title finishing. `isLive` is set on every response here so none
 * of that has to be re-derived downstream.
 */
import { fetchJson, fetchText } from '../../torrent/http.ts';
import { TvType, type ExtractorLink, type LoadResponse, type SearchResponse } from '../../../src/types/api.ts';
import type {
  NativeCapabilities,
  NativeCatalogRequest,
  NativeCatalogSection,
  NativeProvider,
} from './types.ts';
import { nativeAddress } from './types.ts';
import { parseChannelPlaylist } from './channelPlaylist.ts';
import {
  addPlaylist,
  findChannel,
  joinChannels,
  languageOf,
  parseQuality,
  type ChannelRow,
  type RawChannel,
  type RawFeed,
  type RawLogo,
  type RawStream,
} from './iptvIndex.ts';
import type { LiveChannel } from '../../../src/types/live.ts';
import { KeptList } from './keptList.ts';

const API_BASE = 'https://iptv-org.github.io/api';
/** A second open list of free channels: spare addresses, and some channels the first has not. */
const FREE_TV = 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8';
/** Four files, 26 MB before compression; nobody waits for them but the first start. */
const TIMEOUT_MS = 90_000;
const PAGE_SIZE = 40;

/**
 * The rows worth publishing, and the order they appear in.
 *
 * Deliberately not every category the dataset carries — `general` alone is 7,254
 * channels, which as a browse row is a wall rather than a catalogue. These are
 * the ones somebody opening a streaming app would go looking for.
 */
const SECTIONS: Array<NativeCatalogSection & { category?: string }> = [
  { id: 'documentary', title: 'Documentary channels', subtitle: 'Roughly 70% answer at any moment', category: 'documentary' },
  { id: 'movies', title: 'Movie channels', subtitle: 'Roughly 70% answer at any moment', category: 'movies' },
  { id: 'series', title: 'Series channels', subtitle: 'Roughly 70% answer at any moment', category: 'series' },
  { id: 'news', title: 'News', subtitle: 'Roughly 70% answer at any moment', category: 'news' },
  { id: 'sports', title: 'Sport', subtitle: 'Roughly 70% answer at any moment', category: 'sports' },
  { id: 'kids', title: 'Kids', subtitle: 'Roughly 70% answer at any moment', category: 'kids' },
  { id: 'science', title: 'Science & education', subtitle: 'Roughly 70% answer at any moment', category: 'education' },
  { id: 'music', title: 'Music', subtitle: 'Roughly 70% answer at any moment', category: 'music' },
];

export interface IptvOrgOptions {
  adultAllowed: () => boolean;
  /** Where the joined list is kept between starts; without it, memory only. */
  directory?: string;
}

export class IptvOrgProvider implements NativeProvider {
  readonly id = 'iptv-org';
  readonly name = 'Live TV (iptv-org)';
  readonly description =
    'Free-to-air television channels from the open iptv-org dataset. Keyless and legal; these are third-party stream URLs collected by volunteers and roughly 70% answer at any moment.';
  readonly types = [TvType.Live];
  readonly liveKinds = ['tv'] as const;

  private readonly adultAllowed: () => boolean;
  private readonly list: KeptList<ChannelRow[]>;

  constructor(options: IptvOrgOptions) {
    this.adultAllowed = options.adultAllowed;
    this.list = new KeptList(options.directory, 'iptv-channels.json', () => this.download());
  }

  capabilities(): NativeCapabilities {
    return { search: true, catalog: true, resolve: true };
  }

  sections(): NativeCatalogSection[] {
    return SECTIONS.map(({ id, title, subtitle }) => ({ id, title, subtitle }));
  }

  private index(signal: AbortSignal): Promise<ChannelRow[]> {
    return this.list.get(signal);
  }

  private async download(): Promise<ChannelRow[]> {
    const file = <T,>(name: string) =>
      fetchJson<T[]>(`${API_BASE}/${name}.json`, { timeoutMs: TIMEOUT_MS });
    const [channels, feeds, logos, streams, blocked, freeTv] = await Promise.all([
      file<RawChannel>('channels'),
      // Without these two the list is plainer, not gone.
      file<RawFeed>('feeds').catch(() => []),
      file<RawLogo>('logos').catch(() => []),
      file<RawStream>('streams'),
      file<{ channel: string; reason: string }>('blocklist').catch(() => null),
      fetchText(FREE_TV, { timeoutMs: TIMEOUT_MS }).catch(() => ''),
    ]);
    const rows = joinChannels(channels, feeds, logos, streams);
    // Without the takedown list there is no telling what may be added.
    if (blocked) {
      addPlaylist(rows, parseChannelPlaylist(freeTv)?.entries ?? [], new Set(blocked.map((b) => b.channel.toLowerCase())));
    }
    return rows;
  }

  async search(query: string, signal: AbortSignal): Promise<SearchResponse[]> {
    const needle = query.trim().toLowerCase();
    if (needle.length < 2) return [];
    const index = await this.index(signal);
    const allowAdult = this.adultAllowed();
    const hits: Array<{ channel: ChannelRow; score: number }> = [];

    for (const channel of index) {
      if (channel.nsfw && !allowAdult) continue;
      const name = channel.name.toLowerCase();
      // Exact prefix beats containment, so "BBC" surfaces BBC One before
      // "Arabic BBC Mirror" — with 31,000 rows, ordering is the whole feature.
      const score = name === needle ? 3 : name.startsWith(needle) ? 2 : name.includes(needle) ? 1 : 0;
      if (score > 0) hits.push({ channel, score });
    }

    return hits
      .sort((a, b) => b.score - a.score || a.channel.name.localeCompare(b.channel.name))
      .slice(0, PAGE_SIZE)
      .map(({ channel }) => this.toRow(channel));
  }

  async catalog(request: NativeCatalogRequest, signal: AbortSignal): Promise<SearchResponse[]> {
    const section = SECTIONS.find((s) => s.id === request.sectionId);
    if (!section?.category) return [];
    const index = await this.index(signal);
    const allowAdult = this.adultAllowed();

    const matching = index
      .filter((c) => (allowAdult || !c.nsfw) && c.categories.includes(section.category!))
      .sort((a, b) => a.name.localeCompare(b.name));

    const page = Math.max(1, request.page ?? 1);
    return matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((c) => this.toRow(c));
  }

  private listed: { index: ChannelRow[]; allowAdult: boolean; rows: LiveChannel[] } | null = null;

  async channels(signal: AbortSignal): Promise<readonly LiveChannel[]> {
    const allowAdult = this.adultAllowed();
    const index = await this.index(signal);
    if (this.listed?.index !== index || this.listed.allowAdult !== allowAdult) {
      const rows = index
        .filter((channel) => allowAdult || !channel.nsfw)
        .map((channel) => ({
          ...this.toRow(channel),
          name: channel.name,
          // The list says UK where the standard, and the system, say GB.
          country: channel.country === 'UK' ? 'GB' : channel.country,
          language: channel.language && languageOf(channel.language),
          categories: channel.categories,
        }));
      this.listed = { index, allowAdult, rows };
    }
    return this.listed.rows;
  }

  private toRow(channel: ChannelRow): SearchResponse {
    return {
      name: channel.country && !channel.id.includes('@') ? `${channel.name} (${channel.country})` : channel.name,
      url: nativeAddress(this.id, channel.id),
      apiName: this.name,
      type: TvType.Live,
      posterUrl: channel.logo,
    };
  }

  async load(handle: string, signal: AbortSignal): Promise<LoadResponse> {
    const channel = findChannel(await this.index(signal), handle);
    if (!channel) {
      throw new Error(`Channel "${handle}" is not in the current iptv-org index.`);
    }
    return {
      name: channel.name,
      url: nativeAddress(this.id, handle),
      apiName: this.name,
      type: TvType.Live,
      posterUrl: channel.logo,
      plot: [
        channel.country ? `Country: ${channel.country}` : '',
        channel.language ? `Language: ${languageOf(channel.language)}` : '',
        channel.categories.length ? `Categories: ${channel.categories.join(', ')}` : '',
        `${channel.streams.length} stream${channel.streams.length === 1 ? '' : 's'} published.`,
        'Free-to-air stream collected by the iptv-org project; about 70% of listed streams answer at any moment.',
      ]
        .filter(Boolean)
        .join('\n'),
      tags: channel.categories,
      isLive: true,
    };
  }

  async loadLinks(handle: string, signal: AbortSignal): Promise<ExtractorLink[]> {
    const channel = findChannel(await this.index(signal), handle);
    if (!channel) {
      throw new Error(`Channel "${handle}" is not in the current iptv-org index.`);
    }
    if (channel.nsfw && !this.adultAllowed()) {
      throw new Error('This channel is flagged adult and adult content is turned off in Settings.');
    }

    return channel.streams.map((stream, index) => {
      const headers: Record<string, string> = {};
      if (stream.user_agent) headers['User-Agent'] = stream.user_agent;
      if (stream.referrer) headers.Referer = stream.referrer;

      return {
        source: this.name,
        name: `${channel.name}${[stream.quality, ...(stream.labels ?? [])].filter(Boolean).map((part) => ` · ${part}`).join('')} · stream ${index + 1}`,
        url: stream.url!,
        referer: stream.referrer ?? '',
        quality: parseQuality(stream.quality),
        // Nearly every iptv-org stream is HLS; the few that are not are
        // progressive and the engine classifies from the body regardless.
        linkType: stream.url!.includes('.m3u8') ? 'M3U8' : stream.url!.includes('.mpd') ? 'DASH' : 'VIDEO',
        // Only attach headers when the dataset actually supplied them —
        // an empty map would push 94% of these through the proxy for nothing.
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      };
    });
  }
}

export { SECTIONS as IPTV_SECTIONS };
