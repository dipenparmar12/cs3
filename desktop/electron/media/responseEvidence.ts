import type { ProbeFailure } from '../../src/types/media.ts';

export const refusedLink = (status: number): ProbeFailure => ({
  status,
  dead: true,
  reason:
    status === 404 || status === 410
      ? `This link no longer exists (HTTP ${status}). It has probably expired — try another source.`
      : `The source refused this request (HTTP ${status}). The link may have expired, or need credentials this app does not have.`,
});

/**
 * A refusal ffprobe has already named. It asks through the app's own proxy, as
 * the follow-up request does, so asking again only waits: ZDF abroad answered
 * the first with 403 in 0.2 s and left the second to its 12 s limit (2026-12-23).
 */
export function refusedInProbe(error: string | null | undefined): ProbeFailure | null {
  const status = /^http:\/\/127\.0\.0\.1\S*: Server returned (40[0134])\b/.exec(error ?? '')?.[1];
  return status ? refusedLink(Number(status)) : null;
}

/**
 * No answer at all. For the app's own torrent server that is not a lost link:
 * it sends nothing until the first piece lands, which on a slow swarm takes
 * longer than ffprobe and this question together. Called dead, such a torrent
 * was skipped while its peers were sending. `player/torrentStall.ts` decides
 * when a swarm is given up on.
 */
export function unansweredSource(url: string, reason: string): ProbeFailure {
  return /^http:\/\/127\.0\.0\.1(?::\d+)?\/webtorrent\//.test(url)
    ? { dead: false, reason: 'This torrent has not sent any data yet. It starts by itself once the first part arrives.' }
    : { dead: true, reason: `The source could not be reached: ${reason}` };
}
import { classifyNonMedia, nonMediaReason } from './nonMediaResponse.ts';

/** Only the active probe holds the body. Playback rechecks the manifest on every load. */
export type ResponseEvidence =
  | { transport: 'hls' | 'dash'; manifest: string; master?: true }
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

/** Consume whole attributes so a comma inside CODECS or NAME cannot hide another URI. */
function attributes(line: string): Map<string, string> | null {
  const fields = new Map<string, string>();
  const attribute = /([A-Z0-9-]+)=("[^"\r\n]*"|[A-Za-z0-9.-]+)(?:,(?=.)|$)/y;
  attribute.lastIndex = line.indexOf(':') + 1;
  while (attribute.lastIndex < line.length) {
    const match = attribute.exec(line);
    if (!match || fields.has(match[1]) || fields.size >= 32 ||
        (match[1] !== 'URI' && /URI\s*=/i.test(match[0]))) return null;
    fields.set(match[1], match[2]);
  }
  return fields;
}

/** Only playlist references are legal here. The proxy validates each selected
 * rendition as a media playlist before releasing it, including live reloads. */
function checkMaster(text: string, base: URL): ResponseEvidence {
  const resources = new Set<string>();
  const groups = new Set<string>();
  const referenced = new Set<string>();
  function child(uri: string): boolean {
    if (!sameOriginResource(uri, base) || resources.size >= 64) return false;
    const key = new URL(uri, base);
    key.hash = '';
    if (resources.has(key.href)) return false;
    resources.add(key.href);
    return true;
  }
  let variants = 0, awaitingVariant = false;
  for (const line of text.split(/\r?\n/).slice(1)) {
    if (line !== line.trim() || /[\x00-\x1f\x7f]|\{\$/.test(line)) return invalid();
    if (!line) continue;
    if (awaitingVariant) {
      if (line.startsWith('#') || !child(line)) return unsupported();
      variants++;
      awaitingVariant = false;
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const info = attributes(line);
      if (!info || info.has('URI') || !/^[1-9]\d{0,14}$/.test(info.get('BANDWIDTH') ?? '')) return invalid();
      for (const type of ['AUDIO', 'VIDEO', 'SUBTITLES']) {
        if (info.has(type)) referenced.add(type + info.get(type));
      }
      awaitingVariant = true;
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const info = attributes(line);
      const type = info?.get('TYPE');
      const group = info?.get('GROUP-ID');
      if (!info || !type || !['AUDIO', 'VIDEO', 'SUBTITLES'].includes(type) ||
          !group || !/^".+"$/.test(group) || !/^".+"$/.test(info.get('NAME') ?? '')) return invalid();
      const uri = info.get('URI');
      if (uri && (!/^".+"$/.test(uri) || !child(uri.slice(1, -1)))) return unsupported();
      if (!uri && type === 'SUBTITLES') return invalid();
      groups.add(type + group);
    } else if (!/^#EXT-X-(?:VERSION:\d+|INDEPENDENT-SEGMENTS)$/.test(line)) return unsupported();
  }
  if (!variants || awaitingVariant || [...referenced].some(key => !groups.has(key))) return invalid();
  return { transport: 'hls', manifest: text, master: true };
}

function checkHls(text: string, base: URL): ResponseEvidence {
  if (!/^#EXTM3U\s*$/.test(text.split('\n', 1)[0])) return invalid();
  if (/^#EXT-X-STREAM-INF:/m.test(text)) return checkMaster(text, base);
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

/**
 * A single inline manifest, optionally under data. Only the document supplies
 * media bytes. No URL indirection, custom headers, protection flags or code.
 * Count field separators outside strings so duplicate names (including escaped
 * ones) can't silently overwrite assertions during JSON.parse.
 */
async function inlineManifest(text: string, base: URL): Promise<ResponseEvidence> {
  let depth = 0, fields = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (ch === '[' || (ch === '{' && ++depth > 2) || (ch === ':' && ++fields > 3)) return unsupported();
    if (ch === '}' && --depth < 0) return invalid();
  }
  let envelope: Record<string, unknown>;
  try { envelope = JSON.parse(text); } catch { return invalid(); }
  if (!envelope || typeof envelope !== 'object') return invalid();
  if (Object.hasOwn(envelope, 'data')) {
    if (Object.keys(envelope).length !== 1 || !envelope.data || typeof envelope.data !== 'object') return unsupported();
    envelope = envelope.data as Record<string, unknown>;
    fields--;
  }
  const keys = Object.keys(envelope);
  const documents = keys.filter(name => name === 'manifest' || name === 'playlist');
  if (keys.length !== fields || documents.length !== 1 ||
      keys.some(name => !['type', 'manifest', 'playlist'].includes(name))) return unsupported();
  const value = envelope[documents[0]];
  if (typeof value !== 'string' || value.includes('\0') || value.includes('\uFFFD')) return invalid();
  const manifest = value.replace(/^\uFEFF/, '');
  const type = manifest.startsWith('#EXTM3U') ? 'hls' : /^\s*<(?:\?xml|MPD[\s>])/.test(manifest) ? 'dash' : null;
  if (!type || (Object.hasOwn(envelope, 'type') && envelope.type !== type)) return unsupported();
  return type === 'hls' ? checkHls(manifest, base) : checkDash(manifest);
}

/** Consumes the replay stream only when the prefix warrants structural checks. */
export async function unexpectedResponse(
  head: Uint8Array, body: ReadableStream<Uint8Array>, base: URL,
): Promise<ResponseEvidence | null> {
  const prefix = new TextDecoder().decode(head);
  const html = classifyNonMedia(null, prefix);
  const hls = prefix.startsWith('#EXTM3U');
  const json = /^\s*\{\s*"/.test(prefix);
  if (!html && !hls && !json && !/^\s*<(?:\?xml|!DOCTYPE|MPD[\s>])/i.test(prefix)) return null;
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
  if (json) return inlineManifest(text, base);
  return hls ? checkHls(text, base) : checkDash(text);
}
