/** The parts of the protected player's page that need no page. */
import type { MpvTrack } from '../types/mpv.ts';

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
