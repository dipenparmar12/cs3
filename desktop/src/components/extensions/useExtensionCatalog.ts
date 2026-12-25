/**
 * Everything the extensions screen reads and every action it takes.
 *
 * Split out so the views stay renderers. The rule that matters most here is
 * **re-read after every mutation rather than patching local state**: the main
 * process owns the enable cascade — a provider answers only when it, its
 * extension, its repository and the adult gate all allow it — and a screen that
 * predicts the result of a toggle will eventually disagree with what a search
 * will actually ask. When that happens the screen is lying about the app's
 * behaviour, which is worse than a re-render.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin';
import type { OfficialRepository } from '../../../electron/officialRepositories';
import type { ProviderLoadProgress } from '../../../electron/pluginManager';
import { describeError } from '../../utils/errors';
import { DEFAULT_OFF_ALLOWED_KEY } from '../../utils/defaultOff';
import { useAdultState } from '../../utils/useAdultMode';

/**
 * The catalogue entry, re-exported from where it is defined.
 *
 * Imported from the main-process module rather than restated here, so there is
 * one definition. A structural copy compiles happily and then drifts — the copy
 * this replaced was missing `internalName` and `documentKind`, which is exactly
 * the kind of divergence that only surfaces when something reads a field the
 * copy never had.
 */
export type { OfficialRepository } from '../../../electron/officialRepositories';

export interface CatalogState {
  tree: ProviderTreeRepository[];
  /** Installed repository URLs, which is all the main process stores. */
  installedRepositories: string[];
  installedPlugins: SitePlugin[];
  official: OfficialRepository[];
  /** Extensions explicitly uninstalled by the user (skipped by bulk install). */
  uninstalledExtensions: string[];
  /** Extensions explicitly unchecked/excluded from bulk install. */
  bulkExcludedExtensions: string[];
  languageOffExtensions: string[];
  /** Sources switched off by name, installed or not. */
  disabledProviders: string[];
  removedRepositories: string[];
  /** Video platforms the viewer turned on (`utils/defaultOff.ts`). */
  defaultOffAllowed: string[];
  /** How far loading had got at the last read (`ExtensionLoadNotice` follows it live). */
  progress: ProviderLoadProgress | null;
  loading: boolean;
  error: string | null;
}

const EMPTY: CatalogState = {
  tree: [],
  installedRepositories: [],
  installedPlugins: [],
  official: [],
  uninstalledExtensions: [],
  bulkExcludedExtensions: [],
  languageOffExtensions: [],
  disabledProviders: [],
  removedRepositories: [],
  defaultOffAllowed: [],
  progress: null,
  loading: true,
  error: null,
};

/** While extensions load, their rows fill in this often. */
const LOADING_REFRESH_MS = 4_000;

const KEY_UNINSTALLED_EXTENSIONS = 'cs3_uninstalled_extensions';
const KEY_BULK_EXCLUDED_EXTENSIONS = 'cs3_bulk_excluded_extensions';
const KEY_LANGUAGE_OFF_EXTENSIONS = 'cs3_language_off_extensions';
const KEY_DISABLED_PROVIDERS = 'cs3_disabled_providers';
const KEY_REMOVED_REPOSITORIES = 'cs3_removed_repositories';

export function useExtensionCatalog() {
  const [state, setState] = useState<CatalogState>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  /** Guards against a slow refresh landing after the component has gone. */
  const alive = useRef(true);
  const revision = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const request = ++revision.current;
    const api = window.cloudstream;
    if (!api) {
      setState((current) => ({ ...current, loading: false, error: 'Bridge unavailable.' }));
      return;
    }

    try {
      const [treeResponse, repositories, plugins, official, uninstalled, bulkExcluded, defaultOffAllowed, languageOff, removed, disabledProviders] = await Promise.all([
        api.getProviderTree(),
        api.getInstalledRepositories(),
        api.getInstalledPlugins(),
        api.getOfficialRepositories(),
        api.getObject<string[]>(KEY_UNINSTALLED_EXTENSIONS, []),
        api.getObject<string[]>(KEY_BULK_EXCLUDED_EXTENSIONS, []),
        api.getObject<string[]>(DEFAULT_OFF_ALLOWED_KEY, []),
        api.getObject<string[]>(KEY_LANGUAGE_OFF_EXTENSIONS, []),
        api.getObject<string[]>(KEY_REMOVED_REPOSITORIES, []),
        api.getObject<string[]>(KEY_DISABLED_PROVIDERS, []),
      ]);

      if (!alive.current || revision.current !== request) return;
      setState({
        tree: treeResponse?.tree ?? [],
        installedRepositories: repositories ?? [],
        installedPlugins: plugins ?? [],
        official: official ?? [],
        uninstalledExtensions: Array.isArray(uninstalled) ? uninstalled : [],
        bulkExcludedExtensions: Array.isArray(bulkExcluded) ? bulkExcluded : [],
        languageOffExtensions: Array.isArray(languageOff) ? languageOff : [],
        disabledProviders: Array.isArray(disabledProviders) ? disabledProviders : [],
        removedRepositories: Array.isArray(removed) ? removed : [],
        defaultOffAllowed: Array.isArray(defaultOffAllowed) ? defaultOffAllowed : [],
        progress: treeResponse?.progress ?? null,
        loading: false,
        error: treeResponse?.ok === false ? (treeResponse.error ?? null) : null,
      });
    } catch (error) {
      if (!alive.current || revision.current !== request) return;
      setState((current) => ({
        ...current,
        loading: false,
        error: describeError(error),
      }));
    }
  }, []);

  // The catalogue and tree are filtered by the adult gate in the main process,
  // so a change made anywhere has to re-read them.
  const adultAllowed = useAdultState().allowed;
  useEffect(() => {
    void refresh();
  }, [refresh, adultAllowed]);

  // First-run bootstrap and background provider loads add repositories and
  // extensions outside the manual job queue; refresh live so the Extensions
  // screen populates immediately without leaving the tab or restarting.
  useEffect(() => {
    const api = window.cloudstream;
    if (!api) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastInstalled = -1;
    let lastLoadRead = Date.now();
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refresh();
      }, 300);
    };
    const disposeBootstrap = api.onBootstrapProgress?.((progress) => {
      if (progress.phase === 'done' || (progress.phase === 'running' && progress.installed !== lastInstalled)) {
        lastInstalled = progress.installed;
        schedule();
      }
    });
    const disposeProviderLoad = api.onProviderLoadProgress?.((progress) => {
      if (progress.running && Date.now() - lastLoadRead < LOADING_REFRESH_MS) return;
      lastLoadRead = Date.now();
      schedule();
    });
    return () => {
      if (timer) clearTimeout(timer);
      disposeBootstrap?.();
      disposeProviderLoad?.();
    };
  }, [refresh]);

  /**
   * Runs one quick mutation, then re-reads. See the note at the top of this file.
   *
   * Installs, updates and repository adds are not here: they take seconds to
   * minutes, so they go through the background job queue (`useExtensionJobs`)
   * and the screen re-reads when a job settles.
   */
  const run = useCallback(
    async (key: string, action: () => Promise<unknown>) => {
      setBusy(key);
      try {
        await action();
        await refresh();
      } catch (error) {
        if (alive.current) {
          setState((current) => ({
            ...current,
            error: describeError(error),
          }));
        }
      } finally {
        if (alive.current) setBusy(null);
      }
    },
    [refresh]
  );

  const actions = {
    setRepositoryEnabled: (id: string, enabled: boolean) =>
      run(`repo:${id}`, () => window.cloudstream!.setRepositoryEnabled(id, enabled)),
    setExtensionEnabled: (internalName: string, enabled: boolean) =>
      run(`ext:${internalName}`, () =>
        window.cloudstream!.setExtensionEnabled(internalName, enabled)
      ),
    setProviderEnabled: (name: string, enabled: boolean) =>
      run(`provider:${name}`, () => window.cloudstream!.setProviderEnabled(name, enabled)),
    setProvidersEnabled: (names: string[], enabled: boolean) =>
      run('providers:bulk', () => window.cloudstream!.setProvidersEnabled(names, enabled)),
    uninstallPlugin: (internalName: string) =>
      run(`uninstall:${internalName}`, () => window.cloudstream!.uninstallPlugin(internalName)),
    addBulkExcluded: (names: string[]) =>
      run('bulk-exclude:add', async () => {
        if (names.length === 0) return;
        const current = (await window.cloudstream!.getObject<string[]>(KEY_BULK_EXCLUDED_EXTENSIONS, [])) ?? [];
        const next = [...new Set([...current, ...names])];
        await window.cloudstream!.setObject(KEY_BULK_EXCLUDED_EXTENSIONS, next);
      }),
    removeBulkExcluded: (names: string[]) =>
      run('bulk-exclude:remove', async () => {
        if (names.length === 0) return;
        const drop = new Set(names);
        const current = (await window.cloudstream!.getObject<string[]>(KEY_BULK_EXCLUDED_EXTENSIONS, [])) ?? [];
        await window.cloudstream!.setObject(
          KEY_BULK_EXCLUDED_EXTENSIONS,
          current.filter((id) => !drop.has(id))
        );
      }),
    removeUninstalledExclusion: (names: string[]) =>
      run('uninstalled:remove', async () => {
        if (names.length === 0) return;
        const drop = new Set(names);
        const current = (await window.cloudstream!.getObject<string[]>(KEY_UNINSTALLED_EXTENSIONS, [])) ?? [];
        await window.cloudstream!.setObject(
          KEY_UNINSTALLED_EXTENSIONS,
          current.filter((id) => !drop.has(id))
        );
      }),
    /**
     * Removing a repository uninstalls what it installed.
     *
     * Deleting only the URL is what "I can't turn off the default repositories"
     * actually was: the extensions stayed on disk, loaded, and answering
     * searches, so "remove" changed nothing observable. `setRepositoryEnabled`
     * is the reversible alternative and keeps the archives.
     */
    removeRepository: (url: string) =>
      run(`remove:${url}`, () => window.cloudstream!.removeRepository(url)),
  };

  /**
   * Reads a repository's plugin list. Not a mutation, so it does not refresh.
   *
   * This used to note that there was deliberately no "add repository" action,
   * because the main process had no such concept — `installedRepoUrls` only
   * gained a URL when an extension was installed *from* it, so an Add button
   * would have created a row that vanished on the next read. That was an
   * accurate description of a gap rather than a design: it meant the only
   * repositories a user ever saw listed were the four bundled ones, and any
   * other had to be kept somewhere outside the app and pasted back to browse.
   * `addRepository` closes it, verifying the address before keeping it.
   */
  const browseRepository = useCallback(async (url: string) => {
    const response = await window.cloudstream?.fetchRepository(url);
    if (!response?.ok || !response.repository) {
      throw new Error(response?.error ?? 'That repository could not be read.');
    }
    return response.repository;
  }, []);

  /** The stored listing, or null if this repository has never been read. Instant. */
  const peekRepository = useCallback(async (url: string) => {
    const response = await window.cloudstream?.peekRepository?.(url);
    return response?.ok ? response.repository : null;
  }, []);

  return { state, busy, refresh, actions, browseRepository, peekRepository };
}
