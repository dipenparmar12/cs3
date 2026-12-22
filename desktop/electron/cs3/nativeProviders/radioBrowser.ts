/**
 * Radio stations from Radio Browser, an open directory anyone may read.
 *
 * Keyless; 70,041 stations on 2026-12-22, checked by the directory itself, so
 * the ones it found broken are not asked for. It is asked rather than copied:
 * the whole list is some 85 MB. A country's list is its 300 most played.
 *
 * Not part of a title search: "Dune" would find a dozen dance stations.
 */
import { fetchJson } from '../../torrent/http.ts';
import {
  TvType,
  type ExtractorLink,
  type LoadResponse,
  type SearchResponse,
} from '../../../src/types/api.ts';
import type { LiveChannel, LiveOption, LivePage, LiveQuery } from '../../../src/types/live.ts';
import type { NativeCapabilities, NativeProvider } from './types.ts';
import { nativeAddress } from './types.ts';

/** Mirrors of one directory; the next is asked when one does not answer. */
const HOSTS = ['de1', 'fi1', 'all'].map((name) => `https://${name}.api.radio-browser.info/json`);
const TIMEOUT_MS = 12_000;
const MOST_PLAYED = 300;
const CATEGORIES = 40;
const CACHE_TTL_MS = 30 * 60 * 1000;

interface RawStation {
  stationuuid?: string;
  name?: string;
  url?: string;
  url_resolved?: string;
  favicon?: string;
  tags?: string;
  countrycode?: string;
  language?: string;
  codec?: string;
  bitrate?: number;
  hls?: number;
}

const list = (text: string | undefined): string[] =>
  (text ?? '').split(',').map((part) => part.trim()).filter(Boolean);

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function toStation(raw: RawStation, id: string, source: string): LiveChannel {
  return {
    // Names arrive padded, and some with the tabs of the page they came from.
    name: (raw.name ?? '').replace(/\s+/g, ' ').trim() || 'Unnamed station',
    url: nativeAddress(id, raw.stationuuid ?? ''),
    apiName: source,
    type: TvType.Live,
    posterUrl: raw.favicon || undefined,
    country: raw.countrycode ?? '',
    language: capitalised(list(raw.language)[0] ?? ''),
    categories: list(raw.tags).map((tag) => tag.toLowerCase()),
  };
}

function count(values: string[]): LiveOption[] {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count);
}

export class RadioBrowserProvider implements NativeProvider {
  readonly id = 'radio-browser';
  readonly name = 'Radio (Radio Browser)';
  readonly description =
    'Radio stations from the open Radio Browser directory, by country, language and genre. Keyless.';
  readonly types = [TvType.Live];
  readonly liveKinds = ['radio'] as const;

  private readonly answers = new Map<string, { at: number; answer: Promise<unknown> }>();

  capabilities(): NativeCapabilities {
    return { search: false, catalog: false, resolve: true };
  }

  async search(): Promise<SearchResponse[]> {
    return [];
  }

  /** One question to the directory, kept for half an hour; a failure is not kept. */
  private ask<T>(path: string): Promise<T> {
    const kept = this.answers.get(path);
    if (kept && Date.now() - kept.at < CACHE_TTL_MS) return kept.answer as Promise<T>;
    const answer = (async () => {
      let failure: unknown;
      for (const host of HOSTS) {
        try {
          return await fetchJson<T>(`${host}/${path}`, { timeoutMs: TIMEOUT_MS });
        } catch (error) {
          failure = error;
        }
      }
      throw failure;
    })();
    this.answers.set(path, { at: Date.now(), answer });
    answer.catch(() => this.answers.delete(path));
    return answer;
  }

  private stations(filter: { country?: string; text?: string; language?: string; category?: string }) {
    const params = new URLSearchParams({
      limit: String(MOST_PLAYED),
      hidebroken: 'true',
      order: 'clickcount',
      reverse: 'true',
    });
    if (filter.text) params.set('name', filter.text);
    if (filter.country) params.set('countrycode', filter.country);
    if (filter.language) {
      params.set('language', filter.language.toLowerCase());
      params.set('languageExact', 'true');
    }
    if (filter.category) {
      params.set('tag', filter.category);
      params.set('tagExact', 'true');
    }
    return this.ask<RawStation[]>(`stations/search?${params}`);
  }

  async live(query: LiveQuery): Promise<LivePage> {
    const text = query.text?.trim() ?? '';
    const countries = (await this.ask<Array<{ name: string; stationcount: number }>>('countrycodes'))
      .filter((c) => c.name)
      .map((c) => ({ value: c.name, count: c.stationcount }));
    // A name is looked for everywhere, as on the television side.
    const wanted = text ? '' : (query.country ?? '');
    const country = countries.some((option) => option.value === wanted) ? wanted : '';

    const base = { country, text };
    const [everything, matching] = await Promise.all([
      this.stations(base),
      this.stations({ ...base, language: query.language, category: query.category }),
    ]);
    const rows = everything.map((raw) => toStation(raw, this.id, this.name));

    return {
      channels: matching.slice(0, query.limit).map((raw) => toStation(raw, this.id, this.name)),
      total: matching.length,
      mostPlayed: matching.length === MOST_PLAYED,
      country,
      countries,
      languages: count(rows.map((row) => row.language)),
      categories: count(rows.flatMap((row) => row.categories)).slice(0, CATEGORIES),
    };
  }

  private async station(handle: string): Promise<RawStation> {
    const [station] = await this.ask<RawStation[]>(`stations/byuuid/${encodeURIComponent(handle)}`);
    if (!station) throw new Error('This station is no longer in the Radio Browser directory.');
    return station;
  }

  async load(handle: string): Promise<LoadResponse> {
    const row = toStation(await this.station(handle), this.id, this.name);
    return {
      name: row.name,
      url: row.url,
      apiName: this.name,
      type: TvType.Live,
      posterUrl: row.posterUrl,
      plot: [row.language && `Language: ${row.language}`, row.country && `Country: ${row.country}`]
        .filter(Boolean)
        .join('\n'),
      tags: row.categories,
      isLive: true,
    };
  }

  async loadLinks(handle: string): Promise<ExtractorLink[]> {
    const station = await this.station(handle);
    const url = station.url_resolved || station.url;
    if (!url) throw new Error('The directory has no address for this station.');
    const quality = [station.codec !== 'UNKNOWN' && station.codec, station.bitrate && `${station.bitrate} kbps`];
    return [
      {
        source: this.name,
        name: [toStation(station, this.id, this.name).name, ...quality].filter(Boolean).join(' · '),
        url,
        referer: '',
        quality: 0,
        linkType: station.hls ? 'M3U8' : 'VIDEO',
      },
    ];
  }
}
