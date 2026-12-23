/**
 * The channels of the viewer's own extensions, for the Live TV screen.
 *
 * An extension that carries live channels publishes them the way every
 * extension publishes films: as rows on its home page. A platform extension
 * registers one provider per platform (JioTV, Sony…), and each answers one
 * unnamed row with its whole page: a list per heading (News, Sports, Pakistan).
 * Those are read here once and kept, so the screen lists them beside the
 * built-in sources and plays them like any other result.
 */
import type { SearchResponse } from '../../src/types/api.ts';
import type { LiveChannel } from '../../src/types/live.ts';
import type { LiveList } from './liveChannels.ts';
import { readHeading } from './liveHeadings.ts';

const KEEP_MS = 10 * 60_000;
/** Extensions read side by side; each may still have to be loaded first. */
const AT_ONCE = 3;
const MAX_SECTIONS = 24;
const MAX_PAGES = 3;

/** On a site that also has films, the rows that say they are live, or else its first one. */
const LIVE_SECTION = /\b(?:live\w*|tv|iptv|channels?|canal(?:es|i)?|kanal(?:lar)?|en vivo|en direct|ao vivo|diretta)\b/i;

/** A row that is live whatever its items are marked as: ZDF calls its livestreams films. */
const ALL_LIVE = /\blive[ -]?(?:streams?|tv|channels?)\b/i;

interface Section {
  name: string;
  data: string;
  horizontalImages?: boolean;
}

interface Provider {
  name: string;
  lang?: string;
  supportedTypes: string[];
}

export interface LiveExtensionHost {
  /** Enabled extensions' providers. */
  providers(): Provider[];
  sections(provider: string): Promise<{ sections: Section[] }>;
  page(
    provider: string,
    section: Section,
    page: number
  ): Promise<{ items: SearchResponse[]; lists?: Array<{ name: string; items: SearchResponse[] }>; hasNext?: boolean }>;
}

interface Reading {
  rows: LiveChannel[];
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
  private readonly readings = new Map<string, Reading>();
  private readonly waiting: Array<() => Promise<void>> = [];
  private running = 0;

  constructor(host: LiveExtensionHost) {
    this.host = host;
  }

  /** What is known now. Reading goes on behind it, so one slow site never holds the screen. */
  public lists(): LiveList[] {
    return this.host
      .providers()
      .filter(({ supportedTypes }) => supportedTypes.includes('Live') && !supportedTypes.includes('NSFW'))
      .map((provider) => {
        const { rows, reading } = this.reading(provider);
        return {
          id: `ext:${provider.name}`,
          name: provider.name,
          origin: 'extension',
          rows,
          language: languageName(provider.lang),
          pending: reading,
        };
      });
  }

  private reading(provider: Provider): Reading {
    const known = this.readings.get(provider.name);
    if (known && (known.reading || Date.now() - known.readAt < KEEP_MS)) return known;
    const reading: Reading = { rows: known?.rows ?? [], readAt: 0, reading: true };
    this.readings.set(provider.name, reading);
    // On a first reading channels show as they come. Later the old ones stay
    // until the new are complete: addresses can change with each reading.
    const show = known ? undefined : (rows: LiveChannel[]) => (reading.rows = rows);
    this.waiting.push(() =>
      this.read(provider, show)
        .then((rows) => {
          if (rows.length > 0 || !known) reading.rows = rows;
        })
        .catch(() => undefined) // the plugin manager has recorded why
        .finally(() => {
          reading.reading = false;
          reading.readAt = Date.now();
        })
    );
    this.next();
    return reading;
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

  private async read(provider: Provider, show?: (rows: LiveChannel[]) => void): Promise<LiveChannel[]> {
    const found = new Map<string, LiveChannel>();
    const onlyLive = provider.supportedTypes.every((type) => type === 'Live');
    const { sections } = await this.host.sections(provider.name);
    const named = sections.filter((section) => onlyLive || LIVE_SECTION.test(section.name));
    for (const section of (named.length > 0 ? named : sections.slice(0, 1)).slice(0, MAX_SECTIONS)) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const before = found.size;
        const answer = await this.host.page(provider.name, section, page);
        for (const { name, items } of answer.lists?.length ? answer.lists : [{ name: section.name, items: answer.items }]) {
          const heading = (name || section.name).trim();
          const allLive = onlyLive || ALL_LIVE.test(section.name) || ALL_LIVE.test(heading);
          const says = readHeading(heading);
          for (const item of items) {
            if (!item.name || (!allLive && item.type !== 'Live') || found.has(item.url)) continue;
            found.set(item.url, { ...item, ...says, type: 'Live', group: heading || undefined });
          }
        }
        // A site that ignores the page number answers the first page again.
        if (!answer.hasNext || found.size === before) break;
      }
      show?.([...found.values()]);
    }
    return [...found.values()];
  }
}
