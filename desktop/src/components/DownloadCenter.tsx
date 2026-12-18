import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Button, Menu, Select, SelectionToolbar, SelectMark } from './ui';
import { isDependencyBusy, useDependencies } from '../utils/useDependencies';
import { groupState, useListSelection } from '../utils/listSelection';
import { ScreenSearch } from './ScreenSearch';
import { episodeTerms, matchesScreenQuery } from '../utils/screenSearch';
import { useSessionState } from '../utils/useSessionState';
import { useIsDeveloper } from '../utils/ExperienceModeContext';
import { plainMessage } from '../utils/experienceMode';
import { EmptyState } from './EmptyState';
import { useFlash } from '../utils/useFlash';
import type { DownloadTask } from '../types/download';
import { DownloadState } from '../types/download';
import { DeleteDownloadDialog, type DeletePreference } from './DeleteDownloadDialog';
import { BatchPanel } from './downloads/BatchPanel';
import {
  CheckSquare,
  Play,
  Pause,
  Trash2,
  ArrowDown,
  Folder,
  FolderOpen,
  RotateCw,
  Zap,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Layers,
  Copy,
  Check,
  MoreHorizontal,
} from 'lucide-react';
import { formatDownloadSize, formatEtaDuration, formatTransferRate } from '../utils/format';
import { variantFromTask, variantLabel } from '../utils/downloadIdentity';
import { useAdultMode, isAdultItemBlurred, useRegisterAdultPresence } from '../utils/useAdultMode';
import { isAdultMedia } from '../utils/adultContent';

interface DownloadCenterProps {
  tasks: DownloadTask[];
  hasBinaries?: boolean;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRemove: (id: string, deleteFile?: boolean) => void;
  onReveal?: (filePath?: string) => void;
  onOpenBinarySetup?: () => void;
  /**
   * Opens the title this download came from.
   *
   * The download list is often where someone re-encounters a title days later,
   * and from here the only things they could do were pause it or reveal a file.
   * `mediaUrl` was already recorded on the task and simply unused, so the way
   * back to episodes, other sources and playback existed and was not reachable.
   */
  onOpenTitle?: (task: DownloadTask) => void;
  /**
   * Plays a finished download in our own player.
   *
   * Until this existed, a completed film could only be handed to the OS
   * default player, which meant losing resume position, subtitle search, track
   * selection and the compatibility engine for a file already on disk.
   */
  onPlayFile?: (task: DownloadTask) => void;
}

/** Moving bytes, or about to: what Pause applies to and removal cancels. */
const isTransferring = (t: DownloadTask) =>
  t.state === DownloadState.Downloading ||
  t.state === DownloadState.Queued ||
  t.state === DownloadState.Retrying ||
  t.state === DownloadState.RefreshingSource;
const resumeLabel = (t: DownloadTask) =>
  t.state === DownloadState.Missing ? 'Download again' : t.state === DownloadState.Failed ? 'Retry download' : 'Resume download';
const canResume = (t: DownloadTask) => t.state === DownloadState.Paused || t.state === DownloadState.Failed || t.state === DownloadState.Missing;

interface TaskGroup {
  key: string;
  title: string;
  seasonNumber?: number;
  posterUrl?: string;
  tasks: DownloadTask[];
  isBatch: boolean;
}

interface SingleTaskRowProps {
  task: DownloadTask;
  onPlayFile?: (task: DownloadTask) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRemove: (id: string, deleteFile?: boolean) => void;
  onReveal?: (filePath: string) => void;
  onOpenTitle?: (task: DownloadTask) => void;
  isEpisode?: boolean;
  /** Present only in selection mode. */
  selection?: { selected: boolean; onToggle: () => void };
}

const SingleTaskRow: React.FC<SingleTaskRowProps> = ({
  task,
  onPlayFile,
  onPause,
  onResume,
  onRemove,
  onReveal,
  onOpenTitle,
  isEpisode = false,
  selection,
}) => {
  const isDeveloper = useIsDeveloper();
  const adult = useAdultMode();
  const taskAdult = isAdultMedia(
    { title: task.title, apiName: task.providerName },
    adult.adultProviders
  );
  const { message: copiedMeta, flash: setCopiedMeta } = useFlash<boolean>(2500);

  const percent =
    task.totalBytes > 0
      ? Math.min(100, Math.floor((task.bytesDownloaded / task.totalBytes) * 100))
      : 0;

  const isDownloading = task.state === DownloadState.Downloading;
  const isResumable =
    canResume(task);
  const note = task.errorMessage;

  const handleCopyMeta = () => {
    const isEpisodeItem = task.episodeNumber !== undefined;
    const itemText = isEpisodeItem
      ? task.seasonNumber !== undefined
        ? `S${task.seasonNumber} E${task.episodeNumber}`
        : `Episode ${task.episodeNumber}`
      : 'Movie / Single';

    const lines = [
      `CloudStream Desktop — Download Metadata`,
      `Title:          ${task.title}`,
      `Item:           ${itemText}`,
      `Provider:       ${task.providerName || 'Extension / Built-in'}`,
      `Quality:        ${task.resolution ? `${task.resolution}p` : task.quality || 'Unknown'}`,
      `State:          ${task.state}`,
      `Progress:       ${formatDownloadSize(task.bytesDownloaded)} / ${formatDownloadSize(task.totalBytes)} (${percent}%)`,
      `Speed:          ${formatTransferRate(task.downloadSpeed)}`,
      `ETA:            ${task.etaSeconds > 0 ? formatEtaDuration(task.etaSeconds) : 'N/A'}`,
      `Retry Count:    ${task.retryCount || 0}/4`,
      task.errorMessage ? `Last Status:    ${task.errorMessage}` : null,
      `Source Link:    ${task.link.url}`,
      `Target Path:    ${task.targetFilePath}`,
      task.mediaUrl ? `Media URL:      ${task.mediaUrl}` : null,
      task.headers && Object.keys(task.headers).length > 0
        ? `Headers:        ${JSON.stringify(task.headers)}`
        : null,
      `Timestamp:      ${new Date().toISOString()}`,
    ]
      .filter(Boolean)
      .join('\n');

    void navigator.clipboard.writeText(lines);
    setCopiedMeta(true);
  };

  return (
    <div
      className={`${isEpisode ? 'download-item-card' : 'download-group-card'}${
        selection?.selected ? ' is-selected' : ''
      }`}
      style={
        !isEpisode
          ? {
              padding: '1.25rem',
              display: 'flex',
              alignItems: 'center',
              gap: '1.25rem',
            }
          : undefined
      }
    >
      {selection && (
        <SelectMark
          state={selection.selected}
          onToggle={selection.onToggle}
          label={`Select ${task.episodeTitle || task.title}`}
        />
      )}
      {/* Poster Thumbnail for standalone items */}
      {!isEpisode && (
        <div
          onClick={() => (task.parentMediaUrl || task.mediaUrl) && onOpenTitle?.(task)}
          style={{
            width: '48px',
            height: '68px',
            borderRadius: 'var(--radius-sm)',
            overflow: 'hidden',
            flexShrink: 0,
            backgroundColor: 'var(--bg-input)',
            cursor: (task.parentMediaUrl || task.mediaUrl) && onOpenTitle ? 'pointer' : 'default',
          }}
          title={(task.parentMediaUrl || task.mediaUrl) && onOpenTitle ? 'Open media details' : undefined}
        >
          {task.posterUrl ? (
            <img
              src={task.posterUrl}
              alt={task.title}
              className={
                isAdultItemBlurred(adult, taskAdult, task.parentMediaUrl ?? task.mediaUrl ?? task.id)
                  ? 'cs-poster--blurred'
                  : undefined
              }
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Folder size={20} style={{ color: 'var(--text-subtle)' }} />
            </div>
          )}
        </div>
      )}

      {/* Details & Progress */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h4 style={{ fontSize: isEpisode ? '0.86rem' : '0.92rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              {onOpenTitle && (task.parentMediaUrl || task.mediaUrl) ? (
                <button
                  className="download-title"
                  onClick={() => onOpenTitle(task)}
                  title="Open media details and episodes"
                >
                  {isEpisode
                    ? task.episodeTitle
                      ? task.episodeTitle
                      : task.episodeNumber
                      ? `Episode ${task.episodeNumber}`
                      : task.title
                    : `${task.title} ${task.episodeNumber ? `• Ep ${task.episodeNumber}` : ''}`}
                </button>
              ) : isEpisode ? (
                task.episodeTitle || (task.episodeNumber ? `Episode ${task.episodeNumber}` : task.title)
              ) : (
                `${task.title} ${task.episodeNumber ? `• Ep ${task.episodeNumber}` : ''}`
              )}
            </h4>
            {/*
              Which variant this row is, because the title no longer identifies
              it. Two releases of one film are two rows now, and without the
              resolution, source and provider on each they render identically —
              leaving the viewer to guess which of two 40%-complete transfers
              they are about to pause.
            */}
            <span style={{ fontSize: '0.72rem', color: 'var(--text-subtle)' }}>
              {variantLabel(variantFromTask(task)) ||
                `Provider: ${task.providerName || 'Direct download'}`}
              {task.totalBytes > 0 ? ` • ${formatDownloadSize(task.totalBytes)}` : ''}
            </span>
          </div>

          <div
            style={{
              fontSize: '0.78rem',
              fontWeight: 600,
              color: 'var(--accent-light)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem',
            }}
          >
            {(task.state === DownloadState.RefreshingSource ||
              task.state === DownloadState.Retrying) && (
              <RotateCw size={13} className="spin" style={{ color: 'var(--accent-light)' }} />
            )}
            {isDownloading
              ? formatTransferRate(task.downloadSpeed)
              : task.state === DownloadState.RefreshingSource
              ? 'Refreshing expired link…'
              : task.state === DownloadState.Retrying
              ? 'Retrying…'
              : task.state}
          </div>
        </div>

        {/* Progress Bar */}
        <div
          style={{
            height: '6px',
            backgroundColor: 'var(--bg-input)',
            borderRadius: '3px',
            overflow: 'hidden',
            width: '100%',
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${percent}%`,
              backgroundColor:
                task.state === DownloadState.Completed
                  ? 'var(--status-success)'
                  : 'var(--accent-primary)',
              transition: 'width 0.3s ease',
            }}
          />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '0.72rem',
            color: 'var(--text-muted)',
          }}
        >
          <span>
            {formatDownloadSize(task.bytesDownloaded)} / {formatDownloadSize(task.totalBytes)} ({percent}%)
          </span>
          <span>{task.etaSeconds > 0 ? `ETA: ${formatEtaDuration(task.etaSeconds)}` : ''}</span>
        </div>

        {note && (
          <p
            style={{
              fontSize: '0.72rem',
              color:
                task.state === DownloadState.Failed ? 'var(--status-error)' : 'var(--text-muted)',
              margin: 0,
            }}
          >
            {isDeveloper ? note : plainMessage(note).summary}
          </p>
        )}
      </div>

      {/*
        Quiet until the row is engaged (hover or keyboard focus; always full on
        touch), never hidden. The debug copy is a developer's tool (AUDIT-0035).
      */}
      <div className="download-row-actions">
        {isDeveloper && (
          <Button
            iconOnly
            icon={copiedMeta ? Check : Copy}
            aria-label="Copy download details for a bug report"
            title="Copy download details for a bug report"
            onClick={handleCopyMeta}
          />
        )}
        {isDownloading && (
          <Button iconOnly icon={Pause} aria-label="Pause download" title="Pause download" onClick={() => onPause(task.id)} />
        )}
        {isResumable && (
          <Button
            iconOnly
            icon={task.state !== DownloadState.Paused ? RotateCw : Play}
            aria-label={resumeLabel(task)}
            title={resumeLabel(task)}
            onClick={() => onResume(task.id)}
          />
        )}
        {onPlayFile && task.state === DownloadState.Completed && (
          <Button variant="prominent" iconOnly icon={Play} aria-label="Play here" title="Play here" onClick={() => onPlayFile(task)} />
        )}
        {onReveal && task.state !== DownloadState.Missing && task.state !== DownloadState.Unavailable && (
          <Button
            iconOnly
            icon={FolderOpen}
            aria-label="Show in folder"
            title="Show in folder"
            onClick={() => onReveal(task.targetFilePath)}
          />
        )}
        <Button
          iconOnly
          icon={Trash2}
          aria-label={isTransferring(task) ? 'Cancel and remove' : 'Remove from list'}
          title={isTransferring(task) ? 'Cancel and remove' : 'Remove from list'}
          onClick={() => onRemove(task.id)}
        />
      </div>
    </div>
  );
};

export type DownloadFilterTab = 'all' | 'downloading' | 'paused' | 'failed' | 'completed';
export type DownloadSortMode = 'recent' | 'oldest' | 'name' | 'size';

export const DownloadCenter: React.FC<DownloadCenterProps> = ({
  tasks: rawTasks,
  hasBinaries = true,
  onPause,
  onResume,
  onRemove,
  onReveal,
  onOpenBinarySetup,
  onOpenTitle,
  onPlayFile,
}) => {
  const adult = useAdultMode();
  const isTaskAdult = useCallback(
    (t: DownloadTask) => isAdultMedia({ title: t.title, apiName: t.providerName }, adult.adultProviders),
    [adult.adultProviders]
  );
  const tasks = useMemo(
    () => (adult.allowed ? rawTasks : rawTasks.filter((t) => !isTaskAdult(t))),
    [rawTasks, adult.allowed, isTaskAdult]
  );
  const hasAdultTasks = useMemo(
    () => adult.allowed && tasks.some((t) => isTaskAdult(t)),
    [adult.allowed, tasks, isTaskAdult]
  );
  useRegisterAdultPresence(hasAdultTasks);
  const [collapsedGroups, setCollapsedGroups] = useSessionState<Record<string, boolean>>('downloads.collapsed', {});
  const [activeFilter, setActiveFilter] = useSessionState<DownloadFilterTab>('downloads.filter', 'all');
  const [searchQuery, setSearchQuery] = useSessionState('downloads.query', '');
  const [sortMode, setSortMode] = useSessionState<DownloadSortMode>('downloads.sort', 'recent');
  const { byId } = useDependencies();
  const aria2Dep = byId('aria2c');
  const ytdlpDep = byId('yt-dlp');
  const downloadsToolsBusy = Boolean(
    (aria2Dep && isDependencyBusy(aria2Dep.state)) || (ytdlpDep && isDependencyBusy(ytdlpDep.state))
  );
  const downloadsToolsPercent = (() => {
    const active = [aria2Dep, ytdlpDep].filter((d) => d && isDependencyBusy(d.state));
    if (active.length === 0) return 0;
    return Math.round(active.reduce((sum, d) => sum + (d?.percent ?? 0), 0) / active.length);
  })();

  const toggleGroupCollapse = (groupKey: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  };

  // Status counts for tabs
  const counts = useMemo(() => {
    let downloading = 0;
    let completed = 0;
    let paused = 0;
    let failed = 0;

    for (const t of tasks) {
      if (
        t.state === DownloadState.Downloading ||
        t.state === DownloadState.Queued ||
        t.state === DownloadState.Retrying ||
        t.state === DownloadState.RefreshingSource
      ) {
        downloading++;
      } else if (t.state === DownloadState.Completed) {
        completed++;
      } else if (t.state === DownloadState.Paused) {
        paused++;
      } else if (t.state === DownloadState.Failed || t.state === DownloadState.Missing) {
        failed++;
      }
    }

    return {
      all: tasks.length,
      downloading,
      paused,
      failed,
      completed,
    };
  }, [tasks]);

  // Aggregate download speed and progress stats
  const totalActiveSpeed = useMemo(() => {
    return tasks.reduce((sum, t) => sum + (t.downloadSpeed || 0), 0);
  }, [tasks]);

  const totalBytes = useMemo(() => {
    return tasks.reduce((sum, t) => sum + (t.totalBytes || 0), 0);
  }, [tasks]);

  const totalDownloaded = useMemo(() => {
    return tasks.reduce((sum, t) => sum + (t.bytesDownloaded || 0), 0);
  }, [tasks]);

  // Batch action handlers
  const handlePauseAll = () => {
    for (const t of tasks) {
      if (isTransferring(t)) {
        onPause(t.id);
      }
    }
  };

  const handleResumeAll = () => {
    for (const t of tasks) {
      if (canResume(t)) {
        onResume(t.id);
      }
    }
  };

  const handleRetryFailed = () => {
    for (const t of tasks) {
      if (t.state === DownloadState.Failed || t.state === DownloadState.Missing) {
        onResume(t.id);
      }
    }
  };

  /**
   * Every delete on this screen funnels through here.
   *
   * There are three affordances that remove something — a row, a batch header,
   * and "Clear Completed" — and asking in each of them would be three chances
   * for one to forget and silently destroy a file. The pending set is held here
   * and the dialog is rendered once.
   */
  const [pendingDelete, setPendingDelete] = useState<{
    ids: string[];
    title: string;
    hasFile: boolean;
    activeCount: number;
  } | null>(null);
  const [deletePreference, setDeletePreference] = useState<DeletePreference>('ask');

  useEffect(() => {
    void window.cloudstream?.getDeleteDownloadPreference().then((response) => {
      if (response?.ok) setDeletePreference(response.preference);
    });
  }, []);

  const requestDelete = useCallback(
    (ids: string[], title: string) => {
      if (ids.length === 0) return;
      // Only a finished download has a file worth warning about, so the prompt
      // says which case this is rather than threatening something that is not there.
      const hasFile = tasks.some((t) => ids.includes(t.id) && t.state === DownloadState.Completed);
      const activeCount = tasks.filter((t) => ids.includes(t.id) && isTransferring(t)).length;

      // A remembered choice answers for one row. A batch that would also
      // cancel running transfers is asked about every time.
      if (ids.length > 1 && activeCount > 0) {
        setPendingDelete({ ids, title, hasFile, activeCount });
        return;
      }
      if (deletePreference === 'list-only') {
        ids.forEach((id) => onRemove(id, false));
        return;
      }
      if (deletePreference === 'list-and-file') {
        ids.forEach((id) => onRemove(id, true));
        return;
      }
      setPendingDelete({ ids, title, hasFile, activeCount });
    },
    [deletePreference, onRemove, tasks]
  );

  const confirmDelete = useCallback(
    (deleteFile: boolean, remember: boolean) => {
      const pending = pendingDelete;
      setPendingDelete(null);
      if (!pending) return;
      pending.ids.forEach((id) => onRemove(id, deleteFile));
      if (remember) {
        const preference: DeletePreference = deleteFile ? 'list-and-file' : 'list-only';
        setDeletePreference(preference);
        void window.cloudstream?.setDeleteDownloadPreference(preference);
      }
    },
    [pendingDelete, onRemove]
  );

  const handleClearCompleted = () => {
    requestDelete(
      tasks.filter((t) => t.state === DownloadState.Completed).map((t) => t.id),
      'the finished downloads'
    );
  };

  // Filter and sort tasks (recently downloaded items come 1st by default)
  const filteredTasks = useMemo(() => {
    const list = tasks.filter((t) => {
      if (activeFilter === 'downloading') {
        const isActive =
          t.state === DownloadState.Downloading ||
          t.state === DownloadState.Queued ||
          t.state === DownloadState.Retrying ||
          t.state === DownloadState.RefreshingSource;
        if (!isActive) return false;
      } else if (activeFilter === 'paused') {
        if (t.state !== DownloadState.Paused) return false;
      } else if (activeFilter === 'failed') {
        if (t.state !== DownloadState.Failed && t.state !== DownloadState.Missing) return false;
      } else if (activeFilter === 'completed') {
        if (t.state !== DownloadState.Completed) return false;
      }

      // The same matcher as Library and History: every word, anywhere, accents
      // and punctuation ignored, episodes by S01E02 / 1x02.
      if (
        searchQuery.trim() &&
        !matchesScreenQuery(searchQuery, [
          t.title,
          t.providerName,
          t.targetFilePath,
          t.episodeTitle,
          ...episodeTerms(t.seasonNumber, t.episodeNumber),
        ])
      ) {
        return false;
      }

      return true;
    });

    // Apply sorting: recent (newest first) by default
    list.sort((a, b) => {
      if (sortMode === 'recent') {
        return (b.createdTime || 0) - (a.createdTime || 0);
      }
      if (sortMode === 'oldest') {
        return (a.createdTime || 0) - (b.createdTime || 0);
      }
      if (sortMode === 'name') {
        return (a.title || '').localeCompare(b.title || '');
      }
      if (sortMode === 'size') {
        return (b.totalBytes || 0) - (a.totalBytes || 0);
      }
      return 0;
    });

    return list;
  }, [tasks, activeFilter, searchQuery, sortMode]);

  /*
   * Bulk selection (PRD §116), scoped to the filter tab and find query on
   * screen. Remove goes through `requestDelete`, so a batch gets the same
   * "list only / list and file" choice as one row, plus a warning when it
   * would cancel transfers that are still running.
   */
  const taskIds = useMemo(() => filteredTasks.map((t) => t.id), [filteredTasks]);
  const selection = useListSelection(taskIds);
  const selectedTasks = useMemo(
    () => filteredTasks.filter((t) => selection.selected.has(t.id)),
    [filteredTasks, selection.selected]
  );
  const { message: bulkStatus, flash: flashBulkStatus } = useFlash<string>(6000);
  const downloadsWord = (count: number) => `${count} download${count === 1 ? '' : 's'}`;
  const pauseSelected = () => {
    const targets = selectedTasks.filter(isTransferring);
    targets.forEach((t) => onPause(t.id));
    flashBulkStatus(`Paused ${downloadsWord(targets.length)}`);
  };
  const resumeSelected = () => {
    const targets = selectedTasks.filter(canResume);
    targets.forEach((t) => onResume(t.id));
    flashBulkStatus(`Resumed ${downloadsWord(targets.length)}`);
  };
  const removeSelected = () => {
    requestDelete(
      selectedTasks.map((t) => t.id),
      downloadsWord(selectedTasks.length)
    );
  };

  // Group filtered tasks by series / session and sort groups
  const groups: TaskGroup[] = useMemo(() => {
    const map = new Map<string, TaskGroup>();

    for (const task of filteredTasks) {
      const isEpisode = task.episodeNumber !== undefined || task.seasonNumber !== undefined;
      const groupKey = isEpisode
        ? `${task.parentId || task.title}-s${task.seasonNumber ?? 0}`
        : `single-${task.id}`;

      let group = map.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          title: task.title,
          seasonNumber: task.seasonNumber,
          posterUrl: task.posterUrl,
          tasks: [],
          isBatch: isEpisode,
        };
        map.set(groupKey, group);
      }
      group.tasks.push(task);
    }

    for (const g of map.values()) {
      if (g.tasks.length > 1) {
        g.isBatch = true;
      }
    }

    const groupList = Array.from(map.values());
    groupList.sort((a, b) => {
      if (sortMode === 'recent') {
        const aMax = Math.max(...a.tasks.map((t) => t.createdTime || 0));
        const bMax = Math.max(...b.tasks.map((t) => t.createdTime || 0));
        return bMax - aMax;
      }
      if (sortMode === 'oldest') {
        const aMin = Math.min(...a.tasks.map((t) => t.createdTime || 0));
        const bMin = Math.min(...b.tasks.map((t) => t.createdTime || 0));
        return aMin - bMin;
      }
      if (sortMode === 'name') {
        return a.title.localeCompare(b.title);
      }
      if (sortMode === 'size') {
        const aSize = a.tasks.reduce((sum, t) => sum + (t.totalBytes || 0), 0);
        const bSize = b.tasks.reduce((sum, t) => sum + (t.totalBytes || 0), 0);
        return bSize - aSize;
      }
      return 0;
    });

    return groupList;
  }, [filteredTasks, sortMode]);

  const batchGroupKeys = groups.filter((g) => g.isBatch && g.tasks.length > 1).map((g) => g.key);
  const allCollapsed = batchGroupKeys.length > 0 && batchGroupKeys.every((key) => collapsedGroups[key]);
  const setAllGroups = (collapsed: boolean) =>
    setCollapsedGroups(Object.fromEntries(batchGroupKeys.map((key) => [key, collapsed])));


  /*
   * The same shape as History and Library: title and one muted status line,
   * then find, the one bulk action that applies now, and a menu for the rest.
   * The stats bar, a second search box down in the toolbar and four labelled
   * bulk buttons were three places to look for one screen's controls.
   */
  const statusLine = [
    counts.downloading > 0
      ? `${counts.downloading} downloading · ${formatTransferRate(totalActiveSpeed)}`
      : null,
    counts.completed > 0 ? `${counts.completed} completed` : null,
    totalBytes > 0 ? `${formatDownloadSize(totalDownloaded)} of ${formatDownloadSize(totalBytes)}` : null,
  ].filter(Boolean);
  const moreActions = [
    ...(counts.failed > 0
      ? [{ label: `Retry failed (${counts.failed})`, icon: RotateCw, onSelect: handleRetryFailed }]
      : []),
    ...(counts.completed > 0
      ? [{ label: 'Clear completed from the list', icon: Trash2, onSelect: handleClearCompleted }]
      : []),
    ...(onReveal ? [{ label: 'Open downloads folder', icon: FolderOpen, onSelect: () => onReveal() }] : []),
    ...(filteredTasks.length > 0 && !selection.active
      ? [{ label: 'Select…', icon: CheckSquare, onSelect: selection.enter }]
      : []),
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div className="screen-head">
        <div className="screen-head__titles">
          <h2 className="screen-head__title">Downloads</h2>
          {tasks.length > 0 && (
            <p className="screen-head__meta">
              {statusLine.join(' · ') || 'Nothing downloading'}
              {counts.failed > 0 && <span className="screen-head__meta-warn"> · {counts.failed} failed</span>}
            </p>
          )}
        </div>

        <div className="screen-head__actions">
          {tasks.length > 0 && (
            <ScreenSearch
              label="downloads"
              value={searchQuery}
              onChange={setSearchQuery}
              matches={searchQuery ? filteredTasks.length : undefined}
              hint="titles, providers and file names"
            />
          )}
          {!hasBinaries && downloadsToolsBusy ? (
            <span className="download-tools-progress" role="status">
              Setting up download tools… {downloadsToolsPercent}%
            </span>
          ) : !hasBinaries && onOpenBinarySetup ? (
            <Button size="compact" icon={Zap} onClick={onOpenBinarySetup}>
              Set up faster downloads
            </Button>
          ) : null}
          {counts.downloading > 0 ? (
            <Button size="compact" variant="ambient" icon={Pause} onClick={handlePauseAll}>
              Pause all
            </Button>
          ) : counts.paused > 0 || counts.failed > 0 ? (
            <Button size="compact" variant="ambient" icon={Play} onClick={handleResumeAll}>
              Resume all
            </Button>
          ) : null}
          {moreActions.length > 0 && (
            <Menu
              label="Download actions"
              trigger={(props) => (
                <Button {...props} size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label="More download actions" />
              )}
              items={moreActions}
            />
          )}
        </div>
      </div>

      {tasks.length > 0 && (
        <div className="screen-toolbar">
          <div className="type-tabs" role="tablist" aria-label="Show">
            {(
              [
                ['all', 'All', counts.all],
                ['downloading', 'Downloading', counts.downloading],
                ['paused', 'Paused', counts.paused],
                ['failed', 'Failed', counts.failed],
                ['completed', 'Completed', counts.completed],
              ] as const
            ).map(([id, label, count]) =>
              id !== 'all' && count === 0 && activeFilter !== id ? null : (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === id}
                  className={`type-tabs__tab${activeFilter === id ? ' type-tabs__tab--on' : ''}`}
                  onClick={() => setActiveFilter(id)}
                >
                  {label} <span>{count}</span>
                </button>
              )
            )}
          </div>
          {batchGroupKeys.length > 0 ? (
            <Button
              size="compact"
              variant="ambient"
              icon={allCollapsed ? ChevronsUpDown : ChevronsDownUp}
              onClick={() => setAllGroups(!allCollapsed)}
              title={allCollapsed ? 'Open every season and series' : 'Fold every season and series'}
            >
              {allCollapsed ? 'Expand all' : 'Collapse all'}
            </Button>
          ) : null}
          <Select
            size="compact"
            aria-label="Sort downloads"
            value={sortMode}
            onChange={(event) => setSortMode(event.target.value as DownloadSortMode)}
            options={[
              { value: 'recent', label: 'Newest first' },
              { value: 'oldest', label: 'Oldest first' },
              { value: 'name', label: 'Title (A–Z)' },
              { value: 'size', label: 'Largest first' },
            ]}
          />
        </div>
      )}

      {selection.active && (
        <SelectionToolbar
          count={selection.count}
          total={selection.total}
          noun={['download', 'downloads']}
          onSelectAll={selection.selectAll}
          onInvert={selection.invert}
          onSelectNone={selection.selectNone}
          onDone={selection.exit}
          onRemove={removeSelected}
          confirmRemove={false}
          status={bulkStatus}
        >
          {selectedTasks.some(isTransferring) && (
            <Button size="compact" variant="ambient" icon={Pause} onClick={pauseSelected}>
              Pause
            </Button>
          )}
          {selectedTasks.some(canResume) && (
            <Button size="compact" variant="ambient" icon={Play} onClick={resumeSelected}>
              Resume
            </Button>
          )}
        </SelectionToolbar>
      )}

      {/* Bulk runs: finding sources for many episodes, before they reach the list. */}
      <BatchPanel
        hide={(batch) =>
          !adult.allowed && isAdultMedia({ title: batch.title, apiName: batch.providerName }, adult.adultProviders)
        }
      />

      {/* Downloads List */}
      {tasks.length === 0 ? (
        <EmptyState
          icon={ArrowDown}
          title="No downloads yet"
          description={
            hasBinaries
              ? 'Press Download on any source and it appears here. Downloads keep going while you browse, and resume after a restart.'
              : downloadsToolsBusy
                ? `Setting up faster download tools in the background (${downloadsToolsPercent}%). You can already start downloads right away.`
                : 'Press Download on any source and it appears here. Downloads work right now — adding the optional transfer tools makes them faster and supports HLS/DASH streams.'
          }
          action={
            !hasBinaries && !downloadsToolsBusy && onOpenBinarySetup
              ? { label: 'Set up faster downloads', onClick: onOpenBinarySetup }
              : undefined
          }
        />
      ) : filteredTasks.length === 0 ? (
        <div
          style={{
            padding: '3rem 2rem',
            textAlign: 'center',
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius-lg)',
            border: '1px dashed var(--border-color)',
            color: 'var(--text-muted)',
          }}
        >
          <p style={{ fontSize: '0.9rem', color: 'var(--text-main)', marginBottom: '0.4rem' }}>
            {searchQuery
              ? `No downloads match "${searchQuery}" in this filter.`
              : activeFilter === 'downloading'
              ? 'No active downloads in progress.'
              : activeFilter === 'completed'
              ? 'No completed downloads yet.'
              : activeFilter === 'paused'
              ? 'No paused downloads.'
              : activeFilter === 'failed'
              ? 'No failed downloads.'
              : 'No downloads found.'}
          </p>
          {(searchQuery || activeFilter !== 'all') && (
            <Button onClick={() => { setSearchQuery(''); setActiveFilter('all'); }} style={{ fontSize: '0.78rem', marginTop: '0.5rem' }}>Reset Filters</Button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {groups.map((group) => {
            // Render Series/Season Collapsible Container
            if (group.isBatch && group.tasks.length > 1) {
              const isCollapsed = Boolean(collapsedGroups[group.key]);
              const completedCount = group.tasks.filter(
                (t) => t.state === DownloadState.Completed
              ).length;
              const downloadingCount = group.tasks.filter(
                (t) => t.state === DownloadState.Downloading
              ).length;
              const pausedCount = group.tasks.filter(
                (t) => t.state === DownloadState.Paused
              ).length;
              const failedCount = group.tasks.filter(
                (t) => t.state === DownloadState.Failed
              ).length;
              const retryingCount = group.tasks.filter(
                (t) =>
                  t.state === DownloadState.RefreshingSource ||
                  t.state === DownloadState.Retrying
              ).length;

              const totalBytes = group.tasks.reduce((sum, t) => sum + (t.totalBytes || 0), 0);
              const bytesDownloaded = group.tasks.reduce(
                (sum, t) => sum + (t.bytesDownloaded || 0),
                0
              );
              const totalSpeed = group.tasks.reduce((sum, t) => sum + (t.downloadSpeed || 0), 0);
              const maxEta = Math.max(0, ...group.tasks.map((t) => t.etaSeconds || 0));

              const overallPercent =
                totalBytes > 0
                  ? Math.min(100, Math.floor((bytesDownloaded / totalBytes) * 100))
                  : Math.floor((completedCount / group.tasks.length) * 100);

              const isAllComplete = completedCount === group.tasks.length;
              const isAnyDownloading = downloadingCount > 0 || retryingCount > 0;
              const isResumableGroup = pausedCount > 0 || failedCount > 0;

              let statusText = `${completedCount} of ${group.tasks.length} Episodes Completed`;
              if (isAllComplete) {
                statusText = `All ${group.tasks.length} Episodes Completed`;
              } else if (isAnyDownloading) {
                statusText = `Downloading (${downloadingCount} active, ${completedCount}/${group.tasks.length} done)`;
              } else if (pausedCount > 0) {
                statusText = `Paused (${pausedCount} paused, ${completedCount}/${group.tasks.length} done)`;
              }

              return (
                <div key={group.key} className="download-group-card">
                  {/* Container Header Toggle */}
                  <div
                    className="download-group-header"
                    onClick={() => toggleGroupCollapse(group.key)}
                  >
                    {selection.active && (
                      <SelectMark
                        state={groupState(selection.selected, group.tasks.map((t) => t.id))}
                        onToggle={() => selection.toggleMany(group.tasks.map((t) => t.id))}
                        label={'Select every episode of ' + group.title}
                      />
                    )}
                    <div className="download-group-toggle">
                      {isCollapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
                    </div>

                    {/* Poster Thumbnail */}
                    <div
                      onClick={(e) => {
                        const first = group.tasks[0];
                        if (first && (first.parentMediaUrl || first.mediaUrl) && onOpenTitle) {
                          e.stopPropagation();
                          onOpenTitle(first);
                        }
                      }}
                      className="download-group__poster"
                      style={{ cursor: onOpenTitle ? 'pointer' : 'default' }}
                      title={onOpenTitle ? 'Open media details and episodes' : undefined}
                    >
                      {group.posterUrl ? (
                        <img
                          src={group.posterUrl}
                          alt={group.title}
                          className={
                            isAdultItemBlurred(
                              adult,
                              group.tasks.some((t) => isTaskAdult(t)),
                              group.tasks[0]?.parentMediaUrl ?? group.tasks[0]?.mediaUrl ?? group.key
                            )
                              ? 'cs-poster--blurred'
                              : undefined
                          }
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Layers size={22} style={{ color: 'var(--accent-light)' }} />
                        </div>
                      )}
                    </div>

                    {/* Details & Aggregated Progress */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                          <h4 style={{ fontSize: '0.98rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                            {onOpenTitle && group.tasks[0] && (group.tasks[0].parentMediaUrl || group.tasks[0].mediaUrl) ? (
                              <button
                                className="download-title"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenTitle(group.tasks[0]);
                                }}
                                title="Open media details and episodes"
                              >
                                {group.title} {group.seasonNumber ? `• Season ${group.seasonNumber}` : ''}
                              </button>
                            ) : (
                              `${group.title} ${group.seasonNumber ? `• Season ${group.seasonNumber}` : ''}`
                            )}
                          </h4>
                          <span
                            className="download-group__count"
                            style={{
                              fontSize: '0.7rem',
                              padding: '0.15rem 0.5rem',
                              background: 'rgba(59, 130, 246, 0.15)',
                              color: 'var(--accent-light)',
                            }}
                          >
                            {group.tasks.length} Episodes
                          </span>
                        </div>

                        <div
                          style={{
                            fontSize: '0.8rem',
                            fontWeight: 600,
                            color: isAllComplete
                              ? 'var(--status-success)'
                              : 'var(--accent-light)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                          }}
                        >
                          {retryingCount > 0 && <RotateCw size={14} className="spin" />}
                          {isAnyDownloading
                            ? formatTransferRate(totalSpeed)
                            : isAllComplete
                            ? 'Completed'
                            : statusText}
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div
                        style={{
                          height: '7px',
                          backgroundColor: 'var(--bg-input)',
                          borderRadius: '4px',
                          overflow: 'hidden',
                          width: '100%',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${overallPercent}%`,
                            backgroundColor: isAllComplete
                              ? 'var(--status-success)'
                              : 'var(--accent-primary)',
                            transition: 'width 0.3s ease',
                          }}
                        />
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: '0.74rem',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <span>
                          {formatDownloadSize(bytesDownloaded)} / {formatDownloadSize(totalBytes)} ({overallPercent}%) • {statusText}
                        </span>
                        <span>{maxEta > 0 && isAnyDownloading ? `ETA: ${formatEtaDuration(maxEta)}` : ''}</span>
                      </div>
                    </div>

                    {/* Group Action Buttons */}
                    <div
                      style={{ display: 'flex', gap: '0.4rem' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isAnyDownloading && (
                        <Button
                          size="compact"
                          variant="ambient"
                          iconOnly
                          icon={Pause}
                          aria-label={`Pause all episodes of ${group.title}`}
                          title="Pause all episodes"
                          onClick={() =>
                            group.tasks.forEach(
                              (t) => t.state === DownloadState.Downloading && onPause(t.id)
                            )
                          }
                        />
                      )}
                      {isResumableGroup && (
                        <Button
                          size="compact"
                          variant="ambient"
                          iconOnly
                          icon={Play}
                          aria-label={`Resume all episodes of ${group.title}`}
                          title="Resume all episodes"
                          onClick={() =>
                            group.tasks.forEach(
                              (t) =>
                                (t.state === DownloadState.Paused ||
                                  t.state === DownloadState.Failed || t.state === DownloadState.Missing) &&
                                onResume(t.id)
                            )
                          }
                        />
                      )}
                      <Button
                        size="compact"
                        variant="ambient"
                        iconOnly
                        icon={Trash2}
                        aria-label={`Remove all episodes of ${group.title}`}
                        title="Cancel and remove all episodes"
                        onClick={() => requestDelete(group.tasks.map((t) => t.id), group.title)}
                      />
                    </div>
                  </div>

                  {/* Expandable Individual Episode Items */}
                  {!isCollapsed && (
                    <div className="download-group-body">
                      {group.tasks.map((task) => (
                        <SingleTaskRow
                          key={task.id}
                          task={task}
                          onPause={onPause}
                          onResume={onResume}
                          onRemove={(id) => requestDelete([id], group.title)}
                          onReveal={onReveal}
                          onPlayFile={onPlayFile}
                          onOpenTitle={onOpenTitle}
                          isEpisode
                          selection={
                            selection.active
                              ? { selected: selection.isSelected(task.id), onToggle: () => selection.toggle(task.id) }
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            // Standalone single item card
            return (
              <SingleTaskRow
                key={group.tasks[0].id}
                task={group.tasks[0]}
                onPause={onPause}
                onResume={onResume}
                onRemove={(id) => requestDelete([id], group.title)}
                onReveal={onReveal}
                onPlayFile={onPlayFile}
                onOpenTitle={onOpenTitle}
                selection={
                  selection.active
                    ? {
                        selected: selection.isSelected(group.tasks[0].id),
                        onToggle: () => selection.toggle(group.tasks[0].id),
                      }
                    : undefined
                }
              />
            );
          })}
        </div>
      )}

      {pendingDelete && (
        <DeleteDownloadDialog
          title={pendingDelete.title}
          count={pendingDelete.ids.length}
          hasFile={pendingDelete.hasFile}
          activeCount={pendingDelete.activeCount}
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
};

