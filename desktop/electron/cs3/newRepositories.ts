import type { OfficialRepository } from '../officialRepositories.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';

/**
 * Pure planning and normalisation helpers for dynamic community repository
 * discovery and opt-out auto-adding.
 *
 * The upstream directory (`recloudstream/cs-repos/master/repos-db.json`) lists
 * community-maintained Android CloudStream repositories as raw URLs. This
 * module turns live directory URLs into catalogue rows, merges them with the
 * curated list without duplicates, respects the adult gate, and remembers
 * repositories the user explicitly removed so auto-add never brings them back.
 */

const ADULT_NAME_RE = /(?:^|[^a-z0-9])(18\+|18plus|nsfw|xxx|porn|hentai|adult[\s-]?only)(?:$|[^a-z0-9])/i;

export function canonicalRepoAddress(url: string): string {
  return String(url ?? '')
    .trim()
    .replace('/refs/heads/', '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * Stable identity for a repository across raw/project/CDN spellings
 * (`owner/repo` on Git hosts, else canonical URL).
 */
export function repositoryIdentity(url: string): string {
  const canonical = canonicalRepoAddress(url);
  if (!canonical) return '';
  try {
    const parsed = new URL(canonical);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (parsed.hostname.includes('jsdelivr') && segments[0] === 'gh' && segments.length >= 3) {
      return `${segments[1]}/${segments[2].split('@')[0]}`;
    }
    if (/github|gitlab|disroot|codeberg/.test(parsed.hostname) && segments.length >= 2) {
      return `${segments[0]}/${segments[1].replace(/\.git$/, '')}`;
    }
    return canonical;
  } catch {
    return canonical;
  }
}

export function projectUrlFromRaw(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (parsed.hostname === 'raw.githubusercontent.com' && segments.length >= 2) {
      return `https://github.com/${segments[0]}/${segments[1]}`;
    }
    if (parsed.hostname.includes('jsdelivr') && segments[0] === 'gh' && segments.length >= 3) {
      return `https://github.com/${segments[1]}/${segments[2].split('@')[0]}`;
    }
    if (parsed.hostname === 'gitlab.com' && segments.length >= 2) {
      return `https://gitlab.com/${segments[0]}/${segments[1]}`;
    }
    if ((parsed.hostname === 'git.disroot.org' || parsed.hostname === 'codeberg.org') && segments.length >= 2) {
      return `${parsed.origin}/${segments[0]}/${segments[1]}`;
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

function isNsfwPlugin(plugin: SitePlugin): boolean {
  const types = (plugin.tvTypes ?? []).map((t) => String(t).toUpperCase());
  return types.includes('NSFW');
}

export function isAdultRepository(input: {
  name?: string;
  description?: string;
  url?: string;
  plugins?: readonly SitePlugin[];
}): boolean {
  if (input.name && ADULT_NAME_RE.test(input.name)) return true;
  if (input.url && ADULT_NAME_RE.test(input.url)) return true;
  const plugins = input.plugins ?? [];
  if (plugins.length > 0) {
    const nsfwCount = plugins.filter(isNsfwPlugin).length;
    if (nsfwCount > 0 && nsfwCount * 2 >= plugins.length) return true;
  }
  return false;
}

export function inferRepositoryLanguage(plugins: readonly SitePlugin[]): {
  language: string;
  languages: string[];
} {
  const counts = new Map<string, number>();
  for (const plugin of plugins) {
    const raw = String(plugin.language ?? '').trim().toLowerCase();
    if (!raw || raw === 'none' || raw === 'unknown') continue;
    const base = raw.split(/[-_]/)[0];
    if (/^[a-z]{2,3}$/.test(base)) {
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return { language: 'Multilingual', languages: ['mul'] };

  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const topCodes = sorted.slice(0, 5).map(([code]) => code);

  let displayNames: Intl.DisplayNames | null = null;
  try {
    displayNames = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    displayNames = null;
  }
  const labelFor = (code: string) => {
    const label = displayNames?.of(code);
    return label ? label.charAt(0).toUpperCase() + label.slice(1) : code.toUpperCase();
  };

  if (sorted.length === 1) {
    return { language: labelFor(sorted[0][0]), languages: topCodes };
  }
  if (sorted.length === 2) {
    return {
      language: `${labelFor(sorted[0][0])} / ${labelFor(sorted[1][0])}`,
      languages: topCodes,
    };
  }
  return { language: 'Multilingual', languages: topCodes };
}

function slugify(value: string): string {
  const clean = value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return clean.slice(0, 48) || 'repo';
}

export function buildDirectoryRepository(input: {
  url: string;
  name?: string;
  description?: string;
  iconUrl?: string;
  plugins: readonly SitePlugin[];
}): OfficialRepository {
  const identity = repositoryIdentity(input.url);
  const fallbackName = identity.includes('/') ? identity.split('/')[1] : identity || 'Community Repository';
  const name = input.name?.trim() || fallbackName;
  const adult = isAdultRepository({
    name,
    description: input.description,
    url: input.url,
    plugins: input.plugins,
  });
  const { language, languages } = inferRepositoryLanguage(input.plugins);
  const working = input.plugins.filter((p) => Number(p.status) !== 0).length;
  const summary = `${working} of ${input.plugins.length} extensions working · synced from the CloudStream community directory.`;
  const description = input.description?.trim() ? `${input.description.trim()} — ${summary}` : summary;

  return {
    id: `dir_${slugify(identity || name)}`,
    name,
    internalName: fallbackName,
    description,
    url: projectUrlFromRaw(input.url),
    rawRepoUrl: input.url,
    iconUrl: input.iconUrl || undefined,
    category: adult ? 'Adult' : 'Community',
    language,
    languages,
    regions: ['*'],
    verified: true,
    documentKind: 'repository',
    ...(adult ? { adult: true } : {}),
    source: 'directory',
  };
}

export interface DirectorySyncPlan {
  /** Directory URLs that should be fetched to check liveness, adult status and auto-add eligibility. */
  toProbe: string[];
  /** Directory URLs skipped before probing, with reasons for logging. */
  skipped: Array<{ url: string; reason: string }>;
}

/**
 * Chooses which directory addresses are candidates to auto-add.
 *
 * Skips anything already installed, anything the user previously removed, and
 * anything the curated catalogue already marks adult (while adult mode is off)
 * or unverified.
 */
export function planDirectoryAutoAdd(input: {
  directoryAddresses: readonly string[];
  installedRepositories: readonly string[];
  removedRepositories: readonly string[];
  officialRepositories: ReadonlyArray<Pick<OfficialRepository, 'url' | 'rawRepoUrl' | 'adult' | 'verified'>>;
  adultAllowed: boolean;
}): DirectorySyncPlan {
  const installedIds = new Set<string>();
  for (const url of input.installedRepositories) {
    installedIds.add(canonicalRepoAddress(url));
    installedIds.add(repositoryIdentity(url));
  }

  const removedIds = new Set<string>();
  for (const url of input.removedRepositories) {
    removedIds.add(canonicalRepoAddress(url));
    removedIds.add(repositoryIdentity(url));
  }

  const officialByKey = new Map<string, Pick<OfficialRepository, 'url' | 'rawRepoUrl' | 'adult' | 'verified'>>();
  for (const repo of input.officialRepositories) {
    officialByKey.set(canonicalRepoAddress(repo.rawRepoUrl), repo);
    officialByKey.set(repositoryIdentity(repo.rawRepoUrl), repo);
    officialByKey.set(repositoryIdentity(repo.url), repo);
  }

  const toProbe: string[] = [];
  const skipped: DirectorySyncPlan['skipped'] = [];
  const seen = new Set<string>();

  for (const rawUrl of input.directoryAddresses) {
    const canon = canonicalRepoAddress(rawUrl);
    const id = repositoryIdentity(rawUrl);
    if (!canon || seen.has(canon) || (id && seen.has(id))) continue;
    seen.add(canon);
    if (id) seen.add(id);

    if (installedIds.has(canon) || (id && installedIds.has(id))) {
      skipped.push({ url: rawUrl, reason: 'already installed' });
      continue;
    }
    if (removedIds.has(canon) || (id && removedIds.has(id))) {
      skipped.push({ url: rawUrl, reason: 'removed by user' });
      continue;
    }
    const curated = officialByKey.get(canon) ?? (id ? officialByKey.get(id) : undefined);
    if (curated) {
      if (curated.adult && !input.adultAllowed) {
        skipped.push({ url: rawUrl, reason: 'adult repository while adult content is off' });
        continue;
      }
      if (!curated.verified) {
        skipped.push({ url: rawUrl, reason: 'marked unverified in catalogue' });
        continue;
      }
    }
    if (!input.adultAllowed && ADULT_NAME_RE.test(rawUrl)) {
      skipped.push({ url: rawUrl, reason: 'adult repository while adult content is off' });
      continue;
    }

    toProbe.push(rawUrl);
  }

  return { toProbe, skipped };
}

/**
 * Merges curated repositories with dynamically synced community directory
 * entries, deduplicating by canonical URL and repository identity and applying
 * the adult gate to both sets.
 */
export function mergeCatalogueRepositories(
  official: readonly OfficialRepository[],
  directory: readonly OfficialRepository[],
  adultAllowed: boolean
): OfficialRepository[] {
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  const result: OfficialRepository[] = [];

  for (const repo of official) {
    seen.add(canonicalRepoAddress(repo.rawRepoUrl));
    seen.add(repositoryIdentity(repo.rawRepoUrl));
    seen.add(repositoryIdentity(repo.url));
    seenIds.add(repo.id);
    if (!repo.adult || adultAllowed) result.push(repo);
  }

  for (const repo of directory) {
    const canon = canonicalRepoAddress(repo.rawRepoUrl);
    const id = repositoryIdentity(repo.rawRepoUrl);
    if (seen.has(canon) || (id && seen.has(id)) || seenIds.has(repo.id)) continue;
    seen.add(canon);
    if (id) seen.add(id);
    seenIds.add(repo.id);
    if (!repo.adult || adultAllowed) result.push(repo);
  }

  return result;
}
