import type { FormatCategory, FormatStatus, FormatSupportEntry, FormatSupportReport } from '../../types/media.ts';

/**
 * Words and grouping for Settings → Help & repair → Media compatibility.
 *
 * Pure and in a `.ts` so Node can test it (type stripping cannot load JSX).
 * The panel only lays this out.
 */

export const CATEGORY_LABEL: Record<FormatCategory, string> = {
  container: 'Containers',
  'video-codec': 'Video codecs',
  'audio-codec': 'Audio codecs',
  subtitle: 'Subtitles',
  protocol: 'Streaming protocols',
  'video-technology': 'Resolution, HDR and video technologies',
  protection: 'Encryption and DRM',
};

export const STATUS_LABEL: Record<FormatStatus, string> = {
  ready: 'Ready',
  unverified: 'Not tested yet',
  conditional: 'Depends on setup',
  missing: 'Decoder missing',
  'not-integrated': 'Not built in',
  unknown: 'Tools not found',
};

/** What each status means, for the legend. One sentence each. */
export const STATUS_MEANING: Record<FormatStatus, string> = {
  ready: 'The media tools here can read it and CloudStream plays it today.',
  unverified: 'The media tools can read it, but it has not been played through CloudStream yet.',
  conditional: 'It plays, but the result depends on your GPU, display, audio receiver or the player in use.',
  missing: 'CloudStream would play it, but the ffmpeg or mpv here lacks what it needs.',
  'not-integrated': 'CloudStream has no way to play it yet, whatever the tools can do.',
  unknown: 'ffmpeg or mpv was not found or did not answer, so this could not be checked.',
};

/** Order of the filter chips: what needs attention after what works. */
export const STATUS_ORDER: readonly FormatStatus[] = ['ready', 'unverified', 'conditional', 'missing', 'not-integrated', 'unknown'];

/** Tone for the badge: good, attention, bad or neutral. */
export function statusTone(status: FormatStatus): 'good' | 'attention' | 'bad' | 'neutral' {
  switch (status) {
    case 'ready':
      return 'good';
    case 'unverified':
    case 'conditional':
      return 'attention';
    case 'missing':
      return 'bad';
    default:
      return 'neutral';
  }
}

export function countByStatus(entries: FormatSupportEntry[]): Record<FormatStatus, number> {
  const counts = Object.fromEntries(STATUS_ORDER.map((status) => [status, 0])) as Record<FormatStatus, number>;
  for (const entry of entries) counts[entry.status] += 1;
  return counts;
}

export interface CategoryGroup {
  category: FormatCategory;
  label: string;
  entries: FormatSupportEntry[];
}

/**
 * Entries grouped by category in report order, filtered by status and by a
 * search over the label. A category with nothing left is dropped, so a filter
 * never shows an empty heading.
 */
export function groupEntries(
  report: FormatSupportReport,
  options: { status?: FormatStatus | null; query?: string } = {}
): CategoryGroup[] {
  const query = (options.query ?? '').trim().toLowerCase();
  const groups: CategoryGroup[] = [];
  for (const entry of report.entries) {
    if (options.status && entry.status !== options.status) continue;
    if (query && !entry.label.toLowerCase().includes(query) && !entry.id.includes(query)) continue;
    let group = groups.find((candidate) => candidate.category === entry.category);
    if (!group) {
      group = { category: entry.category, label: CATEGORY_LABEL[entry.category], entries: [] };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}

/**
 * The detail line under a row: the one thing a reader would ask next.
 * Missing names what is missing; otherwise what it depends on, then the note.
 */
export function detailFor(entry: FormatSupportEntry): string {
  const parts: string[] = [];
  if (entry.status === 'missing' && entry.lacking.length > 0) {
    parts.push(`Needs ${entry.lacking.join(' or ')}.`);
  }
  if (entry.dependsOn) parts.push(`Depends on: ${entry.dependsOn}.`);
  if (entry.note) parts.push(entry.note);
  if (entry.hardwareDecoders && entry.hardwareDecoders.length > 0) {
    parts.push(`Hardware decoding listed by mpv: ${entry.hardwareDecoders.join(', ')} (not tested on this GPU).`);
  }
  if (entry.browser !== undefined) {
    parts.push(entry.browser ? 'The built-in player can decode it.' : 'The built-in player cannot decode it, so mpv or a conversion is used.');
  }
  return parts.join(' ');
}

/**
 * The checklist issue #64 asked for, as Markdown, so the panel can copy it for
 * a bug report or the issue itself.
 */
export function reportAsMarkdown(report: FormatSupportReport): string {
  const lines: string[] = ['## CS3 media compatibility', ''];
  for (const tool of report.tools) {
    lines.push(`- ${tool.tool}: ${tool.path ? `${tool.version ?? 'unknown version'}${tool.complete ? '' : ' (incomplete answer)'}` : 'not found'}`);
  }
  lines.push(`- Built-in player decoders measured: ${report.browserMeasured ? 'yes' : 'no'}`, '');
  for (const group of groupEntries(report)) {
    lines.push(`### ${group.label}`, '', '| Format | Status | Detail |', '|---|---|---|');
    for (const entry of group.entries) {
      const detail = detailFor(entry).replace(/\|/g, '\\|');
      lines.push(`| ${entry.label}${entry.priority ? ` (${entry.priority})` : ''} | ${STATUS_LABEL[entry.status]} | ${detail} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
