/**
 * The channels of the viewer's own extensions, for the Live TV screen.
 *
 * An extension that carries live channels publishes them the way every
 * extension publishes films: as rows on its home page. Those rows are read here
 * once and kept, so the screen lists them beside the built-in sources and plays
 * them like any other result.
 */
import type { SearchResponse } from '../../src/types/api.ts';
import type { LiveChannel, LivePage, LiveQuery } from '../../src/types/live.ts';
import { channelKey, livePage } from './liveChannels.ts';

const KEEP_MS = 10 * 60_000;
/** Extensions read side by side; each may still have to be loaded first. */
const AT_ONCE = 3;
const MAX_SECTIONS = 12;

/** On a site that also has films, the rows that say they are live, or else its first one. */
const LIVE_SECTION = /\b(?:live\w*|tv|iptv|channels?|canal(?:es|i)?|kanal(?:lar)?|en vivo|en direct|ao vivo|diretta)\b/i;

/** A row that is live whatever its items are marked as: ZDF calls its livestreams films. */
const ALL_LIVE = /\blive[ -]?(?:streams?|tv|channels?)\b/i;

interface Section {
  name: string;
  data: string;
  horizontalImages?: boolean;
}

export interface LiveExtensionHost {
  /** Enabled extensions' providers. */
  providers(): Array<{ name: string; lang?: string; supportedTypes: string[] }>;
  sections(provider: string): Promise<{ sections: Section[] }>;
  page(provider: string, section: Section): Promise<{ items: SearchResponse[] }>;
}

export interface LiveSource {
  id: string;
  name: string;
  live(query: LiveQuery, signal: AbortSignal): Promise<LivePage>;
}

export interface ExtensionSource {
  id: string;
  name: string;
  /** `listed` is what earlier sources show already; this one's channels are added to it. */
  live(query: LiveQuery, listed: Set<string>): LivePage;
}

interface List {
  rows: Map<string, LiveChannel>;
  readAt: number;
  reading: boolean;
}

const languages = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });
function languageName(code: string | undefined): string {
  try {
    return (code && languages.of(code)) || '';
  } catch {
    return ''; // "un", "multi": not a language
  }
}

export class ExtensionChannels {
  private readonly host: LiveExtensionHost;
  private readonly lists = new Map<string, List>();
  private readonly waiting: Array<() => Promise<void>> = [];
  private running = 0;

  constructor(host: LiveExtensionHost) {
    this.host = host;
  }

  public sources(): ExtensionSource[] {
    return this.host
      .providers()
      .filter(({ supportedTypes }) => supportedTypes.includes('Live') && !supportedTypes.includes('NSFW'))
      .filter(({ name }) => !this.foundEmpty(name))
      .map((provider) => ({
        id: `ext:${provider.name}`,
        name: provider.name,
        live: (query, listed) => {
          const list = this.list(provider);
          const chosen = query.source === `ext:${provider.name}`;
          // An extension says nothing of countries, so one country's list leaves its channels out.
          const shown = chosen || query.text?.trim() || query.country === '';
          const rows = shown ? [...list.rows.values()].filter((row) => chosen || !listed.has(channelKey(row.name))) : [];
          for (const row of rows) listed.add(channelKey(row.name));
          return { ...livePage(rows, { ...query, country: '' }), countries: [], pending: list.reading };
        },
      }));
  }

  /** Read just now and without channels: nothing to choose, until it is due to be read again. */
  private foundEmpty(name: string): boolean {
    const list = this.lists.get(name);
    return Boolean(list && !list.reading && list.rows.size === 0 && Date.now() - list.readAt < KEEP_MS);
  }

  /** What is known now. Reading goes on behind it, so one slow site never holds the screen. */
  private list(provider: { name: string; lang?: string; supportedTypes: string[] }): List {
    const known = this.lists.get(provider.name);
    if (known && (known.reading || Date.now() - known.readAt < KEEP_MS)) return known;
    const list: List = { rows: known?.rows ?? new Map(), readAt: 0, reading: true };
    this.lists.set(provider.name, list);
    this.waiting.push(() =>
      this.read(provider, list)
        .catch(() => undefined) // the plugin manager has recorded why
        .finally(() => {
          list.reading = false;
          list.readAt = Date.now();
        })
    );
    this.next();
    return list;
  }

  private next(): void {
    while (this.running < AT_ONCE && this.waiting.length > 0) {
      this.running++;
      void this.waiting.shift()!().finally(() => {
        this.running--;
        this.next();
      });
    }
  }

  private async read(provider: { name: string; lang?: string; supportedTypes: string[] }, list: List): Promise<void> {
    const onlyLive = provider.supportedTypes.every((type) => type === 'Live');
    const { sections } = await this.host.sections(provider.name);
    const named = sections.filter((section) => onlyLive || LIVE_SECTION.test(section.name));
    for (const section of (named.length > 0 ? named : sections.slice(0, 1)).slice(0, MAX_SECTIONS)) {
      const { items } = await this.host.page(provider.name, section);
      for (const item of items) {
        if (!onlyLive && item.type !== 'Live' && !ALL_LIVE.test(section.name)) continue;
        list.rows.set(item.url, { ...item, type: 'Live', country: '', language: languageName(provider.lang), categories: [] });
      }
    }
  }
}
