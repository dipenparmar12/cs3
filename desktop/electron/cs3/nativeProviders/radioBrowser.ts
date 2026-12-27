/**
 * Radio stations from Radio Browser, an open directory anyone may read.
 *
 * Keyless; 70,041 stations on 2026-12-22, checked by the directory itself, so
 * the ones it found broken are not asked for. It is asked rather than copied:
 * the whole list is some 85 MB. The most played come first, and more are asked
 * for as somebody scrolls to them.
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
import type { LiveChannel, LiveOption, LiveQuery, LiveRegion } from '../../../src/types/live.ts';
import { filtersOf, type LivePageCore } from '../liveChannels.ts';
import type { NativeCapabilities, NativeProvider } from './types.ts';
import { nativeAddress } from './types.ts';

/** Mirrors of one directory; the next is asked when one does not answer. */
const HOSTS = ['de1', 'fi1', 'all'].map((name) => `https://${name}.api.radio-browser.info/json`);
const TIMEOUT_MS = 12_000;
/** Asked for at a time. */
const STEP = 300;
/** It takes one country, language and genre a question; more pairs than this are asked for as one and sorted out here. */
const MAX_QUESTIONS = 8;
const MOST_READ = 6_000;
const CATEGORIES = 60;
/** Questions whose answers are kept. A page of stations is some 300 KB. */
const KEPT = 60;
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
  clickcount?: number;
}

interface Question {
  country?: string;
  language?: string;
  category?: string;
  text?: string;
}

type Filters = ReturnType<typeof filtersOf>;

/** A choice that was not part of the question is checked here. */
function fits(station: RawStation, { countries, languages, categories }: Filters): boolean {
  const spoken = list(station.language).map((language) => language.toLowerCase());
  const tags = list(station.tags).map((tag) => tag.toLowerCase());
  return (
    (countries.length === 0 || countries.includes(station.countrycode ?? '')) &&
    (languages.length === 0 || languages.some((language) => spoken.includes(language.toLowerCase()))) &&
    (categories.length === 0 || categories.some((category) => tags.includes(category)))
  );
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
    this.answers.delete(path);
    this.answers.set(path, { at: Date.now(), answer });
    if (this.answers.size > KEPT) this.answers.delete(this.answers.keys().next().value!);
    answer.catch(() => this.answers.delete(path));
    return answer;
  }

  /** The first `count` answers to one question, most played first, a step at a time. */
  private async stations({ country, language, category, text }: Question, count: number): Promise<{ stations: RawStation[]; more: boolean }> {
    const stations: RawStation[] = [];
    for (let offset = 0; offset < count; offset += STEP) {
      const params = new URLSearchParams({
        limit: String(STEP),
        offset: String(offset),
        hidebroken: 'true',
        order: 'clickcount',
        reverse: 'true',
      });
      if (text) params.set('name', text);
      if (country) params.set('countrycode', country);
      if (language) {
        params.set('language', language.toLowerCase());
        params.set('languageExact', 'true');
      }
      if (category) {
        params.set('tag', category);
        params.set('tagExact', 'true');
      }
      const answer = await this.ask<RawStation[]>(`stations/search?${params}`);
      stations.push(...answer);
      if (answer.length < STEP) return { stations, more: false };
    }
    return { stations, more: true };
  }

  /** Every choice of one filter matches; the answers together, most played first. */
  private async matching(filters: Filters, text: string, count: number): Promise<{ stations: RawStation[]; more: boolean }> {
    const each = (values: string[]): Array<string | undefined> => (values.length > 0 ? values : [undefined]);
    const questions: Question[] = each(filters.countries).flatMap((country) =>
      each(filters.languages).flatMap((language) => each(filters.categories).map((category) => ({ country, language, category, text })))
    );
    if (questions.length > MAX_QUESTIONS) return this.sortedOut(filters, text, count);

    const answers = await Promise.all(questions.map((question) => this.stations(question, count)));
    const found = new Map(answers.flatMap((answer) => answer.stations).map((station) => [station.stationuuid, station]));
    return {
      stations: questions.length === 1 ? [...found.values()] : [...found.values()].sort((a, b) => (b.clickcount ?? 0) - (a.clickcount ?? 0)),
      more: answers.some((answer) => answer.more),
    };
  }

  /** One question without the filters that have several choices, and those applied to what comes back. */
  private async sortedOut(filters: Filters, text: string, count: number): Promise<{ stations: RawStation[]; more: boolean }> {
    const one = (values: string[]) => (values.length === 1 ? values[0] : undefined);
    const question = { country: one(filters.countries), language: one(filters.languages), category: one(filters.categories), text };
    for (let asked = count; ; asked *= 2) {
      const answer = await this.stations(question, Math.min(asked, MOST_READ));
      const stations = answer.stations.filter((station) => fits(station, filters));
      const enough = stations.length >= count;
      if (enough || !answer.more || asked >= MOST_READ) return { stations, more: enough && answer.more };
    }
  }

  /** The stations of the viewer's countries to the last one, then the rest of the world without them. */
  private async homeFirst(filters: Filters, home: readonly string[], count: number): Promise<{ stations: RawStation[]; more: boolean; near?: number }> {
    const near = await this.matching({ ...filters, countries: [...home] }, '', count);
    if (near.more || near.stations.length >= count) return { ...near, more: true };
    const missing = count - near.stations.length;
    for (let asked = missing + STEP; ; asked *= 2) {
      const world = await this.matching(filters, '', Math.min(asked, MOST_READ));
      const rest = world.stations.filter((station) => !home.includes(station.countrycode ?? ''));
      if (rest.length < missing && world.more && asked < MOST_READ) continue;
      return { stations: [...near.stations, ...rest], more: world.more && rest.length >= missing, near: near.stations.length };
    }
  }

  async live(query: LiveQuery, region: LiveRegion): Promise<LivePageCore> {
    const text = query.text?.trim() ?? '';
    const filters = filtersOf(query);
    const offset = query.offset ?? 0;
    const countries = (await this.ask<Array<{ name: string; stationcount: number }>>('countrycodes'))
      .filter((c) => c.name)
      .map((c) => ({ value: c.name, count: c.stationcount }));

    const wanted = offset + query.limit;
    // Ordered by plays either way: a directory of names nobody checks is no use from A to Z.
    const homeFirst = !text && filters.countries.length === 0 && region.countries.length > 0 && (query.order ?? 'region') === 'region';
    const listed: Promise<{ stations: RawStation[]; more: boolean; near?: number }> = homeFirst
      ? this.homeFirst(filters, region.countries, wanted)
      : this.matching(filters, text, wanted);
    const [offered, { stations, more, near }] = await Promise.all([
      this.matching({ ...filters, countries: homeFirst ? region.countries : filters.countries, languages: [], categories: [] }, text, STEP),
      listed,
    ]);
    const choices = offered.stations.map((raw) => toStation(raw, this.id, this.name));

    return {
      channels: stations.slice(offset, offset + query.limit).map((raw) => toStation(raw, this.id, this.name)),
      offset,
      total: stations.length,
      more,
      revision: 'radio',
      near,
      options: {
        // Counts are the directory's own, so they are of no use beside a name.
        countries: text ? count(offered.stations.map((raw) => raw.countrycode ?? '')) : countries,
        languages: count(choices.map((row) => row.language)),
        categories: count(choices.flatMap((row) => row.categories)).slice(0, CATEGORIES),
        sources: [],
      },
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
