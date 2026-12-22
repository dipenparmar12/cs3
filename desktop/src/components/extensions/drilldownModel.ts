/**
 * The rows the Installed tables draw when a repository is opened: in place
 * (an expanded row), in the drill-down dialog behind a count, or one level
 * further down, an extension's sources.
 *
 * One model for all three, so a repository's extensions read the same
 * wherever they are opened: the same lines, the same status words, the same
 * counts as the cell that was clicked. Pure, tested (`drilldownModel.test.mts`).
 */
import type { ProviderTreeProvider, SitePlugin } from '../../types/plugin.ts';
import type { InventoryExtensionRow, InventoryRepositoryRow } from './inventoryView.ts';
import { isAdultOnlyPlugin } from './catalogInstall.ts';
import { extensionHeldOff, type AllowedKeys } from '../../utils/defaultOff.ts';

/** One extension in a table: installed (its place in the tree) or only listed by its repository. */
export interface ExtensionLine {
  key: string;
  row: InventoryRepositoryRow;
  /** Installed: the tree's extension and its sources. */
  entry: InventoryExtensionRow | null;
  /** Not installed: what the repository's list says about it. */
  plugin: SitePlugin | null;
  /** Left out of bulk installs by the viewer (`bulkExcludedExtensions`). */
  leftOut: boolean;
  /**
   * A video platform (YouTube, Dailymotion…) the viewer has not turned on
   * (`utils/defaultOff.ts`): bulk installs and bulk "Turn on" pass it by; its
   * own Install or switch is how it comes on.
   */
  heldOff: boolean;
}

/** One source (provider) in a table, with the extension and repository it came through. */
export interface ProviderLine {
  key: string;
  row: InventoryRepositoryRow;
  entry: InventoryExtensionRow;
  provider: ProviderTreeProvider;
}

export const extensionKey = (repoKey: string, internalName: string) => `${repoKey}::${internalName}`;
export const providerKey = (repoKey: string, internalName: string, providerName: string) =>
  `${repoKey}::${internalName}::${providerName}`;

/** What a repository's cells count; the drill-down's switch repeats the same numbers. */
export type DrilldownView = 'extensions' | 'sources';

/** Where an ⓘ opens its details. The side panel keeps the table in view; a dialog gives it the room. */
export type DetailsPlacement = 'panel' | 'dialog';
export const DETAILS_PLACEMENT_KEY = 'cs3.extensions.details';

export function readDetailsPlacement(saved: string | null | undefined): DetailsPlacement {
  return saved === 'dialog' ? 'dialog' : 'panel';
}

/** Installed opens on repositories: they are where the counts and the drill-down start. */
export type InstalledListView = 'repositories' | 'extensions';
export const INSTALLED_VIEW_KEY = 'cs3.extensions.installedView';

export function readInstalledView(saved: string | null | undefined): InstalledListView {
  return saved === 'extensions' ? 'extensions' : 'repositories';
}

/**
 * The repository's stored list, looked up under every address it is known by
 * (the background refresh and opening a repository store it under different
 * ones). `undefined`: never asked; `null`: asked, nothing readable.
 */
export function listingForRow(
  row: InventoryRepositoryRow,
  listings: ReadonlyMap<string, SitePlugin[] | null>
): SitePlugin[] | null | undefined {
  for (const address of [row.fetchUrl, row.url, ...row.aliases]) {
    if (address && listings.has(address)) return listings.get(address);
  }
  return undefined;
}

export interface ExtensionLineOptions {
  /** The repository's stored list: what it offers beyond what is installed. One repository only. */
  listing?: readonly SitePlugin[] | null;
  /** Every installed extension, from any repository: a listed one installed elsewhere is not offered again. */
  installedNames?: ReadonlySet<string>;
  leftOut?: ReadonlySet<string>;
  adultAllowed?: boolean;
  /** Video platforms the viewer turned on (`cs3_default_off_allowed`). */
  defaultOffAllowed?: AllowedKeys;
}

/**
 * Installed extensions first, in tree order, then (for one repository, when
 * its list has been read) the ones it lists that are not installed.
 */
export function extensionLinesFor(
  rows: readonly InventoryRepositoryRow[],
  options: ExtensionLineOptions = {}
): ExtensionLine[] {
  const { listing, installedNames, leftOut, adultAllowed = true } = options;
  const allowed = options.defaultOffAllowed ?? new Set<string>();
  const out: ExtensionLine[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const entry of row.extensions) {
      const name = entry.extension.internalName;
      seen.add(name);
      out.push({
        key: extensionKey(row.key, name),
        row,
        entry,
        plugin: null,
        leftOut: leftOut?.has(name) ?? false,
        // The main process says so on the tree; the renderer never re-decides an installed one.
        heldOff: Boolean(entry.extension.defaultOff),
      });
    }
  }
  if (rows.length === 1 && listing) {
    const row = rows[0];
    for (const plugin of listing) {
      const name = plugin.internalName;
      if (!name || seen.has(name)) continue;
      if (installedNames?.has(name)) continue;
      if (!adultAllowed && isAdultOnlyPlugin(plugin)) continue;
      seen.add(name);
      out.push({
        key: extensionKey(row.key, name),
        row,
        entry: null,
        plugin,
        leftOut: leftOut?.has(name) ?? false,
        heldOff: extensionHeldOff(plugin, allowed),
      });
    }
  }
  return out;
}

/** Every source under these repositories, or under one extension of them. */
export function providerLinesFor(
  rows: readonly InventoryRepositoryRow[],
  onlyExtension?: string
): ProviderLine[] {
  const out: ProviderLine[] = [];
  for (const row of rows) {
    for (const entry of row.extensions) {
      if (onlyExtension && entry.extension.internalName !== onlyExtension) continue;
      for (const provider of entry.providers) {
        out.push({
          key: providerKey(row.key, entry.extension.internalName, provider.name),
          row,
          entry,
          provider,
        });
      }
    }
  }
  return out;
}

const providerOn = (provider: ProviderTreeProvider) =>
  provider.enabled !== false && provider.effectivelyEnabled !== false;

export const sourcesOnFor = (entry: InventoryExtensionRow) => entry.providers.filter(providerOn).length;

/** The line's own name, version, language and content, installed or listed. */
export function extensionFacts(line: ExtensionLine): {
  internalName: string;
  name: string;
  version: number | null;
  language: string | undefined;
  tvTypes: readonly string[] | undefined;
  description: string | undefined;
} {
  const extension = line.entry?.extension;
  const plugin = line.plugin;
  return {
    internalName: extension?.internalName ?? plugin?.internalName ?? '',
    name: extension?.name ?? plugin?.name ?? '',
    version: extension?.version ?? plugin?.version ?? null,
    language: extension?.language ?? plugin?.language,
    tvTypes: extension?.tvTypes ?? plugin?.tvTypes,
    description: extension?.description ?? plugin?.description,
  };
}

/**
 * One word for where an extension stands. "On" and "Off" are what the switch
 * already says; the rest explain a switch that looks on but asks nothing, or
 * a row with no switch at all.
 */
export type ExtensionStatus =
  | 'On'
  | 'Off'
  | 'Repository off'
  | 'Getting ready'
  | 'Nothing on'
  | 'Unavailable'
  | 'Not installed'
  | 'Excluded'
  | 'Off by default';

export function extensionStatus(line: ExtensionLine): ExtensionStatus {
  if (!line.entry) return line.leftOut ? 'Excluded' : line.heldOff ? 'Off by default' : 'Not installed';
  const { extension, providers } = line.entry;
  if (extension.unavailableReason) return 'Unavailable';
  if (line.heldOff) return 'Off by default';
  if (line.row.installedRepository?.enabled === false) return 'Repository off';
  if (extension.enabled === false) return 'Off';
  if (extension.notLoaded) return 'Getting ready';
  if (providers.length > 0 && sourcesOnFor(line.entry) === 0) return 'Nothing on';
  return 'On';
}

/** The same for a source: its own switch, or the switch above it that silences it. */
export type ProviderStatus = 'On' | 'Off' | 'Off by default' | 'Extension off' | 'Repository off';

export function providerStatus(line: ProviderLine): ProviderStatus {
  // A video platform's sources are off because nobody turned them on, not because someone turned them off.
  if (line.provider.defaultOff) return 'Off by default';
  if (line.provider.enabled === false) return 'Off';
  if (line.row.installedRepository?.enabled === false) return 'Repository off';
  if (line.entry.extension.enabled === false) return 'Extension off';
  if (line.provider.effectivelyEnabled === false) return 'Extension off';
  return 'On';
}

/** The two counts a repository row shows, which the drill-down's switch repeats. */
export function drilldownCounts(
  row: InventoryRepositoryRow,
  listing?: readonly SitePlugin[] | null
): { installed: number; listed: number | null; sourcesOn: number; sources: number } {
  return {
    installed: row.installedCount,
    listed: row.listedCount ?? (listing ? listing.length : null),
    sourcesOn: row.enabledProviderCount,
    sources: row.providerCount,
  };
}

/** Whether a repository row has anything to open in place. */
export function canOpenRepository(row: InventoryRepositoryRow, listing?: readonly SitePlugin[] | null): boolean {
  return row.extensions.length > 0 || (listing?.length ?? 0) > 0;
}

/**
 * What a bulk action on these lines does, with what it passes by. Bulk Install
 * and bulk Turn on never bring a video platform in (`utils/defaultOff.ts`):
 * those come on one at a time, from their own row, and stay the viewer's.
 */
export function planExtensionBulk(lines: readonly ExtensionLine[]): {
  install: ExtensionLine[];
  turnOn: string[];
  turnOff: string[];
  /** Picked rows a bulk Install or Turn on passes by because they are off by default. */
  heldOff: number;
  /** Picked rows a bulk Install passes by because the viewer excluded them. */
  excluded: number;
} {
  const install: ExtensionLine[] = [];
  const turnOn: string[] = [];
  const turnOff: string[] = [];
  let heldOff = 0;
  let excluded = 0;
  for (const line of lines) {
    if (!line.entry) {
      if (line.leftOut) excluded++;
      else if (line.heldOff) heldOff++;
      else install.push(line);
      continue;
    }
    const name = line.entry.extension.internalName;
    if (line.heldOff) heldOff++;
    else if (line.entry.extension.enabled === false) turnOn.push(name);
    else turnOff.push(name);
  }
  return { install, turnOn, turnOff, heldOff, excluded };
}

/** The same for sources: Turn on passes by a video platform's sources. */
export function planProviderBulk(lines: readonly ProviderLine[]): { turnOn: string[]; turnOff: string[]; heldOff: number } {
  const turnOn: string[] = [];
  const turnOff: string[] = [];
  let heldOff = 0;
  for (const line of lines) {
    if (line.provider.defaultOff) heldOff++;
    else if (line.provider.enabled === false) turnOn.push(line.provider.name);
    else turnOff.push(line.provider.name);
  }
  return { turnOn, turnOff, heldOff };
}

/** "1 video platform stays off: turn it on from its own row." */
export function heldOffNote(count: number): string {
  return count === 1
    ? '1 video platform stays off by default: turn it on from its own row.'
    : `${count} video platforms stay off by default: turn one on from its own row.`;
}
