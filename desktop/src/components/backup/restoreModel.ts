import type {
  BackupAnalysis,
  BackupFileInfo,
  BackupGroup,
  BackupOverview,
  BackupSectionAnalysis,
  ChangeCounts,
  ConflictItem,
  ConflictResolution,
  RestoreMode,
  RestorePlan,
  RestoreSummary,
  SectionResolution,
} from '../../types/backup';

/**
 * The restore dialog's arithmetic, kept out of the component so it can be
 * tested: what a choice will do, in numbers and names, and the plan sent to
 * the main process.
 *
 * The main process decides every row again when the restore runs, against the
 * live data, so these counts are a forecast. They are the same forecast
 * because they start from the main process's own projection; only what the
 * reader decides (settings that differ, things they removed) is folded in here.
 */

export const GROUP_LABELS: Record<BackupGroup, string> = {
  content: 'Your content',
  sources: 'Sources and extensions',
  settings: 'Settings and look',
};

export const GROUP_ORDER: BackupGroup[] = ['content', 'sources', 'settings'];

/** What the reader has chosen so far. */
export interface RestoreChoices {
  mode: RestoreMode;
  /** Section ids. */
  selected: ReadonlySet<string>;
  /** For every setting that differs and has no choice of its own. */
  settings: 'local' | 'backup';
  /** Choices of its own, by section id and `ConflictItem.key`. */
  items: Record<string, Record<string, ConflictResolution>>;
  bringBack: boolean;
}

export function isRestorable(section: BackupSectionAnalysis): boolean {
  return section.status === 'ok';
}

/**
 * Categories with something in them start ticked. One the backup is empty in is
 * offered under Replace, where it means emptying it here, and is never assumed.
 */
export function defaultSelection(analysis: BackupAnalysis): Set<string> {
  return new Set(
    analysis.sections.filter((section) => isRestorable(section) && section.backupCount > 0).map((s) => s.id)
  );
}

export function offered(analysis: BackupAnalysis, mode: RestoreMode): BackupSectionAnalysis[] {
  return analysis.sections.filter(
    (section) => isRestorable(section) && (section.backupCount > 0 || (mode === 'replace' && section.projection.replace.remove > 0))
  );
}

/** What these choices do to one category. */
export function countsFor(section: BackupSectionAnalysis, choices: RestoreChoices): ChangeCounts {
  const base = { ...section.projection[choices.mode] };
  if (choices.bringBack) {
    base.add += base.leftOut;
    base.leftOut = 0;
  }
  if (choices.mode !== 'smart') return base;
  const own = choices.items[section.id] ?? {};
  const listed = section.conflicts.filter((item) => own[item.key]);
  const backup =
    listed.filter((item) => own[item.key] === 'backup').length +
    (choices.settings === 'backup' ? section.conflictTotal - listed.length : 0);
  base.update += backup;
  base.keep += section.conflictTotal - backup;
  return base;
}

export interface RestorePreview {
  total: ChangeCounts;
  /** Added, updated and removed together: what the button counts. */
  changes: number;
  /** Categories something happens to, with a few names of what is new. */
  lines: Array<{ id: string; label: string; counts: ChangeCounts; names: string[] }>;
}

export function preview(analysis: BackupAnalysis, choices: RestoreChoices): RestorePreview {
  const total: ChangeCounts = { add: 0, update: 0, remove: 0, keep: 0, same: 0, invalid: 0, leftOut: 0 };
  const lines: RestorePreview['lines'] = [];
  for (const section of offered(analysis, choices.mode)) {
    if (!choices.selected.has(section.id)) continue;
    const counts = countsFor(section, choices);
    for (const key of Object.keys(total) as Array<keyof ChangeCounts>) total[key] += counts[key];
    if (counts.add + counts.update + counts.remove === 0) continue;
    const names = section.parts.flatMap((part) => [...part.newSamples, ...(choices.bringBack ? part.removedSamples : [])]);
    lines.push({ id: section.id, label: section.label, counts, names: [...new Set(names)] });
  }
  return { total, changes: total.add + total.update + total.remove, lines };
}

/** Settings that differ on both sides, across the chosen categories. */
export function openQuestions(
  analysis: BackupAnalysis,
  choices: RestoreChoices
): { total: number; items: Array<{ section: BackupSectionAnalysis; item: ConflictItem }> } {
  if (choices.mode !== 'smart') return { total: 0, items: [] };
  const asked = analysis.sections.filter((section) => choices.selected.has(section.id) && section.conflictTotal > 0);
  return {
    total: asked.reduce((sum, section) => sum + section.conflictTotal, 0),
    items: asked.flatMap((section) => section.conflicts.map((item) => ({ section, item }))),
  };
}

/** What the reader took away here after the backup was made. */
export function removedHere(analysis: BackupAnalysis, choices: RestoreChoices): { count: number; names: string[] } {
  if (choices.mode === 'replace') return { count: 0, names: [] };
  const chosen = analysis.sections.filter((section) => isRestorable(section) && choices.selected.has(section.id));
  return {
    count: chosen.reduce((sum, section) => sum + section.projection[choices.mode].leftOut, 0),
    names: [...new Set(chosen.flatMap((section) => section.parts.flatMap((part) => part.removedSamples)))],
  };
}

export function buildPlan(choices: RestoreChoices): RestorePlan {
  const sections = [...choices.selected];
  const plan: RestorePlan = { mode: choices.mode, sections, ...(choices.bringBack ? { bringBack: true } : {}) };
  if (choices.mode !== 'smart') return plan;
  const resolutions: Record<string, SectionResolution> = {};
  for (const id of sections) {
    const items = choices.items[id];
    if (choices.settings === 'backup' || items) resolutions[id] = { default: choices.settings, ...(items ? { items } : {}) };
  }
  return { ...plan, resolutions };
}

/** One line in plain words: "4 added, 1 updated". Empty when nothing happens. */
export function changeWords(counts: Pick<ChangeCounts, 'add' | 'update' | 'remove'>): string {
  const parts: string[] = [];
  if (counts.add) parts.push(`${counts.add.toLocaleString()} added`);
  if (counts.update) parts.push(`${counts.update.toLocaleString()} updated`);
  if (counts.remove) parts.push(`${counts.remove.toLocaleString()} removed`);
  return parts.join(', ');
}

/** What the main button says: the result of pressing it. */
export function actionLabel(found: RestorePreview, mode: RestoreMode, firstRun = false): string {
  if (found.changes === 0) return 'Nothing to restore';
  const items = `${found.changes.toLocaleString()} ${found.changes === 1 ? 'item' : 'items'}`;
  if (firstRun) return `Restore ${items}`;
  if (mode !== 'replace') return `Merge ${items}`;
  return found.total.remove ? `Replace, removing ${found.total.remove.toLocaleString()}` : `Replace ${items}`;
}

export function totalsOf(summary: RestoreSummary): Pick<ChangeCounts, 'add' | 'update' | 'remove'> {
  return summary.sections.reduce(
    (sum, row) => ({ add: sum.add + row.added, update: sum.update + row.updated, remove: sum.remove + row.removed }),
    { add: 0, update: 0, remove: 0 }
  );
}

/** Why a backup exists, for a list where the date alone says little. */
export function reasonWords(reason: BackupFileInfo['reason']): string {
  if (reason === 'reset') return 'Before a reset';
  if (reason === 'erase') return 'Before erasing data';
  return 'Saved by you';
}

/**
 * The backup a first run offers: the newest one, unless other profiles use this
 * app too, when it could be somebody else's.
 *
 * A reset with several profiles leaves one file for each; then there is a
 * choice to make, and `path` is left out so that the list opens instead.
 */
export function backupToOffer(overview: BackupOverview): { file: BackupFileInfo; path?: string } | null {
  const [file] = overview.files;
  if (!file || overview.otherProfiles > 0) return null;
  const together = overview.files.filter((other) => other.reason === file.reason && file.createdAt - other.createdAt < 2 * 60_000);
  return together.length > 1 ? { file } : { file, path: file.path };
}

/** `win32 10.0.26100` as people call it. */
export function systemName(platform: string): string {
  const names: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
  return names[platform.split(' ')[0]] ?? 'another system';
}
