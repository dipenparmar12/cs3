/**
 * Quick settings: a few settings pages opened over whatever is on screen.
 *
 * The Settings screen replaces the view it is opened from, so changing the
 * subtitle size meant leaving the title you were on (or the film you were
 * watching) and finding your way back. The settings people reach for while
 * doing something else open in a dialog instead, and what was behind it is
 * still there when it closes.
 *
 * Only pages that are whole, self-contained components are offered: they load
 * their own values and save as they change, so the dialog and the Settings
 * screen draw the same component and cannot disagree. Pages whose controls
 * live inside the Settings screen itself (Downloads, Sources, Storage) are one
 * click away through "All settings".
 *
 * Pure, and a `.ts`, so Node's type stripping can test it (`settingsLevel.ts`
 * explains why JSX cannot live here).
 */

export type SettingsPageId =
  | 'general'
  | 'appearance'
  | 'player'
  | 'subtitles'
  | 'downloads'
  | 'sources'
  | 'privacy'
  | 'storage'
  | 'help'
  | 'shortcuts'
  | 'about';

export type QuickSettingsPageId = 'appearance' | 'player' | 'subtitles' | 'privacy';

/** Where the page used last is kept, so the dialog reopens where it was left. */
export const QUICK_SETTINGS_LAST_PAGE_KEY = 'cs3_quick_settings_page';

/** In the order the dialog lists them. */
export const QUICK_SETTINGS_PAGES: readonly QuickSettingsPageId[] = [
  'subtitles',
  'player',
  'appearance',
  'privacy',
];

export function isQuickSettingsPage(id: unknown): id is QuickSettingsPageId {
  return typeof id === 'string' && (QUICK_SETTINGS_PAGES as readonly string[]).includes(id);
}

/**
 * Which page the dialog opens on.
 *
 * With a video on screen, subtitles are what people adjust mid-film, unless
 * they last went to Playback while watching. Otherwise the page used last,
 * and Appearance the first time.
 */
export function initialQuickSettingsPage(options: {
  playerOnScreen: boolean;
  last?: unknown;
}): QuickSettingsPageId {
  const last = isQuickSettingsPage(options.last) ? options.last : undefined;
  if (options.playerOnScreen) return last === 'player' ? 'player' : 'subtitles';
  return last ?? 'appearance';
}

/** The keys that matter for the shortcut, as a keydown event carries them. */
export interface ShortcutKeys {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Ctrl+Shift+, (Cmd+Shift+, on macOS) opens quick settings.
 *
 * Beside Ctrl+, , which opens the whole Settings screen. Matched on `code`
 * as well as `key`, because with Shift held most layouts report "<" for the
 * comma key.
 */
export function isQuickSettingsShortcut(event: ShortcutKeys): boolean {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return false;
  return event.code === 'Comma' || event.key === ',' || event.key === '<';
}
