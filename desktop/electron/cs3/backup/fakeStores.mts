import type { HistoryEvent } from '../../../src/types/history.ts';
import type { LibraryEntry } from '../../../src/types/library.ts';
import type { BackupSectionDeps } from '../backupSections.ts';
import type { Bookmark } from '../bookmarkStore.ts';
import type { WatchProgress } from '../libraryStore.ts';
import type { DatastoreRow } from './datastoreCategories.ts';

/** Every store a backup touches, in memory, for the tests of the section table. */
export function fakeDeps() {
  const state = {
    datastore: [] as DatastoreRow[],
    repositories: [] as string[],
    plugins: [] as Array<{ internalName: string; name: string; repositoryUrl: string; url: string; version: number; tvTypes?: string[] }>,
    offered: new Map<string, Array<{ internalName: string; name: string; url: string; version: number; tvTypes?: string[] }>>(),
    unreachable: new Set<string>(),
    marks: { uninstalled: [], leftOut: [], offForLanguage: [], allowed: [] } as Record<string, string[]>,
    providers: [] as string[],
    removals: new Map<string, number>(),
    votes: { salt: 'salt-of-this-computer', votes: [] as Array<{ provider: string; key: string; vote: 'up' | 'down'; at: number }> },
    sharingOff: [] as string[],
    view: {} as Record<string, string>,
    viewChanges: null as Record<string, string | null> | null,
    entries: [] as LibraryEntry[],
    progress: [] as WatchProgress[],
    sources: [] as unknown[],
    played: [] as unknown[],
    history: [] as HistoryEvent[],
    bookmarks: [] as Bookmark[],
    snapshots: [] as Array<{ url: string; title: string; pinned: boolean; verifiedAt: number }>,
    searches: [] as Array<{ query: string; at: number }>,
    savedSearches: [] as Array<{ id: string; query: string; savedAt: number; results: unknown[]; providers: string[]; indexers: string[] }>,
    outcomes: {} as Record<string, { url: string; at: number }>,
    indexers: [] as Array<{ id: string; name: string; kind: string; enabled: boolean; baseUrl?: string; apiKey?: string }>,
    preferences: {} as Record<string, string>,
    ranking: {} as Record<string, unknown>,
    disabled: { provider: [] as string[], extension: [] as string[], repository: [] as string[] },
    jobs: [] as unknown[],
    known: [] as unknown[],
    adultAllowed: false,
    adultNotified: 0,
  };
  const toggle = (list: string[], names: string[], enabled: boolean) =>
    enabled ? list.filter((name) => !names.includes(name)) : [...new Set([...list, ...names])];
  const unused = () => {
    throw new Error('not used by this test');
  };
  const deps = {
    datastore: {
      rows: () => state.datastore,
      writeRows: (put: DatastoreRow[], remove: Array<{ bucket: string; key: string }>) => {
        const drop = new Set([...remove, ...put].map((row) => `${row.bucket}:${row.key}`));
        state.datastore = [...state.datastore.filter((row) => !drop.has(`${row.bucket}:${row.key}`)), ...put];
      },
    },
    plugins: {
      getInstalledRepositories: () => state.repositories,
      addRepository: async (url: string) => {
        if (state.unreachable.has(url)) return { ok: false, message: 'That repository could not be read.' };
        state.repositories.push(url);
        return { ok: true, message: 'Added' };
      },
      getInstalledPlugins: () => state.plugins,
      fetchRepository: async (url: string) => {
        if (state.unreachable.has(url)) throw new Error('offline');
        return { plugins: state.offered.get(url) ?? [] };
      },
      rememberKnownPlugins: (rows: unknown[]) => {
        state.known.push(...rows);
        return rows.length;
      },
      exportProviderOrigins: () => ({}),
      importProviderOrigins: () => 0,
      getProvidersList: () => state.providers,
      extensionMarks: () => state.marks,
      setExtensionMark: (mark: string, names: string[], marked: boolean) => {
        state.marks[mark] = toggle(state.marks[mark], names, !marked);
      },
      getDisabledProviders: () => state.disabled.provider,
      getDisabledExtensions: () => state.disabled.extension,
      getDisabledRepositories: () => state.disabled.repository,
      setProvidersEnabled: (names: string[], enabled: boolean) => {
        state.disabled.provider = toggle(state.disabled.provider, names, enabled);
      },
      setExtensionsEnabled: (names: string[], enabled: boolean) => {
        state.disabled.extension = toggle(state.disabled.extension, names, enabled);
      },
      setRepositoriesEnabled: (names: string[], enabled: boolean) => {
        state.disabled.repository = toggle(state.disabled.repository, names, enabled);
      },
    },
    enqueueExtensionJobs: (requests: unknown[]) => {
      state.jobs.push(...requests);
    },
    isAdultAllowed: () => state.adultAllowed,
    adult: {
      notifyAdultChange: () => {
        state.adultNotified++;
      },
    },
    library: {
      exportAll: () => ({ entries: state.entries, progress: state.progress, sources: state.sources }),
      exportPlayedSources: () => state.played,
      replaceEntries: (rows: LibraryEntry[]) => (state.entries = rows),
      replaceProgress: (rows: WatchProgress[]) => (state.progress = rows),
      replaceSourceMemory: (rows: unknown[]) => (state.sources = rows),
      replacePlayedSources: (rows: unknown[]) => (state.played = rows),
    },
    history: { exportAll: () => state.history, replaceAll: (rows: HistoryEvent[]) => (state.history = rows) },
    bookmarks: { list: () => state.bookmarks, replaceAll: (rows: Bookmark[]) => (state.bookmarks = rows) },
    pageSnapshots: { list: () => state.snapshots, replacePinned: (rows: typeof state.snapshots) => (state.snapshots = rows) },
    // Kept to fifty, newest first, as the store does.
    searchHistory: {
      list: () => state.searches,
      replaceAll: (rows: typeof state.searches) => (state.searches = [...rows].sort((a, b) => b.at - a.at).slice(0, 50)),
    },
    savedSearches: { exportAll: () => state.savedSearches, replaceAll: (rows: typeof state.savedSearches) => (state.savedSearches = rows) },
    titleOutcomes: {
      list: () => state.outcomes,
      replaceAll: (rows: Array<{ url: string; at: number }>) => (state.outcomes = Object.fromEntries(rows.map((row) => [row.url, row]))),
    },
    providerAnalytics: {
      getSettings: () => state.ranking,
      setSettings: (next: Record<string, unknown>) => (state.ranking = { ...state.ranking, ...next }),
      getPreferences: () => state.preferences,
      setPreference: (provider: string, preference: string | null) => {
        if (preference === null) delete state.preferences[provider];
        else state.preferences[provider] = preference;
      },
    },
    downloads: { getTasks: () => [], restoreTasks: unused },
    indexers: { getConfigs: () => state.indexers, saveConfigs: (rows: typeof state.indexers) => (state.indexers = rows) },
    removals: { at: (kind: string, key: string) => state.removals.get(`${kind}:${key}`) },
    votes: {
      exportVotes: () => state.votes,
      adoptMarks: (salt: string) => {
        if (state.votes.votes.length === 0) state.votes.salt = salt;
      },
      restoreVotes: (votes: typeof state.votes.votes) => (state.votes.votes = votes),
    },
    sharing: { off: () => state.sharingOff, switchOff: (kind: string) => state.sharingOff.push(kind) },
    view: {
      read: () => state.view,
      write: (changes: Record<string, string | null>) => {
        state.viewChanges = changes;
        for (const [key, value] of Object.entries(changes)) {
          if (value === null) delete state.view[key];
          else state.view[key] = value;
        }
      },
    },
  } as unknown as BackupSectionDeps;
  return { deps, state };
}
