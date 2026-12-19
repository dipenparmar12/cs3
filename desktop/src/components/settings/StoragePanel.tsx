/**
 * Where CS3 keeps things, how much each cache holds, and the safe way to empty one.
 *
 * Every number comes from `storage:getReport`; every Clear goes through the
 * cache's owning service (`storage:clearArea`), so nothing persistent — the
 * library, history, settings, downloads — can be reached from here.
 *
 * One question first: how much space, and can I have it back. "Free up space"
 * clears every cache the app owns (`managed`) plus folders earlier versions
 * left behind, after an inline confirmation naming the amount. Each cache and
 * each folder is still there, one by one, under More options; paths are shown
 * with technical details on.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { FolderOpen, HardDrive, Trash2 } from 'lucide-react';
import type { StorageReport } from '../../../electron/storage/appStorage';
import { formatBytes } from '../../utils/format';
import { useIsDeveloper } from '../../utils/ExperienceModeContext';
import { SettingRow } from './SettingRow';
import { ConfirmButton } from './ConfirmButton';
import { Button } from '../ui';

const LOCATIONS: Array<{
  id: keyof StorageReport['locations'];
  label: string;
  description: string;
  hint: string;
}> = [
  { id: 'cache', label: 'Cache folder', description: 'Copies that can be fetched again. Tidied automatically.', hint: 'Anything here is fetched again when needed.' },
  { id: 'temp', label: 'Temporary files', description: 'Working files, removed when the app closes.', hint: 'Leftovers from a crash are removed on the next launch.' },
  { id: 'data', label: 'App data', description: 'Your library, history, profiles, settings and extensions.', hint: 'Clearing the cache never touches it.' },
  { id: 'logs', label: 'Logs', description: 'A record of each launch, for reporting problems.', hint: 'One file per launch.' },
];

type Area = StorageReport['areas'][number];

/** What "Free up space" empties: the app's own caches, never a folder the viewer chose. */
function freeable(report: StorageReport): { areas: Area[]; bytes: number } {
  const areas = report.areas.filter((area) => area.clearable && area.managed && area.bytes > 0);
  const legacy = report.legacy.reduce((sum, entry) => sum + entry.bytes, 0);
  return { areas, bytes: areas.reduce((sum, area) => sum + area.bytes, 0) + legacy };
}

export const StoragePanel: React.FC = () => {
  const developer = useIsDeveloper();
  const [report, setReport] = useState<StorageReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const answer = await window.cloudstream?.getStorageReport?.();
    if (answer?.ok && answer.locations) setReport(answer as StorageReport);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (id: string, action: () => Promise<{ ok: boolean; error?: string } | undefined>, done: string) => {
    setBusy(id);
    setMessage(null);
    try {
      const result = await action();
      setMessage(result?.ok ? done : (result?.error ?? 'That did not work.'));
    } finally {
      setBusy(null);
      void load();
    }
  };

  if (!report) {
    return (
      <SettingRow label="Space used" description="Measuring how much space the app uses…">
        {null}
      </SettingRow>
    );
  }

  const cacheTotal = report.areas.reduce((sum, area) => sum + area.bytes, 0);
  const legacyTotal = report.legacy.reduce((sum, entry) => sum + entry.bytes, 0);
  const free = freeable(report);

  const freeUpSpace = async () => {
    setBusy('all');
    setMessage(null);
    const failures: string[] = [];
    try {
      for (const area of free.areas) {
        const result = await window.cloudstream?.clearStorageArea(area.id);
        if (!result?.ok) failures.push(area.label);
      }
      if (report.legacy.length > 0) {
        const result = await window.cloudstream?.removeLegacyTemp();
        if (!result?.ok) failures.push('Left over from an earlier version');
      }
      setMessage(
        failures.length === 0
          ? `Freed ${formatBytes(free.bytes)}.`
          : `Some of it could not be cleared (${failures.join(', ')}). Close anything that is playing and try again.`
      );
    } finally {
      setBusy(null);
      void load();
    }
  };

  return (
    <>
      <SettingRow
        label="Space used"
        description="Copies the app can fetch again. Your library, downloads and settings are not touched."
        note={
          free.bytes > 0
            ? `${formatBytes(free.bytes)} can be freed · Cache ${formatBytes(cacheTotal, 'empty')} · Temporary files ${formatBytes(report.tempBytes, 'none')}`
            : `Nothing to clear right now · Cache ${formatBytes(cacheTotal, 'empty')} · Temporary files ${formatBytes(report.tempBytes, 'none')}`
        }
        keywords="storage disk space free up clear cache gb"
      >
        <ConfirmButton
          icon={Trash2}
          disabled={busy !== null || free.bytes === 0}
          question={`Clear ${formatBytes(free.bytes)} of cached copies?`}
          confirmLabel="Free up space"
          onConfirm={freeUpSpace}
        >
          Free up space…
        </ConfirmButton>
      </SettingRow>

      <SettingRow
        label="Downloads folder"
        description="Films and episodes you downloaded. Never cleaned automatically."
        note={developer ? <code className="storage-path">{report.locations.downloads}</code> : undefined}
        keywords="downloads folder location open"
      >
        <Button
          size="compact"
          variant="ambient"
          icon={FolderOpen}
          title={report.locations.downloads}
          onClick={() => void window.cloudstream?.openStorageLocation?.('downloads')}
        >
          Open
        </Button>
      </SettingRow>

      {LOCATIONS.map(({ id, label, description, hint }) => (
        <SettingRow
          key={id}
          label={label}
          level="advanced"
          description={description}
          hint={hint}
          note={
            developer ? (
              <code className="storage-path">{report.locations[id]}</code>
            ) : id === 'cache' ? (
              formatBytes(cacheTotal, 'Empty')
            ) : id === 'temp' ? (
              formatBytes(report.tempBytes, 'Empty')
            ) : undefined
          }
          keywords="storage disk space folder location path open"
        >
          <Button
            size="compact"
            variant="ambient"
            icon={FolderOpen}
            title={report.locations[id]}
            onClick={() => void window.cloudstream?.openStorageLocation?.(id)}
          >
            Open
          </Button>
        </SettingRow>
      ))}

      {report.areas.map((area) => (
        <SettingRow
          key={area.id}
          label={area.label}
          level="advanced"
          keywords="cache clear storage disk space"
          note={
            <>
              {formatBytes(area.bytes, 'Empty')}
              {area.maxAgeDays ? ` · kept ${area.maxAgeDays} days` : ''}
              {area.maxBytes ? ` · up to ${formatBytes(area.maxBytes)}` : ''}
              {!area.managed ? ' · your folder, not cleaned automatically' : ''}
              {developer ? <code className="storage-path">{area.path}</code> : null}
            </>
          }
        >
          {area.clearable ? (
            <Button
              size="compact"
              icon={Trash2}
              loading={busy === area.id}
              disabled={busy !== null || area.bytes === 0}
              onClick={() =>
                void run(area.id, () => window.cloudstream!.clearStorageArea(area.id), `${area.label} cleared.`)
              }
            >
              Clear
            </Button>
          ) : (
            <span className="muted" title="Expires on its own; it refills as you use the app.">Automatic</span>
          )}
        </SettingRow>
      ))}

      {report.legacy.length > 0 && (
        <SettingRow
          label="Left over from an earlier version"
          level="advanced"
          hint="Earlier versions kept the torrent streaming cache in the system's temporary folder. These are those folders; nothing in them is needed any more."
          note={
            <>
              {formatBytes(legacyTotal, 'Empty')}
              {developer
                ? report.legacy.map((entry) => (
                    <code key={entry.path} className="storage-path">
                      {entry.path}
                    </code>
                  ))
                : null}
            </>
          }
          keywords="temp old cleanup disk space"
        >
          <Button
            size="compact"
            icon={HardDrive}
            disabled={busy !== null}
            onClick={() =>
              void run('legacy', () => window.cloudstream!.removeLegacyTemp(), 'Old temporary folders removed.')
            }
          >
            Remove
          </Button>
        </SettingRow>
      )}

      {message && (
        <p className="storage-message" role="status">
          {message}
        </p>
      )}
    </>
  );
};
