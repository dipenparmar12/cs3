import type { SearchResponse } from '../../src/types/api.ts';
import { judgeProviderHit, type WantedWork } from './providerHitMatch.ts';

/** More than this is no longer "the providers that showed it", just the whole list again. */
export const MAX_SIBLING_ROUTES = 24;

/**
 * The extension pages of the other search-screen rows that are the same work
 * as the one the viewer opened, in the order the screen showed them.
 *
 * Why: the search screen already proved which providers carry this title.
 * Without this, a title opened from one provider fell back to the whole
 * provider list once that provider had nothing, and the providers that had
 * just shown the title waited their turn like any other (dpn, Dec 18).
 *
 * Strict on purpose. A row joins only on a matching IMDb id, or on a matching
 * title whose year both sides state: a namesake asked first would only push
 * the right providers back, and an unproven row is still reached by the
 * normal walk if the siblings have nothing.
 */
export function siblingRoutes(
  rows: readonly SearchResponse[],
  opened: string,
  wanted: WantedWork,
  cap = MAX_SIBLING_ROUTES,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>([opened]);
  for (const row of rows) {
    if (out.length >= cap) break;
    const urls = [row.url, ...(row.alternates ?? []).map((alternate) => alternate.url)]
      .filter((url) => url.startsWith('cs3ext://') && !seen.has(url));
    if (!urls.length || !sameWork(wanted, row)) continue;
    for (const url of urls) {
      if (out.length >= cap) break;
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

function sameWork(wanted: WantedWork, row: SearchResponse): boolean {
  const verdict = judgeProviderHit(wanted, row);
  if (verdict.kind !== 'match') return false;
  if (verdict.basis === 'imdb') return true;
  return wanted.year !== undefined && row.year !== undefined && Math.abs(wanted.year - row.year) <= 1;
}
