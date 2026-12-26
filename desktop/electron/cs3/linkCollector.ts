import type { ExtractorLink } from '../../src/types/api';
import { hasAddress, mapProviderLink } from './providerLinks.ts';

/** The first link is told at once, the next ones together, this far apart. */
const GROUP_MS = 250;

/**
 * One site's links, as it finds them.
 *
 * Measured on three sites: the first link after about a second, the last after
 * 10 to 27 s, the end of the call after 31 to 50 s. What a site gave counts,
 * even when it then breaks or runs out of time.
 */
export class LinkCollector {
  public readonly links: ExtractorLink[] = [];
  /** When the first link came: how fast the site is for a viewer. */
  public firstAt?: number;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly provider: string;
  private readonly tell: (links: ExtractorLink[]) => void;

  constructor(provider: string, tell: (links: ExtractorLink[]) => void) {
    this.provider = provider;
    this.tell = tell;
  }

  public add(raw: Record<string, unknown>): void {
    const link = mapProviderLink(raw, this.provider);
    if (!hasAddress(link)) return;
    this.links.push(link);
    if (this.firstAt === undefined) {
      this.firstAt = Date.now();
      this.tell([...this.links]);
    } else {
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        this.tell([...this.links]);
      }, GROUP_MS);
    }
  }

  /** The whole answer is here, so nothing more is told. */
  public stop(): void {
    clearTimeout(this.timer);
  }
}
