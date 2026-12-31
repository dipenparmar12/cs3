/**
 * "Find a setting" — which rows a query leaves on the settings screen.
 *
 * The screen is grouped by subject, which is right for browsing and wrong for
 * the other thing people do here: looking for a setting they half remember by a
 * word that is not its label. "DNS" is not the label of anything; it is in the
 * explanation behind the ⓘ on the Connection section. So a row matches on its
 * label, its short note, its explanation and any extra keywords it declares,
 * and every word of the query has to appear somewhere in that text.
 *
 * People also search in their own words: "captions" for subtitles, "kids" for
 * adult content, "space" for storage, "won't load" for the connection. The
 * synonym groups below carry those, so the labels can stay plain without
 * every row listing every way to say the same thing.
 *
 * Pure, and in a `.ts` for `settingsLevel.ts`'s reason: Node's type stripping
 * cannot load JSX, and this is the half worth testing. Explanations are React
 * nodes, so `textOf` walks them structurally — strings, numbers, arrays and an
 * element's `props.children` — without importing React.
 */

/** The readable text inside a React node, as one string. */
export function textOf(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node === 'object' && 'props' in (node as Record<string, unknown>)) {
    const props = (node as { props?: { children?: unknown } }).props;
    return textOf(props?.children);
  }
  return '';
}

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/**
 * Words people use for the same setting. Each group is symmetric: typing any
 * word in it also finds the others, and a word in two groups finds both. Kept
 * to whole subjects a viewer would name, not to the app's own vocabulary,
 * and matched only at the start of a word, so "cc" finds "captions" but a
 * synonym never matches the middle of an unrelated word.
 */
const SYNONYM_GROUPS: string[][] = [
  ['subtitle', 'caption', 'cc', 'srt'],
  ['audio', 'sound', 'volume', 'mute', 'loud', 'quiet', 'surround', 'atmos', 'passthrough', 'bitstream', 'receiver', 'soundbar', 'hdmi'],
  ['language', 'region', 'country', 'locale'],
  ['size', 'bigger', 'smaller', 'larger', 'font'],
  ['colour', 'color'],
  ['download', 'offline'],
  ['folder', 'directory', 'location', 'path'],
  ['delete', 'remove', 'erase', 'clear', 'wipe', 'forget'],
  ['private', 'privacy', 'incognito', 'history', 'tracking'],
  ['adult', 'nsfw', 'porn', 'explicit', 'mature', 'parental', 'kids', 'children', 'family', '18'],
  // Two groups, not one: "blocked sites" is about a site the provider stops,
  // and folding "connection" into it found every row mentioning a
  // "multi-connection" download. VPN and ISP belong to both.
  ['blocked', 'block', 'isp', 'dns', 'vpn', 'censor', 'unreachable'],
  ['connection', 'internet', 'network', 'online', 'wifi', 'vpn', 'isp'],
  ['quality', 'resolution', 'hd', '4k', '1080p', '720p', 'uhd', 'hdr', 'dolby', 'tonemap'],
  ['drm', 'widevine', 'playready', 'clearkey', 'encrypted', 'compatibility', 'codec', 'format'],
  ['speed', 'faster', 'slower'],
  ['update', 'upgrade', 'version', 'release'],
  ['backup', 'export', 'import', 'restore', 'transfer', 'migrate'],
  ['shortcut', 'hotkey', 'keyboard', 'keys'],
  ['player', 'vlc', 'mpv', 'external'],
  ['minimise', 'minimize', 'mini', 'pip', 'float', 'floating', 'top'],
  ['storage', 'space', 'disk', 'cache', 'gb'],
  ['support', 'donate', 'donation', 'sponsor', 'tip', 'contribute', 'coffee'],
  ['torrent', 'magnet'],
  ['source', 'provider', 'extension', 'site', 'indexer', 'addon'],
  ['repair', 'fix', 'broken', 'problem', 'error', 'crash', 'bug', 'troubleshoot', 'missing', 'install'],
  ['home', 'homepage', 'start'],
  ['buffering', 'stutter', 'lag', 'choppy', 'smooth', 'performance', 'decoding'],
];

const SYNONYMS: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const group of SYNONYM_GROUPS) {
    for (const word of group) {
      const others = group.filter((other) => other !== word);
      map.set(word, [...new Set([...(map.get(word) ?? []), ...others])]);
    }
  }
  return map;
})();

/** "Only what I changed" is a search that only a changed row answers (`SettingRow`). */
export const CHANGED_QUERY = 'is:changed';

/**
 * The forms of a typed word worth looking for: as typed, without a plural
 * "s", without "ing". "subtitles" finds "Subtitle size"; "downloading" finds
 * "Download folder".
 */
function stems(word: string): string[] {
  const forms = [word];
  if (word.length > 3 && word.endsWith('s')) forms.push(word.slice(0, -1));
  if (word.length > 5 && word.endsWith('ing')) forms.push(word.slice(0, -3));
  return forms;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `word` begins a word in `haystack`. */
function startsAWord(haystack: string, word: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${escape(word)}`).test(haystack);
}

/** Whether one typed word is found: as typed anywhere, or as a synonym at the start of a word. */
function wordFound(haystack: string, word: string): boolean {
  const forms = stems(word);
  if (forms.some((form) => haystack.includes(form))) return true;
  return forms.some((form) =>
    (SYNONYMS.get(form) ?? []).some((synonym) => startsAWord(haystack, synonym))
  );
}

/**
 * Whether every word of `query` appears in any of `texts`, in the viewer's
 * words or the app's.
 *
 * An empty query matches everything, so the screen with nothing typed is the
 * ordinary screen.
 */
export function matchesSettingQuery(query: string, ...texts: unknown[]): boolean {
  const words = fold(query)
    .replace(/[’']/g, '')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(texts.map(textOf).join(' '));
  return words.every((word) => wordFound(haystack, word));
}

/**
 * Where in `text` the query was found, as [start, end) ranges, merged and in
 * order: the typed words (and their plain stems) anywhere, synonyms only at
 * the start of a word — the same test `matchesSettingQuery` uses.
 *
 * For marking the match in a row's label, so a result shows why it is there
 * ("cc" lights up "Captions"). Empty when nothing in `text` itself matched
 * (the row was found by its explanation or keywords), and when folding
 * changed the text's length, where positions in the folded text would not
 * line up with the label.
 */
export function matchRanges(text: string, query: string): Array<[number, number]> {
  const words = fold(query)
    .replace(/[’']/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const haystack = fold(text);
  if (words.length === 0 || haystack.length !== text.length) return [];
  const ranges: Array<[number, number]> = [];
  const collect = (needle: string, atWordStart: boolean) => {
    if (!needle) return;
    const pattern = new RegExp(atWordStart ? `(^|[^a-z0-9])(${escape(needle)})` : `()(${escape(needle)})`, 'g');
    for (const match of haystack.matchAll(pattern)) {
      const start = (match.index ?? 0) + match[1].length;
      ranges.push([start, start + needle.length]);
    }
  };
  for (const word of words) {
    for (const form of stems(word)) {
      collect(form, false);
      for (const synonym of SYNONYMS.get(form) ?? []) collect(synonym, true);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}
