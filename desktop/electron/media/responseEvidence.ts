import type { ProbeFailure } from '../../src/types/media.ts';
import { classifyNonMedia, nonMediaReason } from './nonMediaResponse.ts';

/** Only the active probe holds the body. Playback rechecks the manifest on every load. */
export type ResponseEvidence =
  | { transport: 'hls' | 'dash'; manifest: string }
  | { failure: ProbeFailure };

export const EVIDENCE_LIMIT = 64 * 1024;

function reject(kind: ProbeFailure['kind'], reason: string): ResponseEvidence {
  return { failure: { dead: true, kind, reason } };
}

function unsupported(): ResponseEvidence {
  return reject('unsupported-manifest', 'This stream needs a playlist layout that cannot be recovered safely. Try another source.');
}

function invalid(): ResponseEvidence {
  return reject('invalid-manifest', 'The source returned an incomplete or invalid media playlist. Try another source.');
}

/** A newly recognised playlist must not gain authority over a second origin. */
function sameOriginResource(uri: string, base: URL): boolean {
  try {
    const target = new URL(uri, base);
    return target.protocol === base.protocol && target.origin === base.origin && !target.username && !target.password &&
      (target.pathname !== base.pathname || target.search !== base.search);
  } catch {
    return false;
  }
}

function checkHls(text: string, base: URL): ResponseEvidence {
  // Recover media playlists only. A master needs separate validation of each
  // rendition, including the protection declared in its child playlist.
  if (!/^#EXTM3U\s*$/.test(text.split('\n', 1)[0])) return invalid();
  if (/^#EXT-X-(?:STREAM-INF|I-FRAME|MEDIA:|SESSION-|DEFINE|PART|PRELOAD|RENDITION|CONTENT-STEERING)/im.test(text)) return unsupported();
  if (!/^#EXT-X-TARGETDURATION:[1-9]\d*\s*$/m.test(text)) return invalid();
  let awaitingSegment = false;
  let segments = 0;
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (line !== value || value.includes('{$')) return invalid();
    if (!value) continue;
    if (value.startsWith('#EXTINF:')) {
      if (awaitingSegment || !/^#EXTINF:\d+(?:\.\d+)?,/.test(value)) return invalid();
      awaitingSegment = true;
    } else if (value.startsWith('#')) {
      // Only the init segment may carry a second URL. Key handling belongs
      // to the declared/authorised manifest path.
      if (/^#EXT-X-KEY:/i.test(value)) return unsupported();
      if (/URI\s*=/i.test(value)) {
        const resource = /^#EXT-X-MAP:URI="([^"]+)"(?:,BYTERANGE="[\d@]+")?$/.exec(value);
        if (!resource || !sameOriginResource(resource[1], base)) return unsupported();
      }
    } else {
      if (!awaitingSegment) return invalid();
      if (!sameOriginResource(value, base) || ++segments > 4096) return unsupported();
      awaitingSegment = false;
    }
  }
  return segments && !awaitingSegment ? { transport: 'hls', manifest: text } : invalid();
}

async function checkDash(text: string): Promise<ResponseEvidence> {
  // Limit newly promoted MPDs to relative SegmentTemplates. No entities,
  // alternate base URLs, external clocks, links or licence destinations.
  if (/<!|<\w+:|(?:xml:base|xlink:|<BaseURL|<Location|<PatchLocation|<UTCTiming|<ContentProtection)/i.test(text)) return unsupported();
  if (!/^\s*(?:<\?xml[^>]*\?>\s*)?<MPD[\s>]/.test(text) ||
      !/<Period[\s>]/.test(text) || !/<AdaptationSet[\s>]/.test(text) ||
      !/<Representation[\s>]/.test(text) || !/<SegmentTemplate\s[^>]*\bmedia="/.test(text)) return invalid();
  let depth = 0;
  for (const tag of text.matchAll(/<(\/?)([\w.-]+)\b[^>]*>/g)) {
    if (!/^(?:MPD|Period|AdaptationSet|Representation|SegmentTemplate|SegmentTimeline|S|Role|AudioChannelConfiguration)$/.test(tag[2])) return unsupported();
    if (tag[1]) depth--;
    else if (!tag[0].endsWith('/>') && ++depth > 24) return unsupported();
  }
  for (const attribute of text.matchAll(/\b(?:media|initialization|index|id)\s*=\s*(["'])(.*?)\1/gs)) {
    if (!/^[\w$.-][\w$./%-]*$/.test(attribute[2]) || attribute[2].includes('..')) return unsupported();
  }
  const { XMLValidator } = await import('fast-xml-parser');
  if (XMLValidator.validate(text) !== true) return invalid();
  return { transport: 'dash', manifest: text };
}

/** Consumes the replay stream only when the prefix warrants structural checks. */
export async function unexpectedResponse(
  head: Uint8Array, body: ReadableStream<Uint8Array>, base: URL,
): Promise<ResponseEvidence | null> {
  const prefix = new TextDecoder().decode(head);
  const html = classifyNonMedia(null, prefix);
  const hls = prefix.startsWith('#EXTM3U');
  if (!html && !hls && !/^\s*<(?:\?xml|!DOCTYPE|MPD[\s>])/i.test(prefix)) return null;
  const reader = body.getReader();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, 5_000);
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > EVIDENCE_LIMIT) return html ? reject(html, nonMediaReason(html)) : unsupported();
      chunks.push(value);
    }
  } finally {
    clearTimeout(timeout);
    void reader.cancel().catch(() => undefined);
  }
  if (timedOut) return invalid();
  const text = Buffer.concat(chunks, size).toString('utf8').replace(/^\uFEFF/, '');
  if (html) {
    const kind = classifyNonMedia(null, text.slice(0, 16_384)) ?? html;
    return reject(kind, nonMediaReason(kind));
  }
  if (text.includes('\0') || text.includes('\uFFFD')) return invalid();
  return hls ? checkHls(text, base) : checkDash(text);
}
