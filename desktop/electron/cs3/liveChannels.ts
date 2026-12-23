/**
 * Channel lists held in memory: read as one, filtered, searched and paged.
 *
 * A list is up to some 14,000 rows and a page of it is asked for at every
 * scroll, so what is worked out once is kept: the lists as one (per set of
 * sources) and the last few results. Both are keyed by the rows they came
 * from, never by time.
 */
import type {
  LiveChannel,
  LiveFilters,
  LiveOption,
  LiveOrigin,
  LivePage,
  LiveQuery,
  LiveSourceOption,
} from '../../src/types/live.ts';

export const plain = (text: string): string =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** One channel under one name, whatever quality or note a list adds to it: `Rai 1 (1080p) [Geo-blocked]`. */
export const channelKey = (name: string): string =>
  plain(name.replace(/[([][^)\]]*[)\]]/g, '')).replace(/[^\p{L}\p{N}+]/gu, '') || plain(name);

/** `Star Plus HD` is looked up as `Star Plus`: where a channel is from does not depend on its picture. */
const lookupKey = (name: string): string =>
  channelKey(name.replace(/\b(?:u?hd|fhd|sd|4k|hevc|\d{3,4}[pi])\b/gi, ''));

/** One source's whole list. The same `rows` array means the same list. */
export interface LiveList {
  id: string;
  name: string;
  origin: LiveOrigin;
  rows: readonly LiveChannel[];
  /** What the source as a whole is in; its rows may say more. */
  language?: string;
  /** Listed whichever countries are chosen: the viewer added it themselves. */
  everywhere?: boolean;
  pending?: boolean;
}

export type LivePageCore = Omit<LivePage, 'region' | 'pending' | 'failed'>;

interface Row {
  channel: LiveChannel;
  /** Its name without what a list adds; the same on two lists is one channel. */
  key: string;
  /** For finding by name. */
  name: string;
  squashed: string;
  /** The platform and heading, which find a channel after its own name does. */
  under: string;
  everywhere: boolean;
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function count(values: Iterable<string>): LiveOption[] {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count || collator.compare(a.value, b.value));
}

/** The newest few answers; the oldest makes room. */
class Recent<T> {
  private readonly kept = new Map<string, T>();
  private readonly size: number;
  constructor(size: number) {
    this.size = size;
  }
  get(key: string, make?: () => T): T | undefined {
    let value = this.kept.get(key);
    if (value === undefined && make) value = make();
    if (value === undefined) return undefined;
    this.kept.delete(key);
    this.kept.set(key, value);
    if (this.kept.size > this.size) this.kept.delete(this.kept.keys().next().value!);
    return value;
  }
}

/** What the open lists know, for the lists that say less. */
interface Known {
  /** By name; `null` for a name used in several countries, which tells nothing. */
  channels: Map<string, LiveChannel | null>;
  /** The languages heard in each country. */
  spoken: Map<string, Set<string>>;
}

function learn(lists: readonly LiveList[]): Known {
  const channels: Known['channels'] = new Map();
  const spoken: Known['spoken'] = new Map();
  for (const row of lists.flatMap((list) => (list.origin === 'open' ? list.rows : []))) {
    const key = lookupKey(row.name);
    const other = channels.get(key);
    if (other === undefined) channels.set(key, row);
    else if (other && other.country !== row.country) channels.set(key, null);

    if (!row.country || !row.language) continue;
    const languages = spoken.get(row.country);
    if (languages) languages.add(row.language);
    else spoken.set(row.country, new Set([row.language]));
  }
  return { channels, spoken };
}

function prepare(list: LiveList, known: Known): Row[] {
  const open = list.origin === 'open';
  return list.rows.map((given) => {
    const channel = open ? given : describe(given, list, known.channels.get(lookupKey(given.name)));
    const name = plain(channel.name);
    return {
      channel,
      key: channelKey(channel.name),
      name,
      squashed: name.replace(/[^\p{L}\p{N}+]/gu, ''),
      under: open ? '' : plain(`${list.name} ${channel.group ?? ''}`),
      everywhere: Boolean(list.everywhere),
    };
  });
}

function describe(channel: LiveChannel, list: LiveList, known: LiveChannel | null | undefined): LiveChannel {
  return {
    ...channel,
    from: list.name,
    country: channel.country || known?.country || '',
    language: channel.language || known?.language || list.language || '',
    categories: channel.categories.length > 0 ? channel.categories : (known?.categories ?? []),
  };
}

/** A name on two lists is shown once, from the first; within one list, namesakes are different channels. */
function together(parts: readonly Row[][]): Row[] {
  const listed = new Set<string>();
  const rows: Row[] = [];
  for (const part of parts) {
    const fresh = part.filter((row) => !listed.has(row.key));
    for (const row of fresh) listed.add(row.key);
    rows.push(...fresh);
  }
  return rows.sort((a, b) => collator.compare(a.channel.name, b.channel.name));
}

/** How well a row answers what was typed; -1 when it does not. */
function rankOf(row: Row, words: readonly string[], phrase: string, squashed: string): number {
  if (row.name === phrase) return 0;
  if (row.name.startsWith(phrase)) return 1;
  const at = row.name.indexOf(phrase);
  if (at > 0 && !/[\p{L}\p{N}]/u.test(row.name[at - 1]!)) return 2;
  if (at > 0 || words.every((word) => row.name.includes(word))) return 3;
  if (squashed && row.squashed.includes(squashed)) return 3;
  if (row.under && words.every((word) => row.under.includes(word) || row.name.includes(word))) return 4;
  return -1;
}
const RANKS = 5;

interface Filtered {
  rows: LiveChannel[];
  options: Omit<LivePage['options'], 'sources'>;
}

function filter(rows: readonly Row[], spoken: Known['spoken'], filters: LiveFilters, text: string, prefer: readonly string[]): Filtered {
  const phrase = plain(text.trim().replace(/\s+/g, ' '));
  const words = phrase.split(' ').filter(Boolean);
  const squashed = phrase.replace(/[^\p{L}\p{N}+]/gu, '');
  const inCountry = countryTest(filters.countries, spoken);
  const languages = new Set(filters.languages);
  const categories = new Set(filters.categories);
  const first = new Set(filters.countries.length > 0 ? filters.countries : phrase ? prefer : []);

  const counted = { countries: [] as string[], languages: [] as string[], categories: [] as string[] };
  // By how well the name matches, then the countries that come first, each already by name.
  const buckets: LiveChannel[][] = Array.from({ length: RANKS * 2 }, () => []);
  for (const row of rows) {
    const rank = phrase ? rankOf(row, words, phrase, squashed) : 0;
    if (rank < 0) continue;
    const { channel } = row;
    const country = row.everywhere || inCountry(channel);
    const language = languages.size === 0 || languages.has(channel.language);
    const category = categories.size === 0 || channel.categories.some((id) => categories.has(id));
    if (language && category) counted.countries.push(channel.country);
    if (country && category) counted.languages.push(channel.language);
    if (country && language) counted.categories.push(...channel.categories);
    if (!country || !language || !category) continue;
    const ahead = first.size === 0 || row.everywhere || first.has(channel.country);
    buckets[rank * 2 + (ahead ? 0 : 1)]!.push(channel);
  }
  return {
    rows: buckets.flat(),
    options: {
      countries: count(counted.countries),
      languages: count(counted.languages),
      categories: count(counted.categories),
    },
  };
}

/**
 * An extension often does not say where a channel is from. Then it is left out
 * only when its language is known and is heard in none of the countries.
 */
function countryTest(countries: readonly string[], spoken: Known['spoken']): (channel: LiveChannel) => boolean {
  if (countries.length === 0) return () => true;
  const chosen = new Set(countries);
  const heard = new Set(countries.flatMap((country) => [...(spoken.get(country) ?? [])]));
  return ({ country, language }) =>
    country ? chosen.has(country) : !language || heard.size === 0 || heard.has(language);
}

export const filtersOf = (query: LiveQuery): LiveFilters => ({
  countries: query.countries ?? [],
  languages: query.languages ?? [],
  categories: query.categories ?? [],
  sources: query.sources ?? [],
});

export class LiveLists {
  private readonly numbers = new WeakMap<readonly LiveChannel[], number>();
  private readonly names = new Recent<string>(200);
  private counter = 0;
  private readonly known = new Recent<Known>(1);
  private readonly prepared = new WeakMap<readonly LiveChannel[], { open: string; rows: Row[] }>();
  private readonly merged = new Recent<Row[]>(4);
  private readonly results = new Recent<{ filtered: Filtered; sources: LiveSourceOption[]; revision: string }>(12);

  /** `prefer`: the viewer's countries, first among equals in a search by name. */
  page(lists: readonly LiveList[], query: LiveQuery, prefer: readonly string[] = []): LivePageCore {
    const filters = filtersOf(query);
    const text = query.text ?? '';
    const question = JSON.stringify([filters, plain(text.trim()), prefer]);
    const answer =
      (query.revision ? this.results.get(`${query.revision}#${question}`) : undefined) ??
      this.answer(lists, filters, text, prefer, question);

    const offset = query.offset ?? 0;
    return {
      channels: answer.filtered.rows.slice(offset, offset + query.limit),
      offset,
      total: answer.filtered.rows.length,
      revision: answer.revision,
      countries: filters.countries,
      options: { ...answer.filtered.options, sources: answer.sources },
    };
  }

  private answer(lists: readonly LiveList[], filters: LiveFilters, text: string, prefer: readonly string[], question: string) {
    const state = lists.map((list) => `${list.id}:${this.numberOf(list.rows)}`).join('|');
    const revision = this.names.get(state, () => `r${++this.counter}`)!;
    return this.results.get(`${revision}#${question}`, () => {
      const open = lists.flatMap((list) => (list.origin === 'open' ? [this.numberOf(list.rows)] : [])).join();
      const known = this.known.get(open, () => learn(lists))!;
      const rowsOf = (list: LiveList): Row[] => {
        const kept = this.prepared.get(list.rows);
        if (kept?.open === open) return kept.rows;
        const rows = prepare(list, known);
        this.prepared.set(list.rows, { open, rows });
        return rows;
      };
      const chosen = filters.sources.length > 0 ? lists.filter((list) => filters.sources.includes(list.id)) : lists;
      const rows = this.merged.get(`${chosen.map((list) => this.numberOf(list.rows)).join()}/${open}`, () => together(chosen.map(rowsOf)))!;
      return {
        filtered: filter(rows, known.spoken, filters, text, prefer),
        // All a source has, also what an earlier one shows already: choosing it shows that.
        sources: lists
          .filter((list) => list.rows.length > 0)
          .map((list) => ({
            value: list.id,
            name: list.name,
            origin: list.origin,
            count: filter(rowsOf(list), known.spoken, filters, text, prefer).rows.length,
          })),
        revision,
      };
    })!;
  }

  private numberOf(rows: readonly LiveChannel[]): number {
    let number = this.numbers.get(rows);
    if (number === undefined) this.numbers.set(rows, (number = ++this.counter));
    return number;
  }
}
