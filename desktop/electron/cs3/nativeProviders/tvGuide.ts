/** A programme guide (XMLTV), read as it arrives: some run to hundreds of megabytes. */
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import type { LiveProgramme } from '../../../src/types/live.ts';

/** By the guide's own channel name, in lower case; each channel's programmes in order. */
export type TvGuide = Record<string, LiveProgramme[]>;

/** A guide is fetched once a day; this much ahead lasts until the next one, and past a late one. */
const AHEAD_MS = 36 * 60 * 60 * 1000;
const TIMEOUT_MS = 180_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (text: string): string =>
  text
    .replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, '$1')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) =>
      name ? (ENTITIES[name] ?? whole) : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))
    )
    .trim();

/** `20261222180000 +0100`; without an offset it is UTC. */
export function guideTime(value: string | undefined): number {
  const m = value?.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*(?:([+-])(\d\d):?(\d\d))?/);
  if (!m) return NaN;
  const offset = m[7] ? (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) : 0;
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)) - offset * 60_000;
}

/** What `wanted` channels show from now on. */
export async function readGuide(
  chunks: AsyncIterable<Uint8Array>,
  wanted: ReadonlySet<string>,
  now = Date.now()
): Promise<TvGuide> {
  const guide: TvGuide = {};
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of chunks) {
    text += decoder.decode(chunk, { stream: true });
    const parts = text.split('</programme>');
    text = parts.pop()!;
    for (const part of parts) {
      const tag = part.match(/<programme\s([^>]*)>/);
      if (!tag) continue;
      const attribute = (name: string) => tag[1]!.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`))?.[1];
      const channel = plain(attribute('channel') ?? '').toLowerCase();
      if (!wanted.has(channel)) continue;
      const start = guideTime(attribute('start'));
      const stop = guideTime(attribute('stop'));
      if (!(stop > now) || !(start < now + AHEAD_MS)) continue;
      const title = plain(part.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? '');
      if (title) (guide[channel] ??= []).push({ title, start, stop });
    }
  }
  for (const programmes of Object.values(guide)) programmes.sort((a, b) => a.start - b.start);
  return guide;
}

export async function downloadGuide(url: string, wanted: ReadonlySet<string>): Promise<TvGuide> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok || !response.body) throw new Error(`The guide answered HTTP ${response.status}.`);
  const body = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
  // Packed by its server as a file, which is not the same as packed for the journey.
  const packed = /\.gz$/i.test(new URL(url).pathname) && !response.headers.get('content-encoding');
  if (!packed) return readGuide(body, wanted);
  const unpacked = createGunzip();
  body.on('error', (error) => unpacked.destroy(error));
  return readGuide(body.pipe(unpacked), wanted);
}
