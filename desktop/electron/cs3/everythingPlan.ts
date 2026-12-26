/**
 * "Install everything": what each listed extension would get, and why.
 *
 * One plan answers the dialog's counts, the run that follows and setup's
 * "download everything", so what was shown is what happens. Pure: the lists,
 * the exclusions and the adult gate are handed in.
 *
 * Two different things keep an extension out, and each has its own choice:
 *
 * - **excluded**: the viewer said no to it or to its repository;
 * - **video platform**: it starts switched off and nobody was ever asked.
 *
 * One that is both needs both. Adult content is neither: while it is off, no
 * choice here brings an adult extension in. What speaks none of the viewer's
 * languages is downloaded switched off, unless they had excluded that very one
 * and now ask for it.
 */
import type { SitePlugin } from '../../src/types/plugin';
import type { Exclusion } from './exclusions.ts';
import { rankCopies, type ExtensionCopy } from './extensionCopies.ts';

export interface EverythingOptions {
  /** Also what the viewer turned off, uninstalled or left out, repositories included. */
  includeExcluded?: boolean;
  /** Also the video platforms that start switched off (`src/utils/defaultOff.ts`). */
  includeVideoPlatforms?: boolean;
  /** Also switch on what speaks none of the viewer's languages, which otherwise arrives switched off. */
  includeOtherLanguages?: boolean;
}

/** One repository's list, as read. */
export interface EverythingRepository {
  /** The address it was read from, which its extensions are filed under. */
  repositoryUrl: string;
  adult?: boolean;
  plugins: readonly SitePlugin[];
}

/** An extension that is on this computer already. */
export interface InstalledFact {
  plugin: SitePlugin;
  repositoryUrl: string;
}

export interface EverythingFacts {
  repositories: readonly EverythingRepository[];
  installed: ReadonlyMap<string, InstalledFact>;
  /** Whether the viewer turned the repository off or removed it. */
  isRepositoryExcluded(repositoryUrl: string): boolean;
  /** Why the extension itself is held back, whatever its repository. */
  exclusionOf(plugin: SitePlugin): Exclusion | null;
  /** A video platform nobody has turned on. */
  isHeldOff(plugin: SitePlugin): boolean;
  isAdult(plugin: SitePlugin): boolean;
  adultAllowed: boolean;
  /** Whether it speaks one of the viewer's languages, or names none. */
  isWanted(plugin: SitePlugin): boolean;
  /** Download size as the repository gives it, when it does. */
  sizeOf(plugin: SitePlugin): number | undefined;
  /** It failed for good, and none of these files is new (`extensionFailures.ts`). */
  hasFailed?(internalName: string, copies: readonly SitePlugin[]): boolean;
}

/** What has to be ticked for an extension to be part of the run. */
interface Held {
  excluded: boolean;
  platform: boolean;
}

export interface EverythingEntry extends Held {
  plugin: SitePlugin;
  repositoryUrl: string;
  /** Held back by itself, so installing it also lifts that. */
  switchOn: boolean;
  /** Installed switched off: none of the viewer's languages. */
  off: boolean;
  adult: boolean;
  bytes?: number;
}

export interface EverythingPlan {
  /** Everything that could be downloaded, whatever is ticked. */
  entries: EverythingEntry[];
  /** Installed already, and switched on when its choice is ticked. */
  switchedOff: Array<Held & { internalName: string }>;
  /** Installed already, and off for its language alone. */
  languageOff: string[];
  alreadyInstalled: number;
  /** Its maker marks it as not working. */
  notWorking: number;
  /** Tried before and failed for good: under Problems, with its reason, until a new file is published. */
  failedBefore: number;
  /** Left out because adult content is off. */
  adultHidden: number;
}

const isOwnNo = (why: Exclusion | null) => why === 'off' || why === 'uninstalled' || why === 'left-out';

export function planEverything(facts: EverythingFacts): EverythingPlan {
  const plan: EverythingPlan = {
    entries: [],
    switchedOff: [],
    languageOff: [],
    alreadyInstalled: facts.installed.size,
    notWorking: 0,
    failedBefore: 0,
    adultHidden: 0,
  };

  for (const { plugin, repositoryUrl } of facts.installed.values()) {
    if (!facts.adultAllowed && facts.isAdult(plugin)) continue;
    const why = facts.exclusionOf(plugin);
    // Its language keeps it off, which is a choice of its own.
    if (why === 'language') {
      plan.languageOff.push(plugin.internalName);
      continue;
    }
    const excluded = why === 'off' || facts.isRepositoryExcluded(repositoryUrl);
    const platform = facts.isHeldOff(plugin);
    if (excluded || platform) plan.switchedOff.push({ internalName: plugin.internalName, excluded, platform });
  }

  // The same extension is often published by several repositories: one the
  // viewer turned off must not hide the copy in one they kept.
  const isSetAside = (repository: EverythingRepository) => facts.isRepositoryExcluded(repository.repositoryUrl);
  const inOrder = [
    ...facts.repositories.filter((repository) => !isSetAside(repository)),
    ...facts.repositories.filter(isSetAside),
  ];

  /** Every copy that would do, in the order they are listed: the newest is what is installed. */
  const offered = new Map<string, { setAside: boolean; copies: Array<ExtensionCopy & { adult: boolean }> }>();
  const broken = new Set<string>();
  const hidden = new Set<string>();
  for (const repository of inOrder) {
    const setAside = isSetAside(repository);
    for (const plugin of repository.plugins) {
      const name = plugin?.internalName;
      if (!name || !plugin.url || facts.installed.has(name)) continue;
      const adult = repository.adult === true || facts.isAdult(plugin);
      // A copy elsewhere may still do, so neither of these counts as seen.
      if (adult && !facts.adultAllowed) {
        hidden.add(name);
        continue;
      }
      if (Number(plugin.status) === 0) {
        broken.add(name);
        continue;
      }
      const known = offered.get(name);
      // The copy of a repository they turned off counts only when there is no other.
      if (known && known.setAside !== setAside) continue;
      const copy = { plugin, repositoryUrl: repository.repositoryUrl, adult };
      if (known) known.copies.push(copy);
      else offered.set(name, { setAside, copies: [copy] });
    }
  }

  for (const [name, { setAside, copies }] of offered) {
    if (facts.hasFailed?.(name, copies.map((copy) => copy.plugin))) {
      plan.failedBefore++;
      continue;
    }
    const { plugin, repositoryUrl } = rankCopies(copies)[0];
    const adult = copies.some((copy) => copy.plugin === plugin && copy.adult);
    const ownNo = isOwnNo(facts.exclusionOf(plugin));
    const platform = facts.isHeldOff(plugin);
    const bytes = facts.sizeOf(plugin);
    plan.entries.push({
      plugin,
      repositoryUrl,
      excluded: ownNo || setAside,
      platform,
      switchOn: ownNo || platform,
      off: !ownNo && !platform && !facts.isWanted(plugin),
      adult,
      ...(typeof bytes === 'number' && bytes > 0 ? { bytes } : {}),
    });
  }
  plan.notWorking = [...broken].filter((name) => !offered.has(name)).length;
  plan.adultHidden = [...hidden].filter((name) => !offered.has(name) && !broken.has(name)).length;
  return plan;
}

/** Whether these choices let one in. */
export const isPicked = (held: Held, options: EverythingOptions): boolean =>
  (!held.excluded || options.includeExcluded === true) && (!held.platform || options.includeVideoPlatforms === true);

/** Downloads that need the same ticks and end up in the same state, added up. */
export interface EverythingSlice extends Held {
  off: boolean;
  count: number;
  bytes: number;
  /** How many of them did not say how big they are. */
  unsized: number;
  adult: number;
}

/** The plan as the dialog shows it: sums for any choice, never a thousand names. */
export interface EverythingPreview {
  slices: EverythingSlice[];
  switchedOff: Array<Held & { count: number }>;
  /** Installed already, and off for its language alone. */
  languageOff: number;
  alreadyInstalled: number;
  notWorking: number;
  failedBefore: number;
  adultHidden: number;
}

export function previewOf(plan: EverythingPlan): EverythingPreview {
  const slices = new Map<string, EverythingSlice>();
  for (const { excluded, platform, off, adult, bytes } of plan.entries) {
    const key = `${excluded}${platform}${off}`;
    const slice = slices.get(key) ?? { excluded, platform, off, count: 0, bytes: 0, unsized: 0, adult: 0 };
    slice.count++;
    if (bytes) slice.bytes += bytes;
    else slice.unsized++;
    if (adult) slice.adult++;
    slices.set(key, slice);
  }
  const switchedOff = new Map<string, Held & { count: number }>();
  for (const { excluded, platform } of plan.switchedOff) {
    const key = `${excluded}${platform}`;
    const group = switchedOff.get(key) ?? { excluded, platform, count: 0 };
    group.count++;
    switchedOff.set(key, group);
  }
  const { alreadyInstalled, notWorking, failedBefore, adultHidden } = plan;
  return { slices: [...slices.values()], switchedOff: [...switchedOff.values()], languageOff: plan.languageOff.length, alreadyInstalled, notWorking, failedBefore, adultHidden };
}
