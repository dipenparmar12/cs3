/**
 * Extension updates as the Extensions screen knows them: what waits, what is
 * running, what failed, and the actions on them.
 *
 * Held once by the screen and shared by the button in its header
 * (`UpdateButton.tsx`) and the list under the Updates filter
 * (`ExtensionUpdates.tsx`), so the two cannot disagree. Every update runs in
 * the job queue; nothing here downloads.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AvailableUpdate,
  ExtensionNotice,
  IgnoredExtensionUpdate,
  UpdateSettings,
} from '../../../electron/cs3/extensionUpdater';
import { describeError } from '../../utils/errors';
import { useAdultState } from '../../utils/useAdultMode';
import { useExtensionJobs } from './useExtensionJobs';
import { describeUpdateButton, isRunning } from './updateButtonModel';

/** How long "Updated 12" stands before the button is quiet again. */
const UPDATED_FOR_MS = 6000;

export type ExtensionUpdatesState = ReturnType<typeof useExtensionUpdates>;

export function useExtensionUpdates(onUpdated: () => void) {
  // The screen may hand over a new function on every render; effects call the newest and never re-run for it.
  const callback = useRef(onUpdated);
  callback.current = onUpdated;
  const updated = useCallback(() => callback.current(), []);

  const api = window.cloudstream;
  const adultAllowed = useAdultState().allowed;
  const jobs = useExtensionJobs();
  const [updates, setUpdates] = useState<AvailableUpdate[]>([]);
  const [ignored, setIgnored] = useState<Record<string, IgnoredExtensionUpdate>>({});
  const [notices, setNotices] = useState<ExtensionNotice[]>([]);
  const [settings, setSettings] = useState<UpdateSettings | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [addedRepositories, setAddedRepositories] = useState(0);
  /** An action on one row that did not work. */
  const [problem, setProblem] = useState<string | null>(null);

  const readUpdates = useCallback(() => {
    void api
      ?.getCachedExtensionUpdates()
      .then((found) => setUpdates(Array.isArray(found) ? found : []))
      .catch(() => {});
  }, [api]);
  const readIgnored = useCallback(() => {
    void api
      ?.getIgnoredExtensionUpdates?.()
      .then((found) => setIgnored(found ?? {}))
      .catch(() => {});
  }, [api]);
  const readSettings = useCallback(() => {
    void api
      ?.getUpdateSettings()
      .then((found) => setSettings(found ?? null))
      .catch(() => {});
  }, [api]);

  useEffect(() => {
    readUpdates();
    readIgnored();
    readSettings();
  }, [readUpdates, readIgnored, readSettings, adultAllowed]);

  /** What a check found, whoever asked for it: the button, "Update", or the daily one. */
  const takeResult = useCallback((result: { ignoredUpdates?: IgnoredExtensionUpdate[]; notices?: ExtensionNotice[] }) => {
    if (Array.isArray(result.ignoredUpdates)) {
      setIgnored(Object.fromEntries(result.ignoredUpdates.map((item) => [item.internalName, item])));
    }
    setNotices(Array.isArray(result.notices) ? result.notices : []);
    setCheckError(null);
  }, []);

  useEffect(
    () =>
      api?.onExtensionUpdateEvent((event, payload) => {
        switch (event) {
          case 'extension:updateCheckStarted':
            setChecking(true);
            break;
          case 'extension:updateCheckFinished':
            takeResult((payload ?? {}) as Parameters<typeof takeResult>[0]);
            setChecking(false);
            readUpdates();
            readSettings();
            break;
          case 'extension:ignoredUpdatesChanged': {
            const map = payload as Record<string, IgnoredExtensionUpdate>;
            if (map && typeof map === 'object') {
              setIgnored(map);
              setUpdates((current) => current.map((update) => (map[update.internalName] ? update : { ...update, ignored: false })));
            }
            break;
          }
          case 'extension:autoUpdateCompleted':
            readUpdates();
            readIgnored();
            readSettings();
            updated();
            break;
          case 'extension:repositoriesSynced': {
            const { added } = payload as { added?: unknown[] };
            setAddedRepositories(Array.isArray(added) ? added.length : 0);
            updated();
            break;
          }
          default:
            break;
        }
      }),
    [api, updated, takeResult, readUpdates, readIgnored, readSettings]
  );

  // --- the queue -----------------------------------------------------------

  const updateJobs = useMemo(() => jobs.snapshot.jobs.filter((job) => job.kind === 'update'), [jobs.snapshot]);
  /** The newest job of each extension: a Retry replaces the failure it came from. */
  const latest = useMemo(() => new Map(updateJobs.map((job) => [job.target, job])), [updateJobs]);
  const current = [...latest.values()];
  const running = current.filter((job) => job.state === 'running');
  const queued = current.filter((job) => job.state === 'queued');
  const failed = current.filter((job) => job.state === 'failed');
  const completed = current.filter((job) => job.state === 'done').reverse();
  const batch = jobs.snapshot.batches?.updates;

  const seen = useRef(new Set<string>());
  useEffect(() => {
    const settled = updateJobs.filter((job) => (job.state === 'done' || job.state === 'failed') && !seen.current.has(job.id));
    if (settled.length === 0) return;
    for (const job of settled) seen.current.add(job.id);
    if (settled.some((job) => job.state === 'done')) {
      readUpdates();
      updated();
    }
    readIgnored();
  }, [updateJobs, updated, readUpdates, readIgnored]);

  // "Updated 12" is said only for a run that ended while the screen was open.
  const [justUpdated, setJustUpdated] = useState(0);
  const wasRunning = useRef(false);
  const runs = isRunning(batch);
  const done = batch?.done ?? 0;
  useEffect(() => {
    if (wasRunning.current && !runs) setJustUpdated(done);
    wasRunning.current = runs;
  }, [runs, done]);
  useEffect(() => {
    if (justUpdated === 0) return;
    const timer = window.setTimeout(() => setJustUpdated(0), UPDATED_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [justUpdated]);

  // --- what waits ----------------------------------------------------------

  /** Every update that was not skipped, turned off or not. */
  const active = useMemo(() => updates.filter((update) => !update.ignored && !ignored[update.internalName]), [updates, ignored]);
  const waiting = active.filter((update) => {
    const state = latest.get(`ext:${update.internalName}`)?.state;
    return !state || state === 'cancelled' || state === 'done';
  });
  // What is turned off is updated only when the viewer says so, so it is not "ready".
  const waitingOff = waiting.filter((update) => update.turnedOff);
  const ready = settings?.updateTurnedOff ? waiting : waiting.filter((update) => !update.turnedOff);

  // --- actions -------------------------------------------------------------

  const check = useCallback(async (): Promise<AvailableUpdate[] | null> => {
    if (!api) return null;
    setChecking(true);
    setProblem(null);
    try {
      const response = await api.checkExtensionUpdates();
      if (!response.ok || !response.result) throw new Error(response.error || 'The check did not finish.');
      const found = Array.isArray(response.result.updates) ? response.result.updates : [];
      setUpdates(found);
      takeResult(response.result);
      readIgnored();
      readSettings();
      const added = response.result.addedRepositories?.length ?? 0;
      setAddedRepositories(added);
      if (added > 0) updated();
      return found;
    } catch (error) {
      setCheckError(describeError(error));
      return null;
    } finally {
      setChecking(false);
    }
  }, [api, readIgnored, readSettings, takeResult, updated]);

  const enqueue = useCallback(
    (targets: Array<{ internalName: string; name?: string }>, bulk = false) =>
      jobs.enqueue(targets.map(({ internalName, name }) => ({ kind: 'update' as const, internalName, name, bulk }))),
    [jobs]
  );

  /** Looks again first: what was found this morning may have moved on. */
  const updateAll = useCallback(
    async (includeOff: boolean) => {
      const fresh = await check();
      if (!fresh) return;
      const wanted = fresh.filter((update) => !update.ignored && !ignored[update.internalName] && (includeOff || !update.turnedOff));
      if (wanted.length > 0) await enqueue(wanted, !includeOff);
    },
    [check, enqueue, ignored]
  );

  const updateOne = useCallback(
    (internalName: string) => {
      setProblem(null);
      void enqueue([{ internalName, name: updates.find((update) => update.internalName === internalName)?.name }]);
    },
    [enqueue, updates]
  );

  const act = useCallback(
    async (what: string, action: () => Promise<unknown> | undefined) => {
      try {
        await action();
        readIgnored();
      } catch (error) {
        setProblem(`${what}: ${describeError(error)}`);
      }
    },
    [readIgnored]
  );

  return {
    settings,
    checking,
    addedRepositories,
    notices,
    problem,
    /** Turned-off extensions that have an update and are not counted as ready. */
    waitingOff,
    waiting,
    ready,
    active,
    running,
    queued,
    failed,
    completed,
    ignored: Object.values(ignored),
    view: describeUpdateButton({
      checkedAt: settings?.lastCheckedAt ?? 0,
      checking,
      checkError,
      reach: settings?.lastReach,
      ready: ready.length,
      batch,
      failed: failed.length,
      justUpdated,
    }),
    check,
    updateAll,
    updateOne,
    retryFailed: () => void enqueue(failed.map((job) => ({ internalName: job.target.slice('ext:'.length), name: job.label }))),
    stop: () => void jobs.cancelQueued('updates'),
    cancelJob: (id: string) => void jobs.cancel(id),
    retryJob: (id: string) => void jobs.retry(id),
    clearHistory: () => void jobs.clearFinished('updates'),
    isUpdating: (internalName: string) => {
      const state = latest.get(`ext:${internalName}`)?.state;
      return state === 'running' || state === 'queued';
    },
    skip: (internalName: string) => act('Could not skip this version', () => api?.ignoreExtensionUpdate?.(internalName, 'Ignored by user')),
    unskip: (internalName: string) => act('Could not restore the update', () => api?.unignoreExtensionUpdate?.(internalName)),
    changeSettings: (patch: Partial<UpdateSettings>) =>
      act('Could not save the setting', async () => {
        if (!api) return;
        setSettings(await api.saveUpdateSettings(patch));
        if ('syncCommunityDirectory' in patch || 'autoAddRepositories' in patch) updated();
      }),
  };
}
