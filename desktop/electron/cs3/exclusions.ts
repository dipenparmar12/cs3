/**
 * Whether bulk and automatic actions leave an extension alone, and why.
 *
 * Every such path asks this one rule (`PluginManager.exclusionOf`), and a
 * queued job asks again when it starts. Only an action on the one item itself
 * passes it by. `language` is not the viewer's doing: setup downloaded it
 * switched off because it speaks none of their languages, and adding the
 * language turns it on.
 */
export type Exclusion =
  | 'repository-removed'
  | 'repository-off'
  | 'uninstalled'
  | 'left-out'
  | 'off'
  | 'language'
  | 'video-platform';

export interface ExclusionFacts {
  repository?: 'repository-removed' | 'repository-off' | null;
  uninstalled: boolean;
  leftOut: boolean;
  off: boolean;
  /** Switched off by setup, not by the viewer. */
  offForLanguage: boolean;
  /** A video platform nobody has turned on (`utils/defaultOff.ts`). */
  heldOff: boolean;
}

export function exclusionOf(facts: ExclusionFacts): Exclusion | null {
  if (facts.repository) return facts.repository;
  if (facts.uninstalled) return 'uninstalled';
  if (facts.leftOut) return 'left-out';
  if (facts.off) return facts.offForLanguage ? 'language' : 'off';
  return facts.heldOff ? 'video-platform' : null;
}

/** For a job that finds its extension excluded by the time it starts. */
export const EXCLUSION_TEXT: Record<Exclusion, string> = {
  'repository-removed': 'you removed its repository',
  'repository-off': 'its repository is turned off',
  uninstalled: 'you uninstalled it',
  'left-out': 'you excluded it',
  off: 'it is turned off',
  language: 'it is in a language you did not choose',
  'video-platform': 'video platforms are off until you turn one on',
};

/** Installed and switched off, by whoever: updated only when the viewer says so. */
export const isTurnedOff = (why: Exclusion | null): boolean =>
  why === 'off' || why === 'language' || why === 'repository-off' || why === 'video-platform';
