import type { Datastore } from './datastore';

/**
 * Which sources this app is currently allowed to ask.
 *
 * Two separate ideas are easy to conflate here, so: *enabled* is configuration
 * — a provider the user has switched off in the extensions screen is off
 * everywhere, permanently, and never appears in this file. *Scope* is a
 * narrowing on top of that, the answer to "just search this one site for a
 * minute". Empty means no narrowing, which is the normal state.
 *
 * It is persisted rather than passed per query because the requirement is that
 * the same configuration governs search, source discovery, streaming,
 * downloading and refresh. Threading a parameter through those five paths would
 * guarantee one of them eventually forgets it; reading one stored answer cannot
 * drift.
 *
 * **A selection is a filter, not a preference.** An earlier version widened
 * back to every source whenever the selection matched nothing currently
 * installed, on the theory that uninstalling your one scoped extension should
 * not silently turn search off. In practice that rule fired constantly — the
 * picker could offer a name no provider actually had — and the symptom was the
 * worst possible one: the user selects one site, and the app searches all two
 * hundred while the button still reads "1 source". Selecting nothing now
 * genuinely means nothing, and the unresolvable selection is reported instead
 * so the UI can say which sources went missing.
 */

const SETTINGS_KEY = 'cs3_search_scope';

export interface SearchScope {
  /** Extension provider names in scope. Empty means every enabled provider. */
  providers: string[];
  /** Torrent indexer ids in scope. Empty means every enabled indexer. */
  indexers: string[];
}

/**
 * An edit from the search-sources picker: the selection, plus the quick-setup
 * chips that produced it. The chips are stored with the profile or draft and
 * never narrow the search themselves (`sourceProfiles.ts`).
 */
export interface SearchScopeEdit extends Partial<SearchScope> {
  languages?: string[];
  contentTypes?: string[];
}

/** What one dimension of the scope resolves to against what exists right now. */
export interface ScopeResolution {
  /** True when the user narrowed this dimension at all. */
  narrowed: boolean;
  /**
   * What to actually ask. When narrowed this is the selection, intersected
   * with what is installed and enabled — never widened past it.
   */
  allowed: string[];
  /** Selected entries that are no longer installed, or were switched off. */
  missing: string[];
}

/** The scope as it applied to one search, for the UI to state plainly. */
export interface SearchScopeReport {
  /** False means this was a global search across everything enabled. */
  active: boolean;
  providers: string[];
  indexers: string[];
  /** Selected, and not able to answer now: what Search warns about and offers to fix. */
  missingProviders: string[];
  /** Selected, and since excluded by the viewer: left out without a warning. Absent in results saved before 2026-12-25. */
  excludedProviders?: string[];
  missingIndexers: string[];
}

export const GLOBAL_SCOPE_REPORT: SearchScopeReport = {
  active: false,
  providers: [],
  indexers: [],
  missingProviders: [],
  missingIndexers: [],
};

const EMPTY: SearchScope = { providers: [], indexers: [] };

export class SearchScopeStore {
  private datastore: Datastore;

  constructor(datastore: Datastore) {
    this.datastore = datastore;
  }

  public get(): SearchScope {
    const stored = this.datastore.getObject<Partial<SearchScope>>(SETTINGS_KEY, EMPTY);
    return {
      providers: Array.isArray(stored?.providers) ? stored.providers : [],
      indexers: Array.isArray(stored?.indexers) ? stored.indexers : [],
    };
  }

  public set(scope: Partial<SearchScope>): SearchScope {
    const next: SearchScope = {
      providers: [...new Set(scope.providers ?? [])],
      indexers: [...new Set(scope.indexers ?? [])],
    };
    this.datastore.setObject(SETTINGS_KEY, next);
    return next;
  }

  public clear(): SearchScope {
    return this.set(EMPTY);
  }

  public isActive(): boolean {
    const scope = this.get();
    return scope.providers.length > 0 || scope.indexers.length > 0;
  }

  /**
   * Narrows a candidate list to what is in scope.
   *
   * Selection order is preserved when narrowed, so "the first source I picked"
   * is also the first one asked.
   */
  private static resolve(candidates: string[], selected: string[]): ScopeResolution {
    if (selected.length === 0) {
      return { narrowed: false, allowed: candidates, missing: [] };
    }
    const available = new Set(candidates);
    const allowed: string[] = [];
    const missing: string[] = [];
    for (const entry of selected) {
      if (available.has(entry)) allowed.push(entry);
      else missing.push(entry);
    }
    return { narrowed: true, allowed, missing };
  }

  /**
   * A scope for one search only, overriding whatever is stored.
   *
   * This exists for the OTT platform pages, where the binding is a property of
   * *where the user is* rather than of a choice they made — opening the Netflix
   * page and typing into its search box means "search Netflix", and leaving the
   * page means it stops applying. Writing that through `set()` would make it
   * outlast the page, which is exactly the stuck-scope failure the strict
   * resolution rules elsewhere in this file were introduced to end: the picker
   * would read "1 source" on the Home screen with nothing explaining why.
   *
   * Same strictness as the stored path — intersected with what is enabled,
   * never widened past it, and an unresolvable name is reported rather than
   * ignored. An empty override is *not* a global search: it means the caller
   * asked for a set of providers and none of them is available, and answering
   * that by asking everything is how a provider-bound search silently becomes
   * a two-hundred-source one.
   */
  public static override(enabled: string[], selected: string[]): ScopeResolution {
    if (selected.length === 0) return { narrowed: true, allowed: [], missing: [] };
    return SearchScopeStore.resolve(enabled, selected);
  }

  public resolveIndexers(enabled: string[]): ScopeResolution {
    const scope = this.get();
    if (this.isActive() && scope.indexers.length === 0) {
      return { narrowed: true, allowed: [], missing: [] };
    }
    return SearchScopeStore.resolve(enabled, scope.indexers);
  }

  public resolveProviders(enabled: string[]): ScopeResolution {
    const scope = this.get();
    if (this.isActive() && scope.providers.length === 0) {
      return { narrowed: true, allowed: [], missing: [] };
    }
    return SearchScopeStore.resolve(enabled, scope.providers);
  }

  /** Both dimensions at once, in the shape the renderer renders. */
  public report(
    providers: ScopeResolution,
    indexers: ScopeResolution,
    isExcluded: (provider: string) => boolean = () => false
  ): SearchScopeReport {
    return {
      active: providers.narrowed || indexers.narrowed,
      providers: providers.narrowed ? providers.allowed : [],
      indexers: indexers.narrowed ? indexers.allowed : [],
      missingProviders: providers.missing.filter((name) => !isExcluded(name)),
      excludedProviders: providers.missing.filter(isExcluded),
      missingIndexers: indexers.missing,
    };
  }
}
