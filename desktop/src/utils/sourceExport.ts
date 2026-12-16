import type { TorrentResult } from '../types/torrent';
import type { PlaybackSnapshot } from '../../electron/playbackSession.ts';
import { redact, redactHeaders } from '../../electron/logging/redact.ts';
import { formatMediaSize, resolveSourceSize } from './format.ts';
import { verdictLabel } from './sourceVerdict.ts';

/**
 * Turning a source list into something a person can read, paste, or feed to
 * another tool.
 *
 * The list on screen answers "which of these should I play". It deliberately
 * does not answer the question underneath it — **where is this actually coming
 * from, and what is the address?** — because a row wide enough to hold a signed
 * CDN URL is a row too wide to scan. Those facts still have to be reachable,
 * for three reasons that have nothing to do with debugging:
 *
 * - a viewer whose stream will not play can hand the link to a downloader or a
 *   browser that will,
 * - a provider that starts returning dead links can only be turned off if you
 *   can tell which extension and which repository it came from,
 * - and a report that names a file host ("Voe", "Server 3") names the
 *   *extractor*, not the provider that chose it.
 *
 * CSV is the default because the interesting operation on thirty sources is
 * sorting and filtering them, and every machine already has something that does
 * that. `toSourceText` exists for the case where it is going into a chat window
 * rather than a spreadsheet.
 */

export interface SourceProvenance {
  provider?: string;
  extensionName?: string;
  repositoryName?: string;
}

/** Column order is the export contract — appending is safe, reordering is not. */
const SOURCE_METADATA = [
  '#',
  'Title',
  'Resolution',
  'Quality',
  'Video codec',
  'Audio',
  'Languages',
  'HDR',
  'Size',
  'Type',
  'Provider',
  'Extension',
  'Repository',
  'Host/extractor',
  'Seeders',
] as const;

export const SOURCE_EXPORT_COLUMNS = [
  ...SOURCE_METADATA,
  'Identity',
  'URL',
  'Headers',
] as const;

const REPORT_COLUMNS = [
  ...SOURCE_METADATA, 'Link state', 'Year', 'Season', 'Episode', 'Release group', 'Size (bytes)', 'Score',
] as const;

/**
 * The address that actually identifies the source — never the loopback one.
 *
 * By the time a stream is playing, its URL has been through `mediaProxy` and
 * reads `http://127.0.0.1:<ephemeral>/…`. That names our own process, is dead
 * the moment the app closes, and is worse than useless to anyone receiving it:
 * it looks like a working link and is not one.
 */
export function sourceAddress(source: TorrentResult): string {
  return source.directUrl || source.magnet || source.torrentUrl || '';
}

function sourceMetadata(
  source: TorrentResult,
  index: number,
  provenance?: SourceProvenance
): string[] {
  const parsed = source.parsed;

  return [
    String(index + 1),
    source.title ?? '',
    parsed?.resolution ? `${parsed.resolution}p` : '',
    parsed?.source && parsed.source !== 'Unknown' ? parsed.source : '',
    parsed?.videoCodec && parsed.videoCodec !== 'Unknown' ? parsed.videoCodec : '',
    parsed?.audioCodecs?.join('/') ?? '',
    parsed?.languages?.join('/') ?? '',
    parsed?.hdr?.join('/') ?? '',
    formatMediaSize(resolveSourceSize(source), { base: 1000, mbDigits: 0, empty: '' }),
    source.directUrl ? (source.isDash ? 'dash' : source.isM3u8 ? 'hls' : 'direct') : 'torrent',
    providerLabel(source, provenance),
    provenance?.extensionName ?? '',
    provenance?.repositoryName ?? '',
    /**
     * Kept as its own column rather than merged into Provider. For an extension
     * link `indexerName` is the *extractor* the provider picked — a file host —
     * and collapsing the two would attribute a dead link to whichever host was
     * unlucky instead of to the extension that chose it.
     */
    source.indexerName ?? '',
    !source.directUrl && !source.seedersUnknown ? String(source.seeders ?? '') : '',
  ];
}

/** Clipboard rows retain addresses for local handoff. Files use metadata only. */
export function sourceExportRow(
  source: TorrentResult,
  index: number,
  provenance?: SourceProvenance
): string[] {
  const headers = Object.entries(redactHeaders(source.directHeaders) ?? {})
    .map(([key, value]) => `${key}: ${value}`)
    .join('; ');
  return [
    ...sourceMetadata(source, index, provenance),
    source.infoHash ?? '',
    redact(sourceAddress(source)),
    headers,
  ];
}

/** RFC 4180: quote anything containing a comma, a quote or a newline. */
function csvCell(value: string): string {
  // Quoting alone still lets a spreadsheet evaluate an untrusted release name.
  if (/^\s*[=+@-]/.test(value)) value = `'${value}`;
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export interface SourceReportOptions {
  provenanceFor?: (source: TorrentResult) => SourceProvenance | undefined;
  sourceStates?: PlaybackSnapshot['sourceStates'];
  heading?: string;
}

// Some providers put an entire link in the release or extractor name. Even a
// path or a magnet's tracker parameters can carry private access tokens.
function reportText(value: string): string {
  const text = value.replace(/\s+/gu, ' ').trim();
  if (/\b(?:cookie|authorization|token|api[-_]?key|signature)\s*[:=]/i.test(text)) return '[removed]';
  return redact(text.replace(/(?:\w+:\/\/|magnet:\?)\S+/gi, '[link removed]'));
}

function markdownCell(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\|`*_[\]~!]/g, '\\$&');
}

/** One table per search. Never include transport credentials, addresses or private failure text. */
export function sourceReportFile(
  sources: TorrentResult[],
  format: 'csv' | 'md',
  { provenanceFor, sourceStates, heading }: SourceReportOptions = {},
) {
  const rows = sources.map((source, index) => {
    const state = sourceStates?.[source.infoHash];
    const status = state?.state === 'played' ? 'Played'
      : state?.state === 'failed' ? verdictLabel(state.verdict) : 'Unverified';
    const { year, season, episode, releaseGroup } = source.parsed ?? {};
    return [
      ...sourceMetadata(source, index, provenanceFor?.(source)), status,
      year, season, episode, releaseGroup, resolveSourceSize(source) || '', source.score,
    ].map((value) => reportText(String(value ?? '')));
  });
  const filename = `cloudstream-sources-${new Date().toISOString().slice(0, 10)}.${format}`;
  if (format === 'csv') {
    const csv = [REPORT_COLUMNS, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    // A BOM lets Excel recognise UTF-8 when a viewer double-clicks the file.
    return { filename, mime: 'text/csv;charset=utf-8', text: '\ufeff' + csv };
  }
  const title = markdownCell(reportText(heading || 'Sources'));
  const table = [REPORT_COLUMNS, REPORT_COLUMNS.map(() => '---'), ...rows]
    .map((row) => `| ${row.map(markdownCell).join(' | ')} |`).join('\n');
  return { filename, mime: 'text/markdown;charset=utf-8', text: `# ${title}\n\n${table}\n` };
}

export function toSourceCsv(
  sources: TorrentResult[],
  provenanceFor?: (source: TorrentResult) => SourceProvenance | undefined
): string {
  const lines = [SOURCE_EXPORT_COLUMNS.map(csvCell).join(',')];
  sources.forEach((source, index) => {
    lines.push(sourceExportRow(source, index, provenanceFor?.(source)).map(csvCell).join(','));
  });
  return lines.join('\r\n');
}

/**
 * The same facts as prose, for pasting somewhere a spreadsheet is not going to
 * open — a chat window, an issue, a message to a provider maintainer.
 */
export function toSourceText(
  sources: TorrentResult[],
  provenanceFor?: (source: TorrentResult) => SourceProvenance | undefined,
  heading?: string
): string {
  const blocks = sources.map((source, index) => {
    const cells = sourceExportRow(source, index, provenanceFor?.(source));
    const facts = SOURCE_EXPORT_COLUMNS.map((column, column_index) => [column, cells[column_index]] as const)
      .filter(([column, value]) => column !== '#' && column !== 'Title' && value)
      .map(([column, value]) => `     ${column}: ${value}`)
      .join('\n');
    return `${index + 1}. ${source.title}\n${facts}`;
  });
  return `${heading ?? `Sources (${sources.length})`}\n\n${blocks.join('\n\n')}`;
}

/** A short "where did this come from" line: repository ▸ extension ▸ provider. */
export function provenanceChain(
  source: TorrentResult,
  provenance?: SourceProvenance
): string {
  return [
    provenance?.repositoryName,
    provenance?.extensionName,
    provenance?.provider ?? source.providerName,
  ]
    .filter(Boolean)
    .join(' ▸ ');
}

/**
 * Just the provider, for a viewer who did not ask about repositories.
 *
 * {@link provenanceChain} answers "whose code produced this, and which
 * repository published it" — the question a failing source raises and the only
 * one whose answer a user can act on by turning something off. That is three
 * names deep and it is a maintenance question, so standard mode shows this
 * instead: the one name that says where the film is coming from.
 *
 * Falls back through the same chain as `provenanceChain`'s last element, so a
 * row never loses its attribution entirely — an unlabelled source in a list of
 * thirty is indistinguishable from a broken row.
 */
export function providerLabel(
  source: TorrentResult,
  provenance?: SourceProvenance
): string {
  return provenance?.provider ?? source.providerName ?? source.indexerName ?? '';
}

/** The host a direct link points at — the one part of a URL worth showing inline. */
export function sourceHost(source: TorrentResult): string | null {
  const address = source.directUrl;
  if (!address) return null;
  try {
    return new URL(address).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * One source, as facts — for "copy this source's details".
 *
 * Deliberately not `toSourceText([source])`: that heads its block with a list
 * caption and a `1.` ordinal, both of which are noise about a list of one. The
 * columns are the same, so a single row pasted into an issue and a row lifted
 * out of the CSV describe the same source in the same words.
 */
export function toSourceDetails(
  source: TorrentResult,
  provenance?: SourceProvenance
): string {
  const cells = sourceExportRow(source, 0, provenance);
  const facts = SOURCE_EXPORT_COLUMNS
    .map((column, index) => [column, cells[index]] as const)
    .filter(([column, value]) => column !== '#' && column !== 'Title' && value)
    .map(([column, value]) => `${column}: ${value}`)
    .join('\n');
  return `${source.title}\n${facts}`;
}
