/**
 * The preferences the window keeps in its own storage, as a backup sees them.
 *
 * Most settings live in the main process. A few are read before the first
 * frame, or belong to one screen, and stay in `localStorage`: the theme, the
 * technical details switch, hidden home rows, table columns. They were in no
 * backup, so a restored app came back in someone else's colours.
 *
 * Only what is listed here travels. Where a tray was dragged to, a window's
 * size and which prompt was answered describe this computer, not the person.
 */

/** One for the whole computer. */
const SHARED_KEYS: Readonly<Record<string, string>> = {
  'cs3.appearance.v1': 'Theme and appearance',
  'cs3.experienceMode': 'Technical details',
  cs3_extensions_view: 'Extensions view',
  'cs3:sourcePanel:showFilterBar': 'Filters over the source list',
};

/** One for each viewer profile, stored through `profileStorage`. */
const OWN_KEYS: Readonly<Record<string, string>> = {
  home_hidden_rows: 'Home rows you hid',
  home_include_anime: 'Anime rows on Home',
  home_continue_watching_collapsed: 'Continue Watching folded',
  home_hero_hidden: 'Banner on Home',
  'cs3.detailSections.collapsed': 'Folded sections on title pages',
  'cs3.player.timeDisplay': 'How the player shows time',
  'cs3.extensions.details': 'Where extension details open',
  'cs3.extensions.installedView': 'Extensions list layout',
};

/** Columns, order and view of each table: `cs3.table.<name>`. One for each profile. */
const TABLE_PREFIX = 'cs3.table.';

/** A value longer than this is not a preference. */
const MAX_VALUE = 20_000;

const isTableKey = (key: string) =>
  key.startsWith(TABLE_PREFIX) && key.length > TABLE_PREFIX.length && !key.includes('@');

export function isViewPref(key: string): boolean {
  return Object.hasOwn(SHARED_KEYS, key) || Object.hasOwn(OWN_KEYS, key) || isTableKey(key);
}

export function describeViewPref(key: string): string {
  return SHARED_KEYS[key] ?? OWN_KEYS[key] ?? `Table layout: ${key.slice(TABLE_PREFIX.length).replace(/[._-]+/g, ' ')}`;
}

/** Keeps known keys with text values; for a file, and for what the window sends. */
export function cleanViewPrefs(value: unknown): Record<string, string> {
  const kept: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return kept;
  for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
    if (isViewPref(key) && typeof text === 'string' && text.length <= MAX_VALUE) kept[key] = text;
  }
  return kept;
}

/** The name one preference has in the window's storage for a profile (`profileStorage.ts`). */
const storedName = (key: string, suffix: string) => (Object.hasOwn(SHARED_KEYS, key) ? key : `${key}${suffix}`);

/**
 * Reads this window's preferences for one viewer profile. `suffix` is what
 * `profileStorage` puts after that profile's keys: nothing for the default one.
 */
export function readViewPrefs(storage: Pick<Storage, 'getItem' | 'key' | 'length'>, suffix: string): Record<string, string> {
  const found: Record<string, unknown> = {};
  for (const key of [...Object.keys(SHARED_KEYS), ...Object.keys(OWN_KEYS)]) {
    found[key] = storage.getItem(storedName(key, suffix));
  }
  for (let i = 0; i < storage.length; i++) {
    const stored = storage.key(i);
    if (!stored?.startsWith(TABLE_PREFIX) || !stored.endsWith(suffix)) continue;
    // Another profile's table keeps its `@id` and is refused by `isViewPref`.
    found[stored.slice(0, stored.length - suffix.length)] = storage.getItem(stored);
  }
  return cleanViewPrefs(found);
}

/**
 * Writes what a restore decided; `null` puts one back to its default.
 *
 * `announce` hears each one written, by its stored name. A window gets no
 * `storage` event for its own writes, and the theme keeps the viewer's choices
 * in memory: unannounced, the next move of the sidebar would write the old
 * theme over the restored one.
 */
export function applyViewPrefs(
  changes: Record<string, string | null>,
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  suffix: string,
  announce?: (storedKey: string, value: string | null) => void
): void {
  for (const [key, value] of Object.entries(changes)) {
    if (!isViewPref(key)) continue;
    const stored = storedName(key, suffix);
    if (value === null) storage.removeItem(stored);
    else storage.setItem(stored, value);
    announce?.(stored, value);
  }
}
