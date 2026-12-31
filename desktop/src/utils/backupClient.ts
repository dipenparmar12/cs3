import type { BackupSaveRequest, RestorePlan, RestoreSummary } from '../types/backup';
import { profileSuffix } from './profileStorage';
import { applyViewPrefs, readViewPrefs } from './viewPrefs';

/**
 * Backup and restore as the window sees them.
 *
 * The one thing it adds to the calls: the window keeps a few preferences
 * itself (`viewPrefs.ts`). They go along with every call that compares or
 * saves, and what a restore decides about them is written here.
 */

const view = () => readViewPrefs(localStorage, profileSuffix());

async function applied(answer: Promise<RestoreSummary> | undefined): Promise<RestoreSummary | undefined> {
  const summary = await answer;
  if (summary?.view) {
    applyViewPrefs(summary.view, localStorage, profileSuffix(), (key, newValue) =>
      window.dispatchEvent(new StorageEvent('storage', { key, newValue })));
  }
  return summary;
}

export const backupClient = {
  overview: () => window.cloudstream?.getBackupOverview(view()),
  save: (request: BackupSaveRequest = {}) => window.cloudstream?.saveBackup(request, view()),
  /** Compares a backup with what is here; asks for a file when none is given. */
  inspect: (path?: string) => window.cloudstream?.inspectBackup(path ?? null, view()),
  restore: (path: string, plan: RestorePlan) => applied(window.cloudstream?.restoreUserData(path, plan, view())),
  undo: () => applied(window.cloudstream?.undoRestore(view())),
  finish: () => applied(window.cloudstream?.finishRestore(view())),
  dismissInterrupted: () => window.cloudstream?.dismissInterruptedRestore(),
  reveal: (path: string) => window.cloudstream?.showBackupFile(path),
};
