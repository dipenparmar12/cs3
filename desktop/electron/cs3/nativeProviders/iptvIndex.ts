/**
 * The iptv-org files, joined into the rows somebody browses.
 *
 * A channel broadcasts in several languages through *feeds*, and each stream
 * names its feed: "France 24" is 45 streams in four languages. One row per
 * language, or the first stream decides what is heard. Measured 2026-12-22:
 * 10,573 channels name a language, 969 of them more than one. Logos are a file
 * of their own; `channels.json` no longer has any.
 */

import { channelKey } from '../liveChannels.ts';
import type { PlaylistEntry } from './channelPlaylist.ts';

export interface RawChannel {
  id?: string;
  name?: string;
  country?: string;
  categories?: string[];
  is_nsfw?: boolean;
  closed?: string | null;
}

export interface RawFeed {
  channel?: string;
  id?: string;
  is_main?: boolean;
  languages?: string[];
}

export interface RawLogo {
  channel?: string;
  feed?: string | null;
  in_use?: boolean;
  url?: string;
}

export interface RawStream {
  channel?: string | null;
  feed?: string | null;
  url?: string;
  quality?: string | null;
  /** `Geo-blocked`, `Not 24/7`. */
  labels?: string[];
  user_agent?: string | null;
  referrer?: string | null;
}

export interface ChannelRow {
  /** The channel's id, with `@language` where the channel has several. */
  id: string;
  name: string;
  country: string;
  /** ISO 639-3; empty when the list does not say. */
  language: string;
  categories: string[];
  nsfw: boolean;
  logo?: string;
  streams: RawStream[];
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

/** `ara` to `Arabic`; the code itself when it has no English name. */
export function languageOf(code: string): string {
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code;
  }
}

function groupByChannel<T extends { channel?: string | null }>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!item.channel) continue;
    const group = groups.get(item.channel);
    if (group) group.push(item);
    else groups.set(item.channel, [item]);
  }
  return groups;
}

/** This row's own feed's logo, then the channel's, then any; one in use before a retired one. */
function pickLogo(logos: RawLogo[], feeds: Set<string>): string | undefined {
  const score = (logo: RawLogo) =>
    (logo.feed ? (feeds.has(logo.feed) ? 4 : 0) : 2) + (logo.in_use === false ? 0 : 1);
  let best: RawLogo | undefined;
  for (const logo of logos) if (logo.url && (!best || score(logo) > score(best))) best = logo;
  return best?.url;
}

/**
 * Streams that need nothing special come first: a viewer elsewhere cannot use a
 * geo-blocked one, and a DASH one is opened by mpv, 9 s against 2 s for HLS.
 */
const caveats = (stream: RawStream): number =>
  (stream.labels?.includes('Geo-blocked') ? 4 : 0) +
  (stream.labels?.includes('Not 24/7') ? 2 : 0) +
  (stream.url?.includes('.mpd') ? 1 : 0);

/** `1080p`, `720p`, `480i`… to the vertical resolution. */
export function parseQuality(quality: string | null | undefined): number {
  return Number(String(quality ?? '').match(/\d{3,4}/)?.[0] ?? 0);
}

/** Pages with a player of their own, not streams. */
const VIDEO_SITE = /^https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com)\//i;

/**
 * Adds a second list to the first: another address for a channel both have, and
 * the channels only it has. `withdrawn` are the ones iptv-org took down when
 * their owner asked, which must not come back this way.
 */
export function addPlaylist(rows: ChannelRow[], entries: PlaylistEntry[], withdrawn: ReadonlySet<string>): void {
  const channelId = (id: string) => id.split('@')[0]!.toLowerCase();
  const nameIn = (name: string, country: string) => `${channelKey(name)}|${country}`;
  const known = new Map<string, ChannelRow>();
  const learn = (row: ChannelRow) => {
    for (const key of [channelId(row.id), nameIn(row.name, row.country)]) if (!known.has(key)) known.set(key, row);
  };
  rows.forEach(learn);
  const addresses = new Set(rows.flatMap((row) => row.streams.map((stream) => stream.url)));

  for (const { name: written, url, logo, country = '', guideId = '', headers } of entries) {
    const name = written.replace(/\s*[\u24B6-\u24E9\s]+$/u, ''); // its marks for "SD", "geo-blocked"
    if (!name || country.length !== 2 || addresses.has(url) || VIDEO_SITE.test(url)) continue;
    if (withdrawn.has(channelId(guideId))) continue;
    addresses.add(url);
    const stream: RawStream = { url, user_agent: headers?.['User-Agent'], referrer: headers?.Referer };
    const row = (guideId && known.get(channelId(guideId))) || known.get(nameIn(name, country));
    if (row) {
      row.streams.push(stream);
      continue;
    }
    const added: ChannelRow = {
      id: guideId ? guideId.split('@')[0]! : `${channelKey(name)}.${country.toLowerCase()}`,
      name, country, language: '', categories: [], nsfw: false, logo, streams: [stream],
    };
    rows.push(added);
    learn(added);
  }
}

export function joinChannels(
  channels: RawChannel[],
  feeds: RawFeed[],
  logos: RawLogo[],
  streams: RawStream[]
): ChannelRow[] {
  const feedsOf = groupByChannel(feeds);
  const logosOf = groupByChannel(logos);
  const streamsOf = groupByChannel(streams);
  const rows: ChannelRow[] = [];

  for (const channel of channels) {
    // A closed channel still has stream rows, and they are dead by definition.
    // One with no stream is a catalogue entry, not something to watch.
    const own = channel.id ? streamsOf.get(channel.id)?.filter((s) => s.url) : undefined;
    if (!channel.id || !channel.name || channel.closed || !own?.length) continue;

    const channelFeeds = feedsOf.get(channel.id) ?? [];
    const languageByFeed = new Map(channelFeeds.map((f) => [f.id, f.languages?.[0] ?? '']));
    const main = channelFeeds.find((f) => f.is_main)?.languages?.[0] ?? '';

    const byLanguage = new Map<string, RawStream[]>();
    for (const stream of own) {
      const language = languageByFeed.get(stream.feed ?? undefined) || main;
      byLanguage.set(language, [...(byLanguage.get(language) ?? []), stream]);
    }

    // The channel's own language first: it is what a link to the channel opens.
    const languages = [...byLanguage.keys()].sort((a, b) => Number(b === main) - Number(a === main));
    for (const language of languages) {
      const rowStreams = byLanguage.get(language)!;
      const several = languages.length > 1 && language !== '';
      rows.push({
        id: several ? `${channel.id}@${language}` : channel.id,
        name: several ? `${channel.name} (${languageOf(language)})` : channel.name,
        country: channel.country ?? '',
        language,
        categories: channel.categories ?? [],
        nsfw: Boolean(channel.is_nsfw),
        logo: pickLogo(logosOf.get(channel.id) ?? [], new Set(rowStreams.map((s) => s.feed ?? ''))),
        streams: rowStreams.sort((a, b) => caveats(a) - caveats(b) || parseQuality(b.quality) - parseQuality(a.quality)),
      });
    }
  }
  return rows;
}

/**
 * The row a saved link means. A link from before a channel was split by
 * language, or to a language it no longer has, opens the channel's first row.
 */
export function findChannel(rows: ChannelRow[], handle: string): ChannelRow | undefined {
  const channel = handle.split('@')[0];
  return (
    rows.find((row) => row.id === handle) ?? rows.find((row) => row.id.split('@')[0] === channel)
  );
}
