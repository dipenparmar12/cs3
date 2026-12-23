import React, { useState } from 'react';
import { AlertCircle, ArrowUpCircle, ChevronDown, ChevronUp, EyeOff, RotateCcw } from 'lucide-react';
import type { AvailableUpdate } from '../../electron/cs3/extensionUpdater';
import { JobRow } from './extensions/JobsTray';
import { describeLastCheck } from './extensions/updateButtonModel';
import type { ExtensionUpdatesState } from './extensions/useExtensionUpdates';
import type { ExtensionJob } from './extensions/useExtensionJobs';
import { Button, DataTable } from './ui';

/**
 * The Updates filter: what is being updated, what failed and why, what waits,
 * and the versions that were skipped. Checking, updating everything and the
 * settings are on the button in the header (`extensions/UpdateButton.tsx`), so
 * this holds rows of extensions and no controls of its own above them.
 */
export const ExtensionUpdates: React.FC<{ updates: ExtensionUpdatesState }> = ({ updates }) => {
  const { waiting, waitingOff, running, queued, failed, completed, ignored, notices, problem } = updates;
  const [showIgnored, setShowIgnored] = useState(false);
  const working = [...running, ...queued];
  const busy = working.length > 0;

  const jobRows = (jobs: ExtensionJob[], label?: string) => (
    <ul className="ext-updates__list ext-updates__work" aria-label={label}>
      {jobs.map((job) => (
        <JobRow key={job.id} job={job} showKind={false} onCancel={updates.cancelJob} onRetry={updates.retryJob} />
      ))}
    </ul>
  );

  return (
    <div className="ext-updates">
      {problem && (
        <p className="ext-updates__message ext-updates__message--error" role="status">
          <AlertCircle size={13} aria-hidden />
          {problem}
        </p>
      )}

      {busy && jobRows(working, 'Updates in progress')}

      {/* Above what waits: a failure is the one thing here that needs a decision. */}
      {failed.length > 0 && (
        <section className="ext-updates__group" aria-label="Updates that failed">
          <div className="ext-updates__group-head">
            <span className="ext-updates__group-title ext-updates__group-title--error">Couldn’t update ({failed.length})</span>
            <span className="ext-updates__row-actions">
              <Button size="compact" variant="ambient" disabled={busy} title="Leave these as they are" onClick={updates.clearHistory}>
                Dismiss
              </Button>
              <Button size="compact" variant="ambient" icon={RotateCcw} disabled={busy} onClick={updates.retryFailed}>
                Retry all
              </Button>
            </span>
          </div>
          {jobRows(failed)}
        </section>
      )}

      {!busy && failed.length === 0 && waiting.length === 0 && (
        <p className="ext-empty">Every extension is up to date. {describeLastCheck(updates.settings?.lastCheckedAt)}.</p>
      )}

      {waiting.length > 0 && (
        <div className="ext-updates__table">
          <DataTable
            name="extension-updates"
            noun="updates"
            rows={waiting}
            rowKey={(u) => u.internalName}
            selectable
            rowDisabled={(u) => updates.isUpdating(u.internalName)}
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
                      onClick={() => updates.skip(u.internalName)}
                    />
                    <Button
                      size="compact"
                      loading={updates.isUpdating(u.internalName)}
                      onClick={() => updates.updateOne(u.internalName)}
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
                  onClick={() => {
                    picked.forEach((u) => updates.updateOne(u.internalName));
                    clear();
                  }}
                >
                  Update {picked.length}
                </Button>
                <Button
                  size="compact"
                  icon={EyeOff}
                  onClick={() => {
                    picked.forEach((u) => updates.skip(u.internalName));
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

      {ignored.length > 0 && (
        <section className="ext-updates__group" aria-label="Skipped versions">
          <button
            type="button"
            className="ext-updates__disclosure"
            aria-expanded={showIgnored}
            onClick={() => setShowIgnored(!showIgnored)}
          >
            {showIgnored ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            Skipped versions ({ignored.length})
          </button>
          {showIgnored && ignored.length > 1 && (
            <Button size="compact" variant="ambient" disabled={busy || updates.checking} onClick={() => ignored.forEach((item) => updates.updateOne(item.internalName))}>
              Update all skipped
            </Button>
          )}
          {showIgnored && (
            <ul className="ext-updates__list">
              {ignored.map((item) => (
                <li key={item.internalName} className="ext-updates__row">
                  <span className="ext-updates__name">{item.name ?? item.internalName}</span>
                  <span className="ext-updates__reason" title={item.reason}>
                    {item.isAutoIgnored
                      ? `Kept failing${item.failureCount > 0 ? ` (${item.failureCount}×)` : ''}: ${item.reason}`
                      : item.reason}
                  </span>
                  <span className="ext-updates__row-actions">
                    <Button size="compact" variant="ambient" onClick={() => void updates.unskip(item.internalName)}>
                      Restore update
                    </Button>
                    <Button
                      size="compact"
                      variant="ambient"
                      loading={updates.isUpdating(item.internalName)}
                      onClick={() => updates.updateOne(item.internalName)}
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

      {notices.length > 0 && (
        <details className="ext-updates__group">
          <summary className="ext-updates__disclosure">Marked as not working by their makers ({notices.length})</summary>
          {notices.map((notice) => (
            <p key={notice.internalName} className="ext-updates__notice">
              <AlertCircle size={13} aria-hidden />
              {notice.message}
            </p>
          ))}
        </details>
      )}

      {completed.length > 0 && (
        <details className="ext-updates__group">
          <summary className="ext-updates__disclosure">Updated ({completed.length})</summary>
          {jobRows(completed)}
          <Button size="compact" variant="ambient" onClick={updates.clearHistory}>Clear update history</Button>
        </details>
      )}
    </div>
  );
};
