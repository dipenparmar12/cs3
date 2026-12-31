import type {
  FormatStatus,
  FormatSupportEntry,
  FormatSupportReport,
  MediaToolInventorySummary,
  MediaToolName,
  RendererCapabilities,
} from '../../src/types/media.ts';
import type { ToolResult } from './runTool.ts';
import { FORMAT_CATALOG, FORMAT_CATEGORY_ORDER, type FormatCatalogEntry, type RequirementKind } from './formatCatalog.ts';
import type { ToolFingerprint } from './toolCapabilities.ts';

/**
 * What the installed ffmpeg and mpv say they can read, and what that means for
 * each format in {@link FORMAT_CATALOG}.
 *
 * Issue #64 §11: instead of a hand-kept list of hundreds of formats, ask the
 * binaries. Both builds differ by platform (the bundled Windows ffmpeg is
 * gyan.dev's, macOS gets martin-riedl.de's, Linux and a system install can be
 * anything), so a table written for one machine is wrong for another.
 *
 * Everything here is pure except {@link probeTool}, which takes the runner as an
 * argument so the caller decides the thread. The answers are what the tools
 * *advertise*: a listed decoder is not a played file, and a listed hardware
 * decoder is not a working GPU. The report says so wherever it matters.
 */

// --- Parsing -----------------------------------------------------------------

/**
 * `ffmpeg -decoders`. Rows after the `------` rule: six flag characters, the
 * name, then a description. The first flag is V, A or S; the rest are not
 * needed here.
 */
export function parseFfmpegDecoders(text: string): string[] {
  return namesAfterRule(text, /^\s*-{3,}\s*$/, /^\s*[VAS][.A-Z]{5}\s+(\S+)/);
}

/**
 * `ffmpeg -demuxers`. Rows after the rule: fixed-width flags (`D ` in 6.x, `D d`
 * in 7.x where the third column marks a device), then one name or a
 * comma-joined family (`mov,mp4,m4a,3gp,3g2,mj2`), each of which is answerable.
 */
export function parseFfmpegDemuxers(text: string): string[] {
  const joined = namesAfterRule(text, /^\s*-{2,}\s*$/, /^\s?D[E ](?:[d ] )?\s*(\S+)/);
  return unique(joined.flatMap((name) => name.split(',')).filter(Boolean));
}

/** `ffmpeg -protocols`: the bare names under `Input:`, up to `Output:`. */
export function parseFfmpegProtocols(text: string): string[] {
  const names: string[] = [];
  let reading = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^input:$/i.test(line)) {
      reading = true;
      continue;
    }
    if (/^output:$/i.test(line)) break;
    if (reading && /^[a-z0-9_+-]+$/i.test(line)) names.push(line);
  }
  return unique(names);
}

/** `ffmpeg -filters`. Rows after the header: flags (`T.C`, `...`), name, `->` signature. */
export function parseFfmpegFilters(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*[T.][S.][C.]?\s+(\S+)\s+\S+->\S+/.exec(line);
    if (match) names.push(match[1]);
  }
  return unique(names);
}

/** `ffmpeg -hwaccels`: one method per line under the heading. */
export function parseFfmpegHwaccels(text: string): string[] {
  const names: string[] = [];
  let reading = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^hardware acceleration methods:?$/i.test(line)) {
      reading = true;
      continue;
    }
    if (reading && /^[a-z0-9_]+$/i.test(line)) names.push(line);
  }
  return unique(names);
}

/**
 * `mpv --vd=help` / `--ad=help`. Rows are `    name - description` or, for a
 * wrapper, `    hevc_qsv (hevc) - …`. Only the decoder's own name is kept: the
 * codec it wraps is already listed under its own name when software decoding
 * exists, and a wrapper alone (hardware only) is not software decoding.
 */
export function parseMpvDecoders(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s{2,}([A-Za-z0-9_.-]+)(?:\s+\([^)]*\))?\s+-\s/.exec(line);
    if (match) names.push(match[1]);
  }
  return unique(names);
}

/** `mpv --list-protocols`: ` rtsp://` rows. */
export function parseMpvProtocols(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z0-9+_-]+):\/\/\s*$/i.exec(line);
    if (match) names.push(match[1].toLowerCase());
  }
  return unique(names);
}

/**
 * `mpv --hwdec=help`: `  nvdec (hevc-nvdec)` → hevc ⇒ nvdec. The generic
 * values (`auto`, `no`, `auto-copy-safe`) carry no codec and are skipped.
 */
export function parseMpvHwdec(text: string): Record<string, string[]> {
  const byCodec: Record<string, Set<string>> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s+([a-z0-9_-]+)\s+\(([a-z0-9_]+)-([a-z0-9_-]+)\)\s*$/i.exec(line);
    if (!match) continue;
    const [, method, codec] = match;
    (byCodec[codec] ??= new Set()).add(method);
  }
  return Object.fromEntries(Object.entries(byCodec).map(([codec, set]) => [codec, [...set].sort()]));
}

/** The first line's version token: `ffmpeg version 6.1.1-3ubuntu5` / `mpv 0.37.0`. */
export function parseToolVersion(text: string): string | null {
  const match = /^(?:ffmpeg version|mpv)\s+(\S+)/im.exec(text);
  return match ? match[1] : null;
}

function namesAfterRule(text: string, rule: RegExp, row: RegExp): string[] {
  const names: string[] = [];
  let reading = false;
  for (const line of text.split(/\r?\n/)) {
    if (!reading) {
      if (rule.test(line)) reading = true;
      continue;
    }
    const match = row.exec(line);
    if (match) names.push(match[1]);
  }
  return unique(names);
}

function unique(names: string[]): string[] {
  return [...new Set(names)];
}

// --- Inventory -----------------------------------------------------------------

export interface ToolInventory {
  tool: MediaToolName;
  fingerprint: ToolFingerprint | null;
  version: string | null;
  /** False when the binary was absent or any one question timed out. */
  complete: boolean;
  decoders: string[];
  demuxers: string[];
  protocols: string[];
  filters: string[];
  hwaccels: string[];
  /** mpv only: hardware decoders listed per codec. */
  hwdec: Record<string, string[]>;
}

export function emptyInventory(tool: MediaToolName, fingerprint: ToolFingerprint | null = null): ToolInventory {
  return { tool, fingerprint, version: null, complete: false, decoders: [], demuxers: [], protocols: [], filters: [], hwaccels: [], hwdec: {} };
}

export type ToolRunner = (command: string, args: string[], timeoutMs: number) => Promise<ToolResult>;

const QUESTION_TIMEOUT_MS = 15_000;

/** `-version` and `-h` answer on stdout; old builds put some of it on stderr. */
function output(result: ToolResult): string {
  return `${result.stdout}\n${result.stderr}`;
}

/**
 * Asks one binary everything the catalogue needs.
 *
 * The questions are independent and each is a separate short process, so they
 * run together. Any one that does not answer marks the inventory incomplete,
 * and an incomplete inventory is never cached: "did not answer" remembered as
 * "has nothing" would hold until the binary changed.
 */
export async function probeTool(
  tool: MediaToolName,
  binary: string | null,
  fingerprint: ToolFingerprint | null,
  run: ToolRunner
): Promise<ToolInventory> {
  if (!binary) return emptyInventory(tool, null);
  const ask = (args: string[]) => run(binary, args, QUESTION_TIMEOUT_MS);
  const answered = (result: ToolResult) => !result.timedOut && result.code !== null;

  if (tool === 'ffmpeg') {
    const base = ['-hide_banner', '-loglevel', 'error'];
    const [version, decoders, demuxers, protocols, filters, hwaccels] = await Promise.all([
      ask(['-version']),
      ask([...base, '-decoders']),
      ask([...base, '-demuxers']),
      ask([...base, '-protocols']),
      ask([...base, '-filters']),
      ask([...base, '-hwaccels']),
    ]);
    return {
      tool,
      fingerprint,
      version: parseToolVersion(output(version)),
      complete: [version, decoders, demuxers, protocols, filters, hwaccels].every(answered),
      decoders: parseFfmpegDecoders(output(decoders)),
      demuxers: parseFfmpegDemuxers(output(demuxers)),
      protocols: parseFfmpegProtocols(output(protocols)),
      filters: parseFfmpegFilters(output(filters)),
      hwaccels: parseFfmpegHwaccels(output(hwaccels)),
      hwdec: {},
    };
  }

  // `--no-config`: a user's own mpv.conf must not change what the app reports.
  const base = ['--no-config'];
  const [version, vd, ad, hwdec, protocols] = await Promise.all([
    ask([...base, '--version']),
    ask([...base, '--vd=help']),
    ask([...base, '--ad=help']),
    ask([...base, '--hwdec=help']),
    ask([...base, '--list-protocols']),
  ]);
  const byCodec = parseMpvHwdec(output(hwdec));
  return {
    tool,
    fingerprint,
    version: parseToolVersion(output(version)),
    complete: [version, vd, ad, hwdec, protocols].every(answered),
    decoders: unique([...parseMpvDecoders(output(vd)), ...parseMpvDecoders(output(ad))]),
    demuxers: [],
    protocols: parseMpvProtocols(output(protocols)),
    filters: [],
    hwaccels: unique(Object.values(byCodec).flat()).sort(),
    hwdec: byCodec,
  };
}

// --- Deciding ------------------------------------------------------------------

const LIST: Record<RequirementKind, keyof Pick<ToolInventory, 'decoders' | 'demuxers' | 'protocols' | 'filters'>> = {
  decoder: 'decoders',
  demuxer: 'demuxers',
  protocol: 'protocols',
  filter: 'filters',
};

/**
 * Whether a tool can answer a question about a kind at all.
 *
 * mpv lists decoders and protocols but has no listing of its demuxers or
 * filters; an empty list there means "not asked", not "none", and must not
 * turn a format `missing`.
 */
function asksAbout(inventory: ToolInventory, kind: RequirementKind): boolean {
  if (!inventory.complete) return false;
  if (inventory.tool === 'mpv') return kind === 'decoder' || kind === 'protocol';
  return true;
}

/** True when `version` starts with major.minor >= `minMajor.minMinor` (e.g. `9.1-essentials` >= 7.1). */
function versionAtLeast(version: string | null, minMajor: number, minMinor: number): boolean {
  if (!version) return false;
  const match = /^v?(\d+)\.(\d+)/i.exec(version.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > minMajor || (major === minMajor && minor >= minMinor);
}

/**
 * One catalogue row's verdict for this machine. Pure.
 *
 * The order is the argument:
 *  1. Live EME key-system capability measured in the renderer (`widevine`,
 *     `playready`, `clearkey`) upgrades a runtime-dependent DRM row to `ready`.
 *  2. No pipeline in CS3 → `not-integrated`, whatever the tools carry.
 *  3. A requirement no tool answered about → `unknown` (never `missing`: an
 *     absent ffmpeg is a setup problem, not a missing decoder).
 *  4. Asked and absent everywhere → `missing`.
 *  5. Otherwise the route decides: `routed` → `ready`, else as named.
 */
export function decideFormat(
  entry: FormatCatalogEntry,
  inventories: ToolInventory[],
  renderer: RendererCapabilities | null
): FormatSupportEntry {
  const foundIn: string[] = [];
  const lacking: string[] = [];
  let anyAsked = false;

  for (const requirement of entry.requires ?? []) {
    for (const inventory of inventories) {
      if (!asksAbout(inventory, requirement.kind)) continue;
      anyAsked = true;
      if (inventory[LIST[requirement.kind]].includes(requirement.name)) {
        foundIn.push(`${inventory.tool}:${requirement.name}`);
      }
    }
  }

  const emeReady = Boolean(entry.emeScheme && renderer?.eme?.[entry.emeScheme] === true);
  if (emeReady && entry.emeScheme) {
    foundIn.push(`eme:${entry.emeScheme}`);
  }

  // FFmpeg 7.1+ added a native LGPL USAC/xHE-AAC decoder inside `aac`.
  const nativeUsacReady =
    entry.id === 'usac' &&
    inventories.some(
      (inv) =>
        inv.tool === 'ffmpeg' &&
        inv.complete &&
        inv.decoders.includes('aac') &&
        versionAtLeast(inv.version, 7, 1)
    );
  if (nativeUsacReady) {
    foundIn.push('ffmpeg:aac(usac)');
  }

  const required = (entry.requires ?? []).length > 0;
  let status: FormatStatus;
  if (emeReady || nativeUsacReady) {
    status = 'ready';
  } else if (entry.route === 'not-integrated') {
    status = 'not-integrated';
  } else if (required && !anyAsked) {
    status = 'unknown';
  } else if (required && foundIn.length === 0) {
    status = 'missing';
    for (const requirement of entry.requires ?? []) lacking.push(`${requirement.kind} ${requirement.name}`);
  } else {
    status = entry.route === 'routed' ? 'ready' : entry.route;
  }

  const hardwareDecoders = entry.hwdecCodec
    ? unique(inventories.flatMap((inventory) => inventory.hwdec[entry.hwdecCodec!] ?? [])).sort()
    : undefined;
  const browser =
    entry.browserCodec && renderer && entry.browserCodec in renderer.video
      ? renderer.video[entry.browserCodec]
      : undefined;

  return {
    id: entry.id,
    category: entry.category,
    label: entry.label,
    status,
    engines: entry.engines,
    ...(entry.dependsOn ? { dependsOn: entry.dependsOn } : {}),
    ...(entry.priority ? { priority: entry.priority } : {}),
    ...(entry.note ? { note: entry.note } : {}),
    foundIn: unique(foundIn),
    lacking,
    ...(hardwareDecoders && hardwareDecoders.length > 0 ? { hardwareDecoders } : {}),
    ...(browser !== undefined ? { browser } : {}),
  };
}

export function summarise(inventory: ToolInventory): MediaToolInventorySummary {
  return {
    tool: inventory.tool,
    path: inventory.fingerprint?.path ?? null,
    version: inventory.version,
    complete: inventory.complete,
    counts: {
      decoders: inventory.decoders.length,
      demuxers: inventory.demuxers.length,
      protocols: inventory.protocols.length,
      filters: inventory.filters.length,
      hwaccels: inventory.hwaccels.length,
    },
    hwaccels: inventory.hwaccels,
  };
}

export function buildFormatReport(
  inventories: ToolInventory[],
  renderer: RendererCapabilities | null,
  options: { cached: boolean; now?: Date; catalog?: readonly FormatCatalogEntry[] }
): FormatSupportReport {
  const catalog = options.catalog ?? FORMAT_CATALOG;
  const order = new Map(FORMAT_CATEGORY_ORDER.map((category, index) => [category, index]));
  const entries = catalog
    .map((entry, index) => ({ index, decided: decideFormat(entry, inventories, renderer) }))
    .sort((a, b) => (order.get(a.decided.category)! - order.get(b.decided.category)!) || a.index - b.index)
    .map(({ decided }) => decided);
  return {
    generatedAt: (options.now ?? new Date()).toISOString(),
    cached: options.cached,
    tools: inventories.map(summarise),
    browserMeasured: renderer !== null,
    entries,
  };
}

// --- Remembering ------------------------------------------------------------------

export interface StoredInventories {
  /** Bumped when the questions asked change, so an old answer is asked again. */
  version: number;
  inventories: ToolInventory[];
}

export const INVENTORY_STORE_VERSION = 1;

/**
 * The remembered inventory for a binary, if it is still the same binary.
 *
 * Same rule as `toolCapabilities.ts`: nothing but a different file changes the
 * answer, so path, size and mtime are the whole key.
 */
export function rememberedFor(
  stored: StoredInventories | null,
  tool: MediaToolName,
  current: ToolFingerprint | null
): ToolInventory | null {
  if (!stored || stored.version !== INVENTORY_STORE_VERSION || !current) return null;
  const known = stored.inventories.find((inventory) => inventory.tool === tool);
  if (!known || !known.complete || !known.fingerprint) return null;
  const same =
    known.fingerprint.path === current.path &&
    known.fingerprint.size === current.size &&
    known.fingerprint.mtimeMs === current.mtimeMs;
  return same ? known : null;
}

/** Only complete answers are worth keeping. */
export function toStore(inventories: ToolInventory[]): StoredInventories {
  return { version: INVENTORY_STORE_VERSION, inventories: inventories.filter((inventory) => inventory.complete) };
}
