/**
 * Updating extensions, on one button in the screen's header.
 *
 * The main part does the obvious thing for what it says (`updateButtonModel.ts`);
 * the arrow opens the rest: when updates were last looked for, what failed, and
 * how updating should work. It keeps its place while a run goes on, and the run
 * draws a line along its foot, so finding or running updates never moves the
 * table below.
 */
import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  List,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { UpdateSettings } from '../../../electron/cs3/extensionUpdater';
import { DEFAULT_JOB_CONCURRENCY, clampJobConcurrency, quickConcurrencyChoices } from '../../../electron/cs3/extensionJobs';
import { Button, Checkbox, Dialog, DialogActions, Menu, type MenuItem } from '../ui';
import { describeLastCheck, type UpdateButtonState } from './updateButtonModel';
import type { ExtensionUpdatesState } from './useExtensionUpdates';

/** The three ways updates can run, as one choice. */
type UpdateMode = 'automatic' | 'notify' | 'manual';

const modeOf = (settings: UpdateSettings): UpdateMode =>
  settings.policy === 'manual' ? 'manual' : settings.autoInstall ? 'automatic' : 'notify';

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

const ICON: Record<Exclude<UpdateButtonState, 'updating' | 'checking'>, LucideIcon> = {
  ready: ArrowUpCircle,
  failed: AlertCircle,
  'check-failed': AlertCircle,
  updated: CheckCircle2,
  unchecked: RefreshCw,
  current: Check,
};

const extensions = (count: number) => `${count} extension${count === 1 ? '' : 's'}`;

function settingsItems(settings: UpdateSettings, change: (patch: Partial<UpdateSettings>) => void): MenuItem[] {
  const mode = modeOf(settings);
  const concurrency = clampJobConcurrency(settings.concurrency);
  return [
    ...(['automatic', 'notify', 'manual'] as const).map((choice, index) => ({
      heading: index === 0 ? 'When there are updates' : undefined,
      separatorBefore: index === 0,
      label: MODE_LABEL[choice],
      icon: mode === choice ? Check : undefined,
      onSelect: () => change(MODE_SETTINGS[choice]),
    })),
    {
      label: 'Auto-install new extensions',
      checked: settings.autoInstallNewExtensions !== false,
      disabled: mode !== 'automatic',
      separatorBefore: true,
      onSelect: () => change({ autoInstallNewExtensions: settings.autoInstallNewExtensions === false }),
    },
    {
      label: 'Update turned-off extensions too',
      checked: settings.updateTurnedOff,
      onSelect: () => change({ updateTurnedOff: !settings.updateTurnedOff }),
    },
    {
      label: 'Sync community directory',
      checked: settings.syncCommunityDirectory !== false,
      onSelect: () => change({ syncCommunityDirectory: settings.syncCommunityDirectory === false }),
    },
    {
      label: 'Auto-add new repositories',
      checked: settings.autoAddRepositories !== false,
      disabled: settings.syncCommunityDirectory === false,
      onSelect: () => change({ autoAddRepositories: settings.autoAddRepositories === false }),
    },
    // One stored value with Settings → Sources; the queue takes a change at once, mid-run too.
    ...quickConcurrencyChoices(concurrency).map((count, index) => ({
      heading: index === 0 ? 'Updates at the same time' : undefined,
      separatorBefore: index === 0,
      label: `${count} at a time`,
      description: count === 1 ? 'One by one' : count === DEFAULT_JOB_CONCURRENCY ? 'Default' : undefined,
      icon: count === concurrency ? Check : undefined,
      onSelect: () => change({ concurrency: count }),
    })),
  ];
}

export const UpdateButton: React.FC<{
  updates: ExtensionUpdatesState;
  /** Shows the Updates filter, where each update, failure and skipped version is. */
  onOpen: () => void;
}> = ({ updates, onOpen }) => {
  const { view, settings, waiting, waitingOff, ready, failed, queued } = updates;
  const [asking, setAsking] = useState<{ includeOff: boolean } | null>(null);
  const busy = view.state === 'updating' || view.state === 'checking';
  const attention = view.state === 'failed' || view.state === 'check-failed' || view.incomplete === true;
  const Icon = view.state === 'updating' || view.state === 'checking' ? null : view.incomplete ? AlertCircle : ICON[view.state];

  const update = () => {
    // Something turned off is waiting too, so ask; the tick starts from the setting.
    if (waitingOff.length > 0) setAsking({ includeOff: settings?.updateTurnedOff === true || ready.length === 0 });
    else void updates.updateAll(false);
  };
  const press = () => {
    if (view.press === 'check') void updates.check();
    else if (view.press === 'update') update();
    else if (view.press === 'open') onOpen();
  };

  // Turned-off extensions that wait are said here, and never as "Update 12": they stay as they are until asked for.
  const offWaiting = waitingOff.length > 0 && !settings?.updateTurnedOff;
  const unread = settings?.lastReach?.unread ?? 0;
  const items: MenuItem[] = [
    { label: 'Check now', icon: RefreshCw, disabled: busy, onSelect: () => void updates.check() },
    ...(queued.length > 0
      ? [{ label: `Stop ${queued.length} still waiting`, icon: X, description: 'Those already started finish', onSelect: updates.stop }]
      : []),
    ...(failed.length > 0
      ? [
          { label: `See ${failed.length} that failed`, icon: AlertCircle, onSelect: onOpen },
          { label: 'Try those again', icon: RotateCcw, disabled: busy, onSelect: updates.retryFailed },
        ]
      : [{ label: 'See the updates', icon: List, onSelect: onOpen }]),
    ...(offWaiting
      ? [{
          label: `Update ${waitingOff.length} turned off…`,
          icon: ArrowUpCircle,
          description: 'They stay off',
          disabled: busy,
          onSelect: () => setAsking({ includeOff: true }),
        }]
      : []),
    ...(settings ? settingsItems(settings, (patch) => void updates.changeSettings(patch)) : []),
  ];

  return (
    <div className="ext-update" role="group" aria-label="Extension updates">
      <Button
        size="compact"
        variant={view.state === 'ready' ? 'prominent' : 'default'}
        className={`ext-progress-button ext-update__main${attention ? ' ext-progress-button--attention' : ''}${view.state === 'updated' ? ' ext-progress-button--done' : ''}`}
        style={view.percent === undefined ? undefined : ({ '--progress': `${view.percent}%` } as React.CSSProperties)}
        // Not `disabled` while it checks: a disabled button drops the keyboard's place.
        aria-disabled={view.press === 'nothing' || undefined}
        aria-busy={busy || undefined}
        title={view.title}
        onClick={press}
      >
        {Icon ? <Icon size={13} aria-hidden /> : <Loader2 size={13} className="spin" aria-hidden />}
        <span>{view.label}</span>
      </Button>
      <Menu
        label="Extension updates"
        header={
          <div className="ext-update__about">
            <strong>
              {ready.length > 0
                ? `${extensions(ready.length)} to update`
                : view.state === 'check-failed'
                  ? 'The last check did not work'
                  : busy ? view.label : 'Nothing to update'}
            </strong>
            <span>{describeLastCheck(settings?.lastCheckedAt)}</span>
            {unread > 0 ? <span>{unread === 1 ? 'One repository' : `${unread} repositories`} did not answer</span> : null}
            {updates.addedRepositories > 0 ? (
              <span>{updates.addedRepositories} new {updates.addedRepositories === 1 ? 'repository' : 'repositories'} added</span>
            ) : null}
          </div>
        }
        trigger={(props) => (
          <Button
            {...props}
            size="compact"
            variant={view.state === 'ready' ? 'prominent' : 'default'}
            iconOnly
            icon={ChevronDown}
            className="ext-update__more"
            aria-label="More about updates"
            title="When it last checked, what failed, and how updating works"
          />
        )}
        items={items}
      />
      {/* Each change of state once, never every count. */}
      <span className="sr-only" role="status">{view.state === 'updating' ? 'Updating extensions' : view.label}</span>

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
                  void updates.updateAll(asking.includeOff);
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
    </div>
  );
};
