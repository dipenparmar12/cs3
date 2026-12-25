/** The parts of the protected player's page that need no page. */
import type { MpvTrack } from '../types/mpv.ts';
import type { ProtectedLoad } from './protocol.ts';

export interface VariantLike {
  active?: boolean;
  height?: number | null;
  bandwidth?: number | null;
  videoCodec?: string | null;
}

/**
 * One row per picture height, tallest first, its id being the height.
 *
 * Shaka lists every height once per sound track and per bitrate, and numbers
 * them anew whenever the licence rules some out; a height means the same thing
 * throughout.
 */
export function qualityTracks(variants: readonly VariantLike[]): MpvTrack[] {
  const rows = new Map<number, MpvTrack>();
  for (const variant of variants) {
    const height = variant.height ?? 0;
    if (!height) continue;
    const row = rows.get(height);
    if (row) {
      row.selected ||= Boolean(variant.active);
      continue;
    }
    rows.set(height, {
      id: height,
      type: 'video',
      title: `${height}p`,
      codec: variant.videoCodec ?? undefined,
      isDefault: false,
      isForced: false,
      selected: Boolean(variant.active),
      external: false,
    });
  }
  return [...rows.values()].sort((a, b) => b.id - a.id);
}

/** mpv's `#AARRGGBB` or `#RRGGBB`, as CSS. Anything else is left out. */
function cssColor(value: unknown): string | null {
  const match = /^#([0-9a-f]{2})?([0-9a-f]{6})$/i.exec(String(value));
  if (!match) return null;
  return match[1] ? `#${match[2]}${match[1]}` : `#${match[2]}`;
}

/**
 * The viewer's subtitle appearance, from the same properties mpv is sent.
 *
 * mpv sizes text against a frame 720 lines high, so its number over 720 is a
 * share of the height here (`vh`).
 */
export function cueCss(properties: Record<string, unknown>): string {
  const rules: string[] = ['line-height: 1.3'];
  const size = Number(properties['sub-font-size']);
  if (size > 0) rules.push(`font-size: ${((size / 720) * 100).toFixed(2)}vh`);
  const color = cssColor(properties['sub-color']);
  if (color) rules.push(`color: ${color}`);
  rules.push(`font-weight: ${properties['sub-bold'] === true ? 700 : 400}`);
  rules.push(`background-color: ${cssColor(properties['sub-back-color']) ?? 'transparent'}`);
  const border = Number(properties['sub-border-size']);
  const shadow = Number(properties['sub-shadow-offset']);
  rules.push(
    shadow > 0
      ? 'text-shadow: 0 2px 4px rgba(0, 0, 0, 0.9)'
      : border > 0
        ? 'text-shadow: -1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000, 1px 1px 2px #000'
        : 'text-shadow: none',
  );
  const lift = 100 - Number(properties['sub-pos'] ?? 100);
  return `video::cue { ${rules.join('; ')} }\n` +
    (lift > 0 ? `video::-webkit-media-text-track-container { transform: translateY(-${Math.min(100, lift) * 0.85}%) }` : '');
}

const PLAYREADY = 'com.microsoft.playready';
/** The name Microsoft asks new players to use. The plain one is what manifests say. */
const PLAYREADY_CURRENT = 'com.microsoft.playready.recommendation';

/**
 * Shaka's `drm` settings for the one system the source named, so that a manifest
 * with several never asks another one's server.
 *
 * Shaka looks everything up under the name in the manifest, then asks Windows
 * for the name that `keySystemsMapping` gives.
 */
export function drmSettings(
  request: Pick<ProtectedLoad, 'system' | 'licenseProxy' | 'hasLicenseServer'>,
  options: { serverCertificate?: Uint8Array; currentPlayReady?: boolean } = {},
) {
  const inManifest = request.system === 'widevine' ? 'com.widevine.alpha' : PLAYREADY;
  const renamed = request.system === 'playready' && options.currentPlayReady !== false;
  return {
    preferredKeySystems: [renamed ? PLAYREADY_CURRENT : inManifest],
    keySystemsMapping: renamed ? { [PLAYREADY]: PLAYREADY_CURRENT } : {},
    ...(request.hasLicenseServer ? { servers: { [inManifest]: request.licenseProxy } } : {}),
    ...(options.serverCertificate ? { advanced: { [inManifest]: { serverCertificate: options.serverCertificate } } } : {}),
  };
}

/** Whether Windows here knows PlayReady by its current name. Older ones know only the plain one. */
export async function hasCurrentPlayReady(nav: Pick<Navigator, 'requestMediaKeySystemAccess'>): Promise<boolean> {
  const ask = (name: string) => nav.requestMediaKeySystemAccess(name, [{
    initDataTypes: ['cenc'],
    videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
  }]).then(() => true, () => false);
  return (await ask(PLAYREADY_CURRENT)) || !(await ask(PLAYREADY));
}
