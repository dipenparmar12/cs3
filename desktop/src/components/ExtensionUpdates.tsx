import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshCw,
  ArrowUpCircle,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Check,
  EyeOff,
  RotateCcw,
  Settings2,
} from 'lucide-react';
import type {
  AvailableUpdate,
  ExtensionNotice,
  IgnoredExtensionUpdate,
  UpdateOutcome,
  UpdateSettings,
} from '../../electron/cs3/extensionUpdater';
import { describeError } from '../utils/errors';
import { useAdultState } from '../utils/useAdultMode';
import { DEFAULT_JOB_CONCURRENCY, clampJobConcurrency, quickConcurrencyChoices } from '../../electron/cs3/extensionJobs';
import { JobRow } from './extensions/JobsTray';
import { useExtensionJobs } from './extensions/useExtensionJobs';
import type { UpdateCounts } from './extensions/updateCounts';
import { ProgressBar } from './extensions/primitives';
import { Button, Checkbox, DataTable, Dialog, DialogActions, Menu, Switch } from './ui';

const DAY_MS = 24 * 60 * 60 * 1000;

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** "Checked today at 10:42", "Checked yesterday at 21:05", "Checked 3 Oct" — a bare time said nothing about the day. */
function describeLastCheck(at: number | undefined, now = Date.now()): string {
  if (!at) return 'Not checked yet';
  const time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay(at, now)) return `Checked today at ${time}`;
  if (sameDay(at, now - DAY_MS)) return `Checked yesterday at ${time}`;
  return `Checked ${new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

/**
 * The three ways updates can run, as one choice. "Auto-update" is the first;
 * the middle one keeps the daily check but asks before installing.
 */
type UpdateMode = 'automatic' | 'notify' | 'manual';

function modeOf(settings: UpdateSettings): UpdateMode {
  if (settings.policy === 'manual') return 'manual';
  return settings.autoInstall ? 'automatic' : 'notify';
}

const MODE_SETTINGS: Record<UpdateMode, Partial<UpdateSettings>> = {
  automatic: { policy: 'daily', autoInstall: true },
  notify: { policy: 'daily', autoInstall: false },
  manual: { policy: 'manual', autoInstall: false },
};

const MODE_LABEL: Record<UpdateMode, string> = {
  automatic: 'Install updates automatically',
  notify: 'Check daily, ask before installing',
  manual: 'Only when I check',
};

/** "1 at a time", "5 at a time": each row of the Update settings menu. */
function atATime(count: number): string {
  return `${count} at a time`;
}

export interface StatusMessage {
  text: string;
  isError?: boolean;
}

export interface ExtensionUpdatesProps {
  onUpdated?: () => void;
  onCountsChange?: (counts: UpdateCounts) => void;
  /** Given, this is the banner above the extension table: one line, gone when nothing waits. */
  onSee?: () => void;
}

export const ExtensionUpdates: React.FC<ExtensionUpdatesProps> = ({ onUpdated, onCountsChange, onSee }) => {
  /*
   * The screen may hand over new callbacks on every render (inline arrows).
   * Effects here call the newest one through a ref and never re-run because
   * its identity changed: a report that re-ran on every render, and set the
   * screen's state, looped until React stopped it (updateCounts.ts).
   */
  const callbacks = useRef({ onUpdated, onCountsChange });
  callbacks.current = { onUpdated, onCountsChange };
  const updated = useCallback(() => callbacks.current.onUpdated?.(), []);
  const [updates, setUpdates] = useState<AvailableUpdate[]>([]);
  const [ignoredUpdates, setIgnoredUpdates] = useState<Record<string, IgnoredExtensionUpdate>>({});
  const [notices, setNotices] = useState<ExtensionNotice[]>([]);
  const [settings, setSettings] = useState<UpdateSettings | null>(null);
  const [checking, setChecking] = useState(false);
  const [showIgnored, setShowIgnored] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const jobs = useExtensionJobs();
  const [message, setMessage] = useState<StatusMessage | null>(null);

  const api = window.cloudstream;

  const fetchIgnored = useCallback(() => {
    if (!api?.getIgnoredExtensionUpdates) return;
    api
      .getIgnoredExtensionUpdates()
      .then((res) => setIgnoredUpdates(res ?? {}))
      .catch(() => {});
  }, [api]);

  /** Re-read after every check: the status line shows when it ran and what it did. */
  const fetchSettings = useCallback(() => {
    api
      ?.getUpdateSettings()
      .then((res) => setSettings(res ?? null))
      .catch(() => {});
  }, [api]);

  const adultAllowed = useAdultState().allowed;

  useEffect(() => {
    if (!api) return;
    api
      .getCachedExtensionUpdates()
      .then((res) => setUpdates(Array.isArray(res) ? res : []))
      .catch(() => setUpdates([]));
    fetchSettings();
    fetchIgnored();
  }, [api, fetchIgnored, fetchSettings, adultAllowed]);

  // Separate active (pending) updates from ignored updates
  const activeUpdates = useMemo(() => {
    const safe = Array.isArray(updates) ? updates : [];
    return safe.filter((u) => !u.ignored && !ignoredUpdates[u.internalName]);
  }, [updates, ignoredUpdates]);

  const ignoredList = useMemo(() => {
    return Object.values(ignoredUpdates);
  }, [ignoredUpdates]);

  useEffect(() => {
    if (!api) return;
    return api.onExtensionUpdateEvent((event, payload) => {
      switch (event) {
        case 'extension:updateCheckStarted':
          setChecking(true);
          break;
        case 'extension:updateCheckFinished': {
          const result = payload as {
            updates?: AvailableUpdate[];
            ignoredUpdates?: IgnoredExtensionUpdate[];
            warnings?: string[];
          };
          void api
            .getCachedExtensionUpdates()
            .then((res) => setUpdates(Array.isArray(res) ? res : []))
            .catch(() => {
              const safeUpdates = Array.isArray(result?.updates) ? result.updates : [];
              setUpdates(safeUpdates);
            });
          if (Array.isArray(result?.ignoredUpdates)) {
            const map: Record<string, IgnoredExtensionUpdate> = {};
            for (const item of result.ignoredUpdates) {
              map[item.internalName] = item;
            }
            setIgnoredUpdates(map);
          }
          setChecking(false);
          fetchSettings();
          break;
        }
        case 'extension:ignoredUpdatesChanged': {
          const map = payload as Record<string, IgnoredExtensionUpdate>;
          if (map && typeof map === 'object') {
            setIgnoredUpdates(map);
            setUpdates(current => current.map(update => map[update.internalName] ? update : { ...update, ignored: false }));
          }
          break;
        }
        case 'extension:updateProgress':
          setProgress(payload as { current: number; total: number });
          break;
        case 'extension:autoUpdateCompleted': {
          setProgress(null);
          const { outcomes } = payload as { outcomes?: UpdateOutcome[] };
          const safeOutcomes = Array.isArray(outcomes) ? outcomes : [];
          const ok = safeOutcomes.filter((o) => o?.ok).length;
          const failed = safeOutcomes.filter((o) => !o?.ok);
          setMessage({
            text:
              failed.length > 0
                ? `Auto-updated ${ok} of ${safeOutcomes.length} extensions (${failed.length} failed and ignored).`
                : `Auto-updated all ${ok} extension(s).`,
            isError: failed.length > 0,
          });
          api
            .getCachedExtensionUpdates()
            .then((res) => setUpdates(Array.isArray(res) ? res : []))
            .catch(() => {});
          fetchIgnored();
          fetchSettings();
          updated();
          break;
        }
        case 'extension:repositoriesSynced': {
          const synced = payload as { added?: Array<{ name: string }> };
          const addedCount = Array.isArray(synced?.added) ? synced.added.length : 0;
          if (addedCount > 0) {
            setMessage({
              text: `Auto-added ${addedCount} new ${addedCount === 1 ? 'repository' : 'repositories'} from the community directory.`,
              isError: false,
            });
          }
          updated();
          break;
        }
        default:
          break;
      }
    });
  }, [api, updated, fetchIgnored, fetchSettings]);

  const check = useCallback(async () => {
    if (!api) return;
    setChecking(true);
    setMessage(null);
    try {
      const response = await api.checkExtensionUpdates();
      setChecking(false);

      if (!response.ok || !response.result) {
        setMessage({ text: `Check failed: ${response.error ?? 'unknown error'}`, isError: true });
        return;
      }
      const safeUpdates = Array.isArray(response.result.updates) ? response.result.updates : [];
      setUpdates(safeUpdates);
      setNotices(Array.isArray(response.result.notices) ? response.result.notices : []);
      fetchIgnored();

      const nonIgnoredCount = safeUpdates.filter((u) => !u.ignored).length;
      const addedRepoCount = response.result.addedRepositories?.length ?? 0;
      const addedSuffix =
        addedRepoCount > 0
          ? ` · ${addedRepoCount} new ${addedRepoCount === 1 ? 'repository' : 'repositories'} added`
          : '';
      if (addedRepoCount > 0) updated();
      setMessage(
        response.result.warnings?.length
          ? { text: `The check was incomplete. ${nonIgnoredCount} updates found${addedSuffix}. Try checking again.`, isError: true }
          : nonIgnoredCount === 0
          ? {
              text: `All active extensions are up to date (${response.result.repositoriesChecked ?? 0} repos checked${addedSuffix}).`,
              isError: false,
            }
          : {
              text: `Found ${nonIgnoredCount} new update(s)${addedSuffix}.`,
              isError: false,
            }
      );
    } catch (err) {
      setChecking(false);
      setMessage({ text: `Check failed: ${describeError(err)}`, isError: true });
    }
  }, [api, fetchIgnored, updated]);

  const updateJobs = useMemo(
    () => jobs.snapshot.jobs.filter((job) => job.kind === 'update'),
    [jobs.snapshot]
  );
  const latestJobs = new Map(updateJobs.map(job => [job.target, job]));
  const currentJobs = [...latestJobs.values()];
  const running = currentJobs.filter(job => job.state === 'running');
  const queued = currentJobs.filter(job => job.state === 'queued');
  const updating = [...running, ...queued];
  const failed = currentJobs.filter(job => job.state === 'failed');
  const completed = currentJobs.filter(job => job.state === 'done').reverse();
  const waiting = activeUpdates.filter(update => {
    const state = latestJobs.get('ext:' + update.internalName)?.state;
    return !state || state === 'cancelled' || state === 'done';
  });
  // What is turned off is updated only when the viewer says so, so it is not "available" here.
  const waitingOff = waiting.filter((update) => update.turnedOff);
  const waitingOn = settings?.updateTurnedOff ? waiting : waiting.filter((update) => !update.turnedOff);
  const [asking, setAsking] = useState<{ includeOff: boolean } | null>(null);
  const seenJobs = useRef(new Set<string>());
  useEffect(() => {
    const settled = updateJobs.filter(job => (job.state === 'done' || job.state === 'failed') && !seenJobs.current.has(job.id));
    if (!settled.length) return;
    for (const job of settled) seenJobs.current.add(job.id);
    if (settled.some(job => job.state === 'done')) {
      void api?.getCachedExtensionUpdates().then(setUpdates).catch(() => {});
      updated();
    }
    fetchIgnored();
  }, [api, updateJobs, updated, fetchIgnored]);

  const isUpdating = (internalName: string) => updating.some(job => job.target === 'ext:' + internalName);
  // Reported when a number changes; never because the screen's callback is a new function.
  const pendingCount = waitingOn.length + updating.length;
  useEffect(() => {
    callbacks.current.onCountsChange?.({ pending: pendingCount, ignored: ignoredList.length, failed: failed.length });
  }, [pendingCount, ignoredList.length, failed.length]);
  const enqueueUpdates = useCallback(
    (targets: Array<{ internalName: string; name?: string }>, bulk = false) =>
      jobs.enqueue(
        targets.map((target) => ({
          bulk,
          kind: 'update' as const,
          internalName: target.internalName,
          name: target.name,
        }))
      ),
    [jobs]
  );

  const updateOne = useCallback(
    (internalName: string) => {
      setMessage(null);
      const name = updates.find((u) => u.internalName === internalName)?.name;
      void enqueueUpdates([{ internalName, name }]);
    },
    [enqueueUpdates, updates]
  );

  const updateEverything = useCallback(async (includeOff: boolean) => {
    if (!api) return;
    setMessage(null);
    setChecking(true);
    try {
      const response = await api.checkExtensionUpdates();
      if (!response.ok || !response.result) throw new Error(response.error || 'Could not check for updates. Try again.');
      const fresh = response.result.updates ?? [];
      setUpdates(fresh);
      fetchIgnored();

      const actionable = fresh.filter(
        (u) => !u.ignored && !ignoredUpdates[u.internalName] && (includeOff || !u.turnedOff)
      );
      if (actionable.length === 0) {
        setMessage(response.result.warnings?.length
          ? { text: 'The update check was incomplete. Try checking again.', isError: true }
          : { text: 'No updates available for active extensions.', isError: false });
        return;
      }
      void enqueueUpdates(actionable, !includeOff);
    } catch (err) {
      setMessage({ text: `Update all failed: ${describeError(err)}`, isError: true });
    } finally {
      setChecking(false);
    }
  }, [api, updates, ignoredUpdates, enqueueUpdates, fetchIgnored]);

  const retryFailed = () => { void enqueueUpdates(failed.map(job => ({ internalName: job.target.slice('ext:'.length), name: job.label }))); };

  const ignoreUpdate = useCallback(
    async (internalName: string, reason = 'Ignored by user') => {
      if (!api?.ignoreExtensionUpdate) return;
      try {
        await api.ignoreExtensionUpdate(internalName, reason);
        fetchIgnored();
      } catch (err) {
        setMessage({ text: `Could not ignore update: ${describeError(err)}`, isError: true });
      }
    },
    [api, fetchIgnored]
  );

  const unignoreUpdate = useCallback(
    async (internalName: string) => {
      if (!api?.unignoreExtensionUpdate) return;
      try {
        await api.unignoreExtensionUpdate(internalName);
        fetchIgnored();
      } catch (err) {
        setMessage({ text: `Could not restore update: ${describeError(err)}`, isError: true });
      }
    },
    [api, fetchIgnored]
  );

  const changeSettings = useCallback(
    async (patch: Partial<UpdateSettings>) => {
      if (!api) return;
      try {
        setSettings(await api.saveUpdateSettings(patch));
        if ('syncCommunityDirectory' in patch || 'autoAddRepositories' in patch) {
          updated();
        }
      } catch (err) {
        setMessage({ text: `Could not save settings: ${describeError(err)}`, isError: true });
      }
    },
    [api, updated]
  );

  /*
   * An updater, not a dashboard: one line says whether anything is waiting and
   * offers the one action that matters. Checking and the schedule are quiet
   * controls beside it; a failure or an ignored update is a short group below,
   * and an extension's description lives in its tooltip rather than its row.
   */
  const mode = settings ? modeOf(settings) : null;
  const busyUpdating = progress !== null || updating.length > 0;
  const lastResult = settings?.lastResult;
  const concurrency = clampJobConcurrency(settings?.concurrency);

  if (onSee && waiting.length === 0 && !busyUpdating && failed.length === 0) return null;

  return (
    <div className="ext-updates">
      <div className="ext-updates__summary">
        {(waiting.length > 0 || busyUpdating) ? (
          <ArrowUpCircle size={18} className="ext-updates__icon ext-updates__icon--pending" aria-hidden />
        ) : (
          <CheckCircle2 size={18} className="ext-updates__icon ext-updates__icon--ok" aria-hidden />
        )}
        <div className="ext-updates__status">
          <strong>
            {updating.length > 0
              ? [running.length && 'Updating ' + running.length, queued.length && queued.length + ' waiting'].filter(Boolean).join(' · ')
              : progress ? 'Updating ' + progress.current + ' of ' + progress.total + '…'
              : waitingOn.length > 0 ? waitingOn.length + (waitingOn.length === 1 ? ' update available' : ' updates available')
              : 'No pending updates'}
          </strong>
          <span className="ext-updates__meta" hidden={onSee !== undefined}>
            {[
              settings ? describeLastCheck(settings.lastCheckedAt) : null,
              busyUpdating
                ? null
                : lastResult && lastResult.updateCount > 0
                  ? `last run: ${lastResult.installed} updated${lastResult.failed > 0 ? `, ${lastResult.failed} failed` : ''}`
                  : null,
              waitingOff.length > 0 && !settings?.updateTurnedOff ? `${waitingOff.length} more for what is turned off` : null,
              mode === 'notify' ? 'asks before installing' : mode === 'manual' ? 'checks only when you ask' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>

        <div className="ext-updates__actions">
          {onSee ? (
            <Button size="compact" variant="ambient" onClick={onSee}>See</Button>
          ) : (
            <Button
              size="compact"
              variant="ambient"
              icon={RefreshCw}
              loading={checking}
              disabled={busyUpdating}
              onClick={check}
            >
              {checking ? 'Checking…' : 'Check now'}
            </Button>
          )}
          {!onSee && settings && mode && (
            <>
              <span className="ext-updates__auto" title="Checks once a day and installs updates in the background">
                <Switch
                  checked={mode === 'automatic'}
                  onChange={(on) => void changeSettings(MODE_SETTINGS[on ? 'automatic' : 'manual'])}
                  label="Automatic updates"
                  stateLabel="Auto-update"
                />
              </span>
              <Menu
                label="Update settings"
                trigger={(props) => (
                  <Button {...props} size="compact" variant="ambient" iconOnly icon={Settings2} aria-label="Update settings" title="Update mode, how many at once, and automation" />
                )}
                items={[
                  ...(['automatic', 'notify', 'manual'] as const).map((choice) => ({
                    label: MODE_LABEL[choice],
                    icon: mode === choice ? Check : undefined,
                    onSelect: () => void changeSettings(MODE_SETTINGS[choice]),
                  })),
                  {
                    label: 'Auto-install new extensions',
                    icon: settings.autoInstallNewExtensions !== false ? Check : undefined,
                    disabled: mode !== 'automatic',
                    separatorBefore: true,
                    onSelect: () =>
                      void changeSettings({
                        autoInstallNewExtensions: settings.autoInstallNewExtensions === false,
                      }),
                  },
                  {
                    label: 'Update turned-off extensions too',
                    icon: settings.updateTurnedOff ? Check : undefined,
                    onSelect: () => void changeSettings({ updateTurnedOff: !settings.updateTurnedOff }),
                  },
                  {
                    label: 'Sync community directory',
                    icon: settings.syncCommunityDirectory !== false ? Check : undefined,
                    onSelect: () =>
                      void changeSettings({
                        syncCommunityDirectory: settings.syncCommunityDirectory === false,
                      }),
                  },
                  {
                    label: 'Auto-add new repositories',
                    icon: settings.autoAddRepositories !== false ? Check : undefined,
                    disabled: settings.syncCommunityDirectory === false,
                    onSelect: () =>
                      void changeSettings({
                        autoAddRepositories: settings.autoAddRepositories === false,
                      }),
                  },
                  /*
                   * How many update side by side. Most people never change it,
                   * so it waits in this menu rather than on the bar; one stored
                   * value with Settings → Sources → Extensions, and the queue
                   * takes a change at once, mid-run too.
                   */
                  ...quickConcurrencyChoices(concurrency).map((count, index) => ({
                    heading: index === 0 ? 'Updates at the same time' : undefined,
                    separatorBefore: index === 0,
                    label: atATime(count),
                    description:
                      count === 1 ? 'One by one' : count === DEFAULT_JOB_CONCURRENCY ? 'Default' : undefined,
                    icon: count === concurrency ? Check : undefined,
                    onSelect: () => void changeSettings({ concurrency: count }),
                  })),
                ]}
              />
            </>
          )}
          {queued.length > 0 && (
            <Button size="compact" variant="ambient" onClick={() => void jobs.cancelQueued('updates')}>
              Cancel waiting
            </Button>
          )}
          {waiting.length > 0 && !busyUpdating && (
            <Button
              size="compact"
              variant="prominent"
              icon={ArrowUpCircle}
              loading={busyUpdating}
              disabled={checking}
              onClick={() =>
                waitingOff.length > 0
                  ? // Nothing else waiting: pressing it can only mean these.
                    setAsking({ includeOff: settings?.updateTurnedOff === true || waitingOff.length === waiting.length })
                  : void updateEverything(false)
              }
            >
              {waitingOn.length > 0 ? `Update all (${waitingOn.length})` : 'Update…'}
            </Button>
          )}
        </div>
      </div>

      {asking && (
        <Dialog
          title="Update all extensions?"
          size="sm"
          onClose={() => setAsking(null)}
          footer={
            <DialogActions>
              <Button onClick={() => setAsking(null)}>Cancel</Button>
              <Button
                variant="prominent"
                disabled={!asking.includeOff && waitingOff.length === waiting.length}
                onClick={() => {
                  setAsking(null);
                  void updateEverything(asking.includeOff);
                }}
              >
                Update {asking.includeOff ? waiting.length : waiting.length - waitingOff.length}
              </Button>
            </DialogActions>
          }
        >
          <Checkbox
            checked={asking.includeOff}
            onChange={(includeOff) => setAsking({ includeOff })}
            label={`Also update ${waitingOff.length} that ${waitingOff.length === 1 ? 'is' : 'are'} turned off`}
            description="They stay off."
          />
        </Dialog>
      )}

      {progress && progress.total > 0 && (
        <ProgressBar
          step={`Updating ${progress.current} of ${progress.total}`}
          percent={Math.round((progress.current / progress.total) * 100)}
        />
      )}

      {message && (
        <p className={`ext-updates__message${message.isError ? ' ext-updates__message--error' : ''}`} role="status">
          {message.isError ? <AlertCircle size={13} aria-hidden /> : <CheckCircle2 size={13} aria-hidden />}
          {message.text}
        </p>
      )}

      {notices.map((notice) => (
        <p key={`notice-${notice.internalName}`} className="ext-updates__notice" role="status">
          <AlertCircle size={13} aria-hidden />
          {notice.message}
        </p>
      ))}

      {onSee ? null : <>
      {updating.length > 0 && (
        <ul className="ext-updates__list ext-updates__work" aria-label="Updates in progress">
          {updating.map(job => <JobRow key={job.id} job={job} showKind={false} onCancel={id => void jobs.cancel(id)} onRetry={id => void jobs.retry(id)} />)}
        </ul>
      )}

      {waiting.length > 0 && (
        <div className="ext-updates__table">
          <DataTable
            name="extension-updates"
            noun="updates"
            rows={waiting}
            rowKey={(u) => u.internalName}
            selectable
            rowDisabled={(u) => isUpdating(u.internalName)}
            defaultSort={{ by: 'name', order: 'asc' }}
            columns={[
              { id: 'name', label: 'Extension', locked: true, value: (u) => u.name },
              ...(waitingOff.length > 0
                ? [{ id: 'state', label: 'State', filter: 'select' as const, value: (u: AvailableUpdate) => (u.turnedOff ? 'Off' : 'On') }]
                : []),
              { id: 'installed', label: 'Installed', value: (u) => `v${u.installedVersion}` },
              { id: 'available', label: 'Available', value: (u) => `v${u.availableVersion}` },
              {
                id: 'change',
                label: 'Change',
                filter: 'select',
                value: (u) => (u.reason === 'republished' ? 'Rebuilt' : 'New version'),
              },
              {
                id: 'size',
                label: 'Size',
                align: 'right',
                // In KB, as shown, so a filter like ">500" means what it reads.
                value: (u) => (u.fileSize ? Math.round(u.fileSize / 1024) : null),
                render: (u) => (u.fileSize ? `${(u.fileSize / 1024).toFixed(0)} KB` : '—'),
              },
              {
                id: 'act',
                label: '',
                sortable: false,
                filter: false,
                align: 'right',
                value: () => '',
                render: (u) => (
                  <span className="ext-updates__row-actions">
                    <Button
                      size="compact"
                      variant="ambient"
                      iconOnly
                      icon={EyeOff}
                      aria-label={`Skip this version of ${u.name}`}
                      title="Skip this version"
                      onClick={() => ignoreUpdate(u.internalName, 'Ignored by user')}
                    />
                    <Button
                      size="compact"
                      loading={isUpdating(u.internalName)}
                      disabled={progress !== null}
                      onClick={() => updateOne(u.internalName)}
                    >
                      Update
                    </Button>
                  </span>
                ),
              },
            ]}
            bulkActions={(picked, clear) => (
              <>
                <Button
                  size="compact"
                  variant="prominent"
                  icon={ArrowUpCircle}
                  disabled={progress !== null}
                  onClick={() => {
                    picked.forEach((u) => updateOne(u.internalName));
                    clear();
                  }}
                >
                  Update {picked.length}
                </Button>
                <Button
                  size="compact"
                  icon={EyeOff}
                  onClick={() => {
                    picked.forEach((u) => ignoreUpdate(u.internalName, 'Ignored by user'));
                    clear();
                  }}
                >
                  Skip {picked.length}
                </Button>
              </>
            )}
          />
        </div>
      )}

      {failed.length > 0 && (
        <section className="ext-updates__group" aria-label="Updates that failed">
          <div className="ext-updates__group-head">
            <span className="ext-updates__group-title ext-updates__group-title--error">Couldn’t update ({failed.length})</span>
            <Button size="compact" variant="ambient" icon={RotateCcw} disabled={busyUpdating} onClick={retryFailed}>Retry all</Button>
          </div>
          <ul className="ext-updates__list ext-updates__work">
            {failed.map(job => <JobRow key={job.id} job={job} showKind={false} onCancel={id => void jobs.cancel(id)} onRetry={id => void jobs.retry(id)} />)}
          </ul>
        </section>
      )}
      {ignoredList.length > 0 && (
        <section className="ext-updates__group" aria-label="Skipped versions">
          <button
            type="button"
            className="ext-updates__disclosure"
            aria-expanded={showIgnored}
            onClick={() => setShowIgnored(!showIgnored)}
          >
            {showIgnored ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            Skipped versions ({ignoredList.length})
          </button>
          {showIgnored && ignoredList.length > 1 && (
            <Button size="compact" variant="ambient" disabled={busyUpdating || checking} onClick={() => void enqueueUpdates(ignoredList)}>
              Update all skipped
            </Button>
          )}
          {showIgnored && (
            <ul className="ext-updates__list">
              {ignoredList.map((item) => (
                <li key={item.internalName} className="ext-updates__row">
                  <span className="ext-updates__name">{item.name ?? item.internalName}</span>
                  <span className="ext-updates__reason" title={item.reason}>
                    {item.isAutoIgnored
                      ? `Kept failing${item.failureCount > 0 ? ` (${item.failureCount}×)` : ''}: ${item.reason}`
                      : item.reason}
                  </span>
                  <span className="ext-updates__row-actions">
                    <Button size="compact" variant="ambient" onClick={() => unignoreUpdate(item.internalName)}>
                      Restore update
                    </Button>
                    <Button
                      size="compact"
                      variant="ambient"
                      loading={isUpdating(item.internalName)}
                      disabled={progress !== null}
                      onClick={() => updateOne(item.internalName)}
                    >
                      Retry
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {completed.length > 0 && (
        <details className="ext-updates__group">
          <summary className="ext-updates__disclosure">Updated ({completed.length})</summary>
          <ul className="ext-updates__list ext-updates__work">
            {completed.map(job => <JobRow key={job.id} job={job} showKind={false} onCancel={id => void jobs.cancel(id)} onRetry={id => void jobs.retry(id)} />)}
          </ul>
          <Button size="compact" variant="ambient" onClick={() => void jobs.clearFinished('updates')}>Clear update history</Button>
        </details>
      )}
      </>}
    </div>
  );
};
