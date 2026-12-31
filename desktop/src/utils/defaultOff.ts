/**
 * Extensions and providers that are off until the viewer turns them on.
 *
 * Some extensions are front ends to general video platforms — YouTube and its
 * playlist and channel providers, Dailymotion, PeerTube, Twitch, the Internet
 * Archive's uploads — rather than film and series catalogues. Asked on every search they answer every query
 * with something (a trailer, a reaction video, a fan upload), and those rows
 * crowd out the release the viewer was looking for. CloudStream is not a
 * YouTube client, so they start switched off: left out of region set-up, bulk
 * installs and bulk enables, and out of search, until the viewer enables one
 * by itself. That enable is then theirs and sticks.
 *
 * This is a *default*, kept apart from the viewer's own exclusions
 * (`cs3_disabled_extensions`, `cs3_bulk_excluded_extensions`): the stored
 * record is the opposite list, the items the viewer has allowed
 * (`DEFAULT_OFF_ALLOWED_KEY`), so turning one on never edits what they
 * excluded, and a platform added to the table later is off without anyone
 * opting out of it.
 *
 * Shared by both processes (the gate in `PluginManager`, the planners in the
 * renderer), so the two cannot disagree about which items it covers. Matched
 * on names only, never on descriptions: "T18 programmes and Dailymotion
 * replays" is a French TV catalogue, not Dailymotion.
 */

/** Datastore key: `ext:<internalName>`, `provider:<name>` and `native:<id>` the viewer allowed. */
export const DEFAULT_OFF_ALLOWED_KEY = 'cs3_default_off_allowed';

export type DefaultOffPlatform =
  | 'youtube'
  | 'dailymotion'
  | 'peertube'
  | 'twitch'
  | 'kick'
  | 'vimeo'
  | 'internet-archive'
  | 'other-video';

interface PlatformRule {
  id: DefaultOffPlatform;
  label: string;
  test: RegExp;
}

/**
 * One row per platform. A name matches when any rule does; the label is what
 * the viewer is told ("YouTube", not a pattern).
 *
 * - YouTube: `YoutubeProvider`, `YouTube`, `YouTubeDiziFilm`, its playlist and
 *   channel providers, and the front ends that serve its data (SmartTube,
 *   Invidious, NewPipe, Piped).
 * - Internet Archive: the built-in provider and the extensions for the same
 *   site, but not every "Archive" ("Vilibazmio Archive" is a film catalogue).
 * - Kick: `KickTR`, "KICK Türkiye", but never `Kickassanime`.
 */
const PLATFORM_RULES: PlatformRule[] = [
  { id: 'youtube', label: 'YouTube', test: /you\s*tube|smart\s*tube|invidious|new\s*pipe|\bpiped\b/i },
  { id: 'dailymotion', label: 'Dailymotion', test: /daily\s*motion/i },
  { id: 'peertube', label: 'PeerTube', test: /peer\s*tube|sepia\s*search/i },
  { id: 'twitch', label: 'Twitch', test: /twitch/i },
  { id: 'kick', label: 'Kick', test: /^kick(?!\s*ass)(?:\b|tr\b|[\s_-])/i },
  { id: 'vimeo', label: 'Vimeo', test: /vimeo/i },
  { id: 'internet-archive', label: 'Internet Archive', test: /internet\s*archive|^archive\.org/i },
  { id: 'other-video', label: 'Video platform', test: /\b(rumble|odysee|bitchute|dlive)\b/i },
];

/** Names are asked about on every gate check; the answer never changes. */
const memo = new Map<string, DefaultOffPlatform | null>();

function platformOf(name: string): DefaultOffPlatform | null {
  const known = memo.get(name);
  if (known !== undefined) return known;
  const found = PLATFORM_RULES.find((candidate) => candidate.test.test(name))?.id ?? null;
  if (memo.size > 5000) memo.clear();
  memo.set(name, found);
  return found;
}

/** The platform a name belongs to, or null when it is an ordinary catalogue. */
export function defaultOffPlatform(...names: Array<string | null | undefined>): DefaultOffPlatform | null {
  for (const raw of names) {
    const name = String(raw ?? '').trim();
    if (!name) continue;
    const platform = platformOf(name);
    if (platform) return platform;
  }
  return null;
}

/** What the gate needs of the stored allowances: a `Set`, or the store itself. */
export interface AllowedKeys {
  has(key: string): boolean;
}

/** "YouTube", "Dailymotion" — for the label beside a switch that is off by default. */
export function defaultOffLabel(platform: DefaultOffPlatform): string {
  return PLATFORM_RULES.find((rule) => rule.id === platform)?.label ?? 'Video platform';
}

/** Whether an extension (by its catalogue entry or installed record) is off by default. */
export function isDefaultOffExtension(plugin: { internalName?: string; name?: string }): boolean {
  return defaultOffPlatform(plugin.internalName, plugin.name) !== null;
}

/** Whether a provider, by the name it registers, is off by default. */
export function isDefaultOffProvider(name: string | null | undefined): boolean {
  return defaultOffPlatform(name) !== null;
}

export const allowedExtensionKey = (internalName: string): string => `ext:${internalName}`;
export const allowedProviderKey = (name: string): string => `provider:${name}`;
export const allowedNativeKey = (id: string): string => `native:${id}`;

/**
 * Whether an extension is held off right now: it is a video platform and the
 * viewer has not allowed it. `allowed` is the stored list (or a set of it).
 */
export function extensionHeldOff(
  plugin: { internalName?: string; name?: string },
  allowed: AllowedKeys
): boolean {
  if (!isDefaultOffExtension(plugin)) return false;
  return !allowed.has(allowedExtensionKey(String(plugin.internalName ?? '')));
}

/** The same for a provider registered by an extension. */
export function providerHeldOff(name: string, allowed: AllowedKeys): boolean {
  return isDefaultOffProvider(name) && !allowed.has(allowedProviderKey(name));
}

/**
 * Whether a provider registered by `extension` is held off. When the extension
 * is itself a video platform, the extension's allowance decides for every
 * provider it registers (YouTube's playlist and channel providers come with
 * it); otherwise a provider that is one is decided by its own name.
 */
export function providerHeldOffIn(
  extension: { internalName?: string; name?: string },
  providerName: string,
  allowed: AllowedKeys
): boolean {
  if (isDefaultOffExtension(extension)) return extensionHeldOff(extension, allowed);
  return providerHeldOff(providerName, allowed);
}

/** "Off by default: YouTube. Turn it on to include it in search." */
export function defaultOffReason(platform: DefaultOffPlatform | null): string {
  const label = platform ? defaultOffLabel(platform) : 'Video platform';
  return `Off by default (${label}). Turn it on to include it in search.`;
}
