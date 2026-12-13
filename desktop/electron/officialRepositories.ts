import officialReposData from './official_repositories.json';

export interface OfficialRepository {
  id: string;
  name: string;
  internalName: string;
  shortcode?: string;
  description: string;
  url: string;
  rawRepoUrl: string;
  communityUrl?: string;
  category:
    | 'Official'
    | 'Regional'
    | 'Anime'
    | 'Movies & Shows'
    | 'Community'
    | 'Compatibility'
    | 'Adult';
  language: string;
  /**
   * Where its content is from (PRD-54): region ids from `cs3/regions.ts`, or
   * `"*"` for a global repository. Decides which viewers get it on first run.
   */
  regions?: string[];
  /** ISO 639-1 codes its content is in; `mul` for multilingual. */
  languages?: string[];
  iconUrl?: string;
  isInstalled?: boolean;
  /**
   * Installed automatically on first launch.
   *
   * Reserved for the repositories driven end-to-end by
   * `tools/e2e/provider-e2e.mjs` — loaded, searched, and in at least one case
   * streamed. Adding a repository here is a claim that a new user will get
   * working results from it without touching a setting, so it needs the test
   * run behind it, not an assumption.
   */
  bundled?: boolean;
  /**
   * Adult content. Never bundled, never bootstrapped, and not shown at all
   * until the user turns adult content on — see `BootstrapService`.
   */
  adult?: boolean;
  /**
   * Whether `rawRepoUrl` was confirmed to return a document, as of the date in
   * `docs/done/35`. The catalogue previously assumed every repository lived under
   * the `recloudstream` organisation on a `builds` branch; 23 of 26 entries were
   * wrong and returned 404, and the branch varies per repository.
   */
  verified: boolean;
  /**
   * Which document `rawRepoUrl` points at. Most repositories publish a
   * `repo.json` wrapper, but some publish the plugin array directly, and the two
   * parse differently.
   */
  documentKind: 'repository' | 'pluginList' | 'unknown';
  /** Where this catalogue entry originated: curated in-app or synced live from the community directory. */
  source?: 'curated' | 'directory';
}

export const OFFICIAL_REPOSITORIES: OfficialRepository[] = officialReposData as OfficialRepository[];
