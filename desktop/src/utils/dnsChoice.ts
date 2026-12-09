/**
 * The connection page's one menu: which DNS the app uses, as a single choice.
 *
 * Stored settings are a mode and a server list (`electron/networkSettings.ts`);
 * the menu is a name. This is the translation in both directions, pure so it
 * can be tested — the old screen got it wrong without anyone noticing: it
 * labelled "Use my system settings" as the default when the default has been
 * encrypted lookup through Cloudflare and Google since 2026-10, and a fresh
 * install therefore showed no option selected at all.
 *
 * Shared with the main process, which takes its default from here, so the
 * menu's "Recommended" and the stored default cannot drift apart.
 */

export type DnsMode = 'system' | 'automatic' | 'secure';

export interface DnsSettingsShape {
  dnsMode: DnsMode;
  dnsServers: string[];
}

export interface DnsPresetShape {
  id: string;
  servers: string[];
  filtered?: boolean;
}

/** The out-of-the-box servers, in preference order. */
export const RECOMMENDED_DNS_SERVERS: readonly string[] = [
  'https://cloudflare-dns.com/dns-query',
  'https://dns.google/dns-query',
];

/** Menu values that are not a preset id. */
export const DNS_CHOICE_RECOMMENDED = 'recommended';
export const DNS_CHOICE_SYSTEM = 'system';
export const DNS_CHOICE_CUSTOM = 'custom';

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Which menu entry the stored settings are. */
export function dnsChoiceFor(settings: DnsSettingsShape, presets: readonly DnsPresetShape[]): string {
  if (settings.dnsMode === 'system' || settings.dnsServers.length === 0) return DNS_CHOICE_SYSTEM;
  if (sameList(settings.dnsServers, RECOMMENDED_DNS_SERVERS)) return DNS_CHOICE_RECOMMENDED;
  const preset = presets.find((entry) => sameList(entry.servers, settings.dnsServers));
  return preset ? preset.id : DNS_CHOICE_CUSTOM;
}

/**
 * What to store for a menu entry. `null` for an entry that cannot be stored
 * yet (Custom before an address is typed, or an unknown id).
 *
 * Strict mode survives a change of server: it is a separate choice the viewer
 * made on purpose, and switching it off silently because they picked a
 * different resolver would undo the one setting that defeats a block. Moving to
 * the system resolver ends it, because strict mode has no meaning there.
 */
export function settingsForChoice(
  choice: string,
  current: DnsSettingsShape,
  presets: readonly DnsPresetShape[],
  customServer = ''
): DnsSettingsShape | null {
  const mode: DnsMode = current.dnsMode === 'secure' ? 'secure' : 'automatic';
  if (choice === DNS_CHOICE_SYSTEM) return { dnsMode: 'system', dnsServers: [] };
  if (choice === DNS_CHOICE_RECOMMENDED) return { dnsMode: mode, dnsServers: [...RECOMMENDED_DNS_SERVERS] };
  if (choice === DNS_CHOICE_CUSTOM) {
    const server = customServer.trim();
    return isDohAddress(server) ? { dnsMode: mode, dnsServers: [server] } : null;
  }
  const preset = presets.find((entry) => entry.id === choice);
  return preset ? { dnsMode: mode, dnsServers: [...preset.servers] } : null;
}

/** A DNS-over-HTTPS address has to be https; anything else would never resolve. */
export function isDohAddress(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && url.hostname.length > 0;
  } catch {
    return false;
  }
}
