import fs from 'fs';
import path from 'path';
import { describeError } from '../../src/utils/errors.ts';
import type {
  BackupAnalysis,
  BackupCategory,
  BackupFileInfo,
  BackupGroup,
  BackupReason,
  BackupSaveResult,
  BackupSectionAnalysis,
  ConflictItem,
  ConflictResolution,
  RestoreMode,
  RestorePlan,
  RestoreSectionResult,
  RestoreSummary,
  RowStatus,
} from '../../src/types/backup.ts';
import {
  diffPart,
  emptyChangeCounts,
  emptyStatusCounts,
  planPart,
  projectPart,
  type BackupPart,
  type DiffContext,
  type PartDiff,
  type PartPlan,
} from './backup/collection.ts';
import { fileProblem, listBackups, peekBackup, rememberSaved, writeChecked } from './backup/backupFiles.ts';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  countRows,
  readEnvelope,
  upgradeSection,
  type BackupEnvelope,
  type BackupProfile,
  type ReadResult,
  type SectionMigrations,
  type SectionPayload,
} from './backup/envelope.ts';

export { BACKUP_FORMAT_VERSION };

/**
 * One file that is this installation, and can become it again somewhere else
 * — restored as much or as little as the reader chooses.
 *
 * ## A framework, not a restore
 *
 * Each store registers a {@link BackupSection}: what it exports, its schema
 * version, how older shapes upgrade, and its rows as one or more keyed
 * {@link BackupPart}s. Comparison, the three modes, conflicts, "keep both",
 * the review counts and the summary are all derived from that description by
 * `backup/collection.ts`. A store added later joins by declaring its rows; it
 * cannot be added to the export and forgotten in the restore, and it cannot
 * invent its own meaning of "merge".
 *
 * ## What is in it, and what deliberately is not
 *
 * **In:** the library, watch progress, history, saved pages and their content,
 * searches, the download list, repositories and extensions and what is
 * switched off, indexer configuration, provider preferences, and every setting
 * — split into categories a person recognises (`backup/datastoreCategories.ts`).
 *
 * **Not in, each for its own reason:** extension archives and downloaded media
 * (large, and re-fetchable — the backup records *which*); tokens and device ids
 * (filtered on the way out by `DatastoreManager.snapshot`); diagnostics and
 * logs (they describe the machine they were captured on); caches (everything
 * in them expires, and a stale cache is worse than an empty one).
 *
 * **In, as plain text, unless the viewer says otherwise:** the keys of their
 * media servers and indexers, and the addresses of their playlists and
 * add-ons, which can hold a password. The file is not locked. A part names
 * these through `withoutKeys`, and the dialog says so before it is saved.
 *
 * ## Restoring
 *
 * 1. **Read everything before writing anything.** Every chosen section is
 *    upgraded, validated and compared before the first write. A section that
 *    cannot be read is skipped with its reason; it never stops the others.
 * 2. **Save what is here first.** The chosen sections' current state is
 *    written to a recovery file in this app's own format, and Undo replays it
 *    with Replace. Refusing to restore when that copy cannot be written is the
 *    point — a restore without a way back is the one this exists to prevent.
 * 3. **Write each section once.** A part's whole intended collection is
 *    committed in one store write, so an interrupted restore leaves each store
 *    either as it was or as intended, never half-merged. A note on disk says a
 *    restore is running, and is removed when it is done: finding one means the
 *    app went away in between, and the restore can be finished or undone.
 *
 * Running the same restore twice changes nothing the second time: every row
 * the first run wrote now compares as `same`.
 */

export interface BackupSection {
  id: string;
  label: string;
  /** One plain sentence: what restoring this brings back. */
  description: string;
  group: BackupGroup;
  /** Bumped when the shape of this section's rows changes. */
  schemaVersion: number;
  /** `fromVersion → step`, for reading files written before a bump. */
  migrations?: SectionMigrations;
  parts: BackupPart[];
  /** Carried so it can be read, never written back. */
  exportOnly?: boolean;
  /** Holds paths of the system it was made on; of no use on another one. */
  sameSystemOnly?: boolean;
  /** The store reads it at startup; a restart completes the restore. */
  restartAfterRestore?: boolean;
  /** Runs after every part committed, for side effects a store owes its readers. */
  afterRestore?: (result: RestoreSectionResult) => void | Promise<void>;
}

export interface BackupServiceOptions {
  /** The app's backups folder; the pre-restore recovery copy is kept there too. */
  recoveryDir: string;
  /** The viewer profile in use. A backup, its Undo and a cut-off restore belong to one. */
  profile?: () => BackupProfile | undefined;
}

export interface CollectOptions {
  only?: string[];
  withoutKeys?: boolean;
  reason?: BackupReason;
}

/** On disk while a restore is writing, so one that was cut off is found again. */
interface RunningRestore {
  kind: 'restore' | 'undo';
  file: string;
  plan: RestorePlan;
  profileId?: string;
}

/** Conflicts listed per section. The rest are counted and follow the default. */
const CONFLICT_LIST_LIMIT = 200;
const NEW_SAMPLE_LIMIT = 6;
const RECOVERY_FILE = 'before-restore.json';
const RUNNING_FILE = 'restore-running.json';
/** In the backups folder and not a backup to offer. */
const OWN_FILES: ReadonlySet<string> = new Set([RECOVERY_FILE, RUNNING_FILE]);

interface Prepared {
  section: BackupSection;
  plans: Array<{ part: BackupPart; plan: PartPlan<unknown>; invalid: number }>;
  migratedFrom?: number;
}

export class BackupService {
  /*
   * Fields written longhand rather than as constructor parameter properties:
   * `erasableSyntaxOnly` forbids the latter, so Node can strip types and run
   * the suites directly.
   */
  private readonly sections: BackupSection[];
  private readonly appVersion: string;
  private readonly platform: string;
  private readonly directory: string;
  private readonly profile: () => BackupProfile | undefined;
  private readonly recoveryPath: string;
  private readonly runningPath: string;
  private running = false;

  constructor(
    sections: BackupSection[],
    appVersion: string,
    platform: string,
    options: BackupServiceOptions
  ) {
    const ids = new Set<string>();
    for (const section of sections) {
      if (ids.has(section.id)) throw new Error(`Two backup sections are named "${section.id}".`);
      ids.add(section.id);
    }
    this.sections = sections;
    this.appVersion = appVersion;
    this.platform = platform;
    this.directory = options.recoveryDir;
    this.profile = options.profile ?? (() => undefined);
    this.recoveryPath = path.join(options.recoveryDir, RECOVERY_FILE);
    this.runningPath = path.join(options.recoveryDir, RUNNING_FILE);
  }

  /** The app's backups folder, for copies it makes itself. */
  public get backupsDir(): string {
    return this.directory;
  }

  /** What a backup made now would hold, in display order. */
  public categories(): BackupCategory[] {
    return this.sections
      .filter((section) => !section.exportOnly)
      .map(({ id, label, description, group, parts }) => {
        let count: number | null = 0;
        try {
          for (const part of parts) if (!part.quiet) count += part.local().length;
        } catch {
          count = null;
        }
        return { id, label, description, group, count };
      });
  }

  /**
   * What a file would hold that opens something, in words: "2 indexers".
   * Counted from the rows themselves, so an install without any is not asked.
   */
  public secrets(): string[] {
    const found: string[] = [];
    for (const section of this.sections) {
      for (const part of section.parts) {
        if (!part.withoutKeys) continue;
        try {
          for (const row of part.local()) {
            const bare = part.withoutKeys(row);
            if (bare !== row) found.push(part.describe(row));
          }
        } catch {
          /* A store that cannot be read is not in the file either. */
        }
      }
    }
    return found;
  }

  /**
   * Builds the envelope. A section that throws is left out and named in
   * `missing` rather than failing the whole export: a backup missing one store
   * is far more useful than no backup, as long as nobody takes it for whole.
   */
  public collect(options: CollectOptions = {}): { envelope: BackupEnvelope; missing: string[] } {
    // An empty selection means everything. A caller that filtered its list
    // down to nothing still meant to take a backup.
    const wanted = options.only && options.only.length > 0 ? new Set(options.only) : null;
    const sections: BackupEnvelope['sections'] = {};
    const missing: string[] = [];
    for (const section of this.sections) {
      if (wanted && !wanted.has(section.id)) continue;
      try {
        sections[section.id] = exportSection(section, options.withoutKeys === true);
      } catch (error) {
        missing.push(section.label);
        console.warn(`[backup] section "${section.id}" could not be read:`, error);
      }
    }
    const profile = this.profile();
    return {
      missing,
      envelope: {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        createdAt: Date.now(),
        app: { version: this.appVersion, platform: this.platform },
        ...(profile ? { profile: { name: profile.name, id: profile.id } } : {}),
        reason: options.reason ?? 'manual',
        ...(options.withoutKeys ? { withoutKeys: true } : {}),
        sections,
      },
    };
  }

  /** Writes a backup and reads it back; answers `ok` only for a file that is whole. */
  public write(filePath: string, options: CollectOptions = {}): BackupSaveResult {
    try {
      const { envelope, missing } = this.collect(options);
      const json = JSON.stringify(envelope, null, 2);
      writeChecked(filePath, json);
      return {
        ok: true,
        path: filePath,
        bytes: Buffer.byteLength(json),
        items: Object.values(envelope.sections).reduce((sum, section) => sum + section.count, 0),
        missing,
      };
    } catch (error) {
      return { ok: false, error: fileProblem(error, 'write') };
    }
  }

  /** A backup the viewer asked for, remembered so Restore can offer it later. */
  public save(filePath: string, options: CollectOptions = {}): BackupSaveResult {
    const result = this.write(filePath, options);
    if (result.ok) rememberSaved(this.directory, filePath);
    return result;
  }

  /** The backups on this computer, newest first. */
  public files(): BackupFileInfo[] {
    return listBackups(this.directory, OWN_FILES);
  }

  public read(filePath: string): ReadResult {
    let parsed: unknown;
    try {
      // A byte order mark is what an editor adds on saving; it is not damage.
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, ''));
    } catch (error) {
      return { ok: false, error: fileProblem(error, 'read') };
    }
    return readEnvelope(parsed);
  }

  /** Describes a file against this installation, without changing anything. */
  public analyze(filePath: string): { ok: true; analysis: BackupAnalysis } | { ok: false; error: string } {
    const read = this.read(filePath);
    if (!read.ok) return read;
    const { envelope } = read;
    const known = new Map(this.sections.map((section) => [section.id, section]));
    const analyses: BackupSectionAnalysis[] = [];

    // Registry order first, so the screen groups the way the app does.
    for (const section of this.sections) {
      const stored = envelope.sections[section.id];
      if (stored) analyses.push(this.analyzeSection(section, stored, envelope));
    }
    for (const [id, stored] of Object.entries(envelope.sections)) {
      if (known.has(id)) continue;
      analyses.push({
        ...blankAnalysis(id, humanise(id), '', 'settings'),
        status: 'unsupported',
        reason: 'This version of the app does not know this kind of data, so it is skipped.',
        backupCount: stored.count,
      });
    }

    return {
      ok: true,
      analysis: {
        path: filePath,
        createdAt: envelope.createdAt,
        appVersion: envelope.app.version,
        platform: envelope.app.platform,
        formatVersion: envelope.migratedFrom ?? envelope.formatVersion,
        newerFormat: envelope.formatVersion > BACKUP_FORMAT_VERSION,
        ...(envelope.profile ? { profileName: envelope.profile.name } : {}),
        withoutKeys: envelope.withoutKeys === true,
        sections: analyses,
      },
    };
  }

  private analyzeSection(
    section: BackupSection,
    stored: SectionPayload,
    envelope: BackupEnvelope
  ): BackupSectionAnalysis {
    const analysis = blankAnalysis(section.id, section.label, section.description, section.group);
    analysis.restartAfterRestore = section.restartAfterRestore === true;
    analysis.backupCount = stored.count;
    const visible = section.parts.filter((part) => !part.quiet);
    analysis.canKeepBoth = visible.some((part) => typeof part.duplicate === 'function');
    analysis.canRemove = visible.some((part) => part.removable !== false);

    if (section.exportOnly) return { ...analysis, status: 'exportOnly', reason: 'Kept for reference only.' };
    if (this.fromOtherSystem(section, envelope)) return { ...analysis, status: 'unsupported', reason: OTHER_SYSTEM };
    const upgraded = upgradeSection(stored, section.schemaVersion, section.migrations);
    if (!upgraded.ok) return { ...analysis, status: 'unsupported', reason: upgraded.reason };
    analysis.migratedFrom = upgraded.migratedFrom;

    try {
      analysis.backupCount = 0;
      for (const part of section.parts) {
        if (part.quiet) continue;
        const diff = diffPart(part, upgraded.data[part.id] ?? [], contextOf(part, stored, envelope));
        addPartAnalysis(analysis, part, diff);
      }
    } catch (error) {
      return {
        ...analysis,
        status: 'invalid',
        reason: `What is here now could not be read: ${describeError(error)}`,
      };
    }
    return analysis;
  }

  /** `win32 10.0` and `win32 11` are one system; `linux 6.8` is another. */
  private fromOtherSystem(section: BackupSection, envelope: BackupEnvelope): boolean {
    if (!section.sameSystemOnly || envelope.app.platform === 'unknown') return false;
    return envelope.app.platform.split(' ')[0] !== this.platform.split(' ')[0];
  }

  public hasUndo(): boolean {
    return this.undoAt() !== undefined;
  }

  /**
   * When the copy behind Undo was made. Only for the profile it holds: put
   * into another one it would replace that person's library with this one's.
   */
  public undoAt(): number | undefined {
    const copy = peekBackup(this.recoveryPath);
    return copy && this.isOwn(copy.profileId) ? copy.createdAt : undefined;
  }

  private isOwn(profileId: string | undefined): boolean {
    const own = this.profile()?.id;
    return profileId === undefined || own === undefined || profileId === own;
  }

  /** A restore the app went away in the middle of; null while one is running. */
  public interrupted(): { kind: 'restore' | 'undo'; canFinish: boolean; fileName: string } | null {
    if (this.running) return null;
    const note = this.readRunning();
    if (!note || !this.isOwn(note.profileId)) return null;
    return { kind: note.kind, canFinish: fs.existsSync(note.file), fileName: path.basename(note.file) };
  }

  private readRunning(): RunningRestore | null {
    try {
      const note = JSON.parse(fs.readFileSync(this.runningPath, 'utf-8')) as RunningRestore;
      if ((note.kind !== 'restore' && note.kind !== 'undo') || typeof note.file !== 'string') return null;
      return Array.isArray(note.plan?.sections) ? note : null;
    } catch {
      return null;
    }
  }

  /**
   * Runs a cut-off restore again. The copy saved before it is left alone: it
   * holds what was here *before* the first attempt, and taking a new one now
   * would make Undo return to the half-restored state.
   */
  public async finish(): Promise<RestoreSummary> {
    const note = this.readRunning();
    if (!note) return { ...emptySummary(), ok: false, error: 'There is no unfinished restore.' };
    if (note.kind === 'undo') return this.undo();
    return this.run(note.file, note.plan, { keepRecovery: false, kind: 'restore' });
  }

  /** Leaves a cut-off restore as it is. */
  public dismissInterrupted(): void {
    fs.rmSync(this.runningPath, { force: true });
  }

  /**
   * Restores the chosen sections. Never rejects; failures are reported per
   * section, and only a file that cannot be read at all fails the whole call.
   */
  public async restore(filePath: string, plan: RestorePlan): Promise<RestoreSummary> {
    return this.run(filePath, plan, { keepRecovery: true, kind: 'restore' });
  }

  /**
   * Puts back what was here before the last restore, by replaying the
   * recovery copy with Replace. Repositories and extensions the restore added
   * stay installed: removing them is an uninstall, and the recovery copy does
   * not hold the archives to put back.
   */
  public async undo(): Promise<RestoreSummary> {
    if (!this.hasUndo()) {
      return { ...emptySummary(), ok: false, error: 'There is no restore to undo.' };
    }
    const read = this.read(this.recoveryPath);
    if (!read.ok) return { ...emptySummary(), ok: false, error: read.error };
    const summary = await this.run(
      this.recoveryPath,
      { mode: 'replace', sections: Object.keys(read.envelope.sections) },
      { keepRecovery: false, kind: 'undo' }
    );
    if (summary.ok) {
      // Kept beside rather than deleted, so a mistaken undo is still on disk.
      try {
        fs.renameSync(this.recoveryPath, `${this.recoveryPath}.undone`);
      } catch {
        /* An undo that ran twice changes nothing the second time. */
      }
    }
    return { ...summary, undoAvailable: this.hasUndo() };
  }

  private async run(filePath: string, plan: RestorePlan, how: RunOptions): Promise<RestoreSummary> {
    if (this.running) {
      return { ...emptySummary(), ok: false, error: 'A restore is already running.' };
    }
    this.running = true;
    try {
      return await this.runExclusive(filePath, plan, how);
    } finally {
      this.running = false;
    }
  }

  private async runExclusive(
    filePath: string,
    plan: RestorePlan,
    how: RunOptions
  ): Promise<RestoreSummary> {
    const mode: RestoreMode =
      plan.mode === 'merge' || plan.mode === 'replace' ? plan.mode : 'smart';
    const read = this.read(filePath);
    if (!read.ok) return { ...emptySummary(), ok: false, error: read.error, mode };

    const wanted = new Set(Array.isArray(plan.sections) ? plan.sections : []);
    if (wanted.size === 0) {
      return { ...emptySummary(), ok: false, error: 'Nothing was chosen to restore.', mode };
    }

    const results: RestoreSectionResult[] = [];
    const prepared: Prepared[] = [];

    // Phase 1: read, upgrade and compare everything. Nothing is written yet.
    for (const section of this.sections) {
      if (!wanted.has(section.id)) continue;
      const result = blankResult(section);
      results.push(result);
      const stored = read.envelope.sections[section.id];
      if (!stored) {
        Object.assign(result, { status: 'skipped', reason: 'Not in this backup.' });
        continue;
      }
      if (section.exportOnly) {
        Object.assign(result, { status: 'skipped', reason: 'Kept for reference only.' });
        continue;
      }
      if (this.fromOtherSystem(section, read.envelope)) {
        Object.assign(result, { status: 'skipped', reason: OTHER_SYSTEM });
        continue;
      }
      const upgraded = upgradeSection(stored, section.schemaVersion, section.migrations);
      if (!upgraded.ok) {
        Object.assign(result, { status: 'skipped', reason: upgraded.reason });
        continue;
      }
      try {
        const resolution = plan.resolutions?.[section.id];
        const resolutionFor = (partId: string) => (rowKey: string): ConflictResolution | undefined =>
          resolution?.items?.[`${partId}:${rowKey}`] ?? resolution?.default;
        prepared.push({
          section,
          migratedFrom: upgraded.migratedFrom,
          plans: section.parts.map((part) => {
            const diff = diffPart(part, upgraded.data[part.id] ?? [], contextOf(part, stored, read.envelope));
            return {
              part,
              plan: planPart(part, diff, mode, resolutionFor(part.id), { bringBack: plan.bringBack === true }),
              invalid: diff.invalid,
            };
          }),
        });
      } catch (error) {
        Object.assign(result, { status: 'failed', reason: describeError(error) });
      }
    }

    // Phase 2: keep a way back.
    const touches = prepared.filter(({ plans }) =>
      plans.some(({ plan: p }) => p.change.put.length > 0 || p.change.remove.length > 0)
    );
    if (how.keepRecovery && touches.length > 0) {
      const saved = this.write(this.recoveryPath, { only: touches.map(({ section }) => section.id) });
      // A category left out of the copy could not be put back by Undo.
      const problem = saved.ok ? (saved.missing?.length ? `${saved.missing.join(', ')} could not be read.` : '') : saved.error;
      if (problem) {
        return {
          ...emptySummary(),
          ok: false,
          mode,
          error: `Nothing was restored, because a copy of what is here now could not be saved first. ${problem}`,
        };
      }
    }
    if (touches.length > 0) {
      const note: RunningRestore = { kind: how.kind, file: filePath, plan, profileId: this.profile()?.id };
      try {
        writeChecked(this.runningPath, JSON.stringify(note));
      } catch (error) {
        return {
          ...emptySummary(),
          ok: false,
          mode,
          error: `Nothing was restored. ${fileProblem(error, 'write')}`,
        };
      }
    }

    // Phase 3: write.
    for (const { section, plans, migratedFrom } of prepared) {
      const result = results.find((row) => row.id === section.id) as RestoreSectionResult;
      result.status = 'restored';
      if (migratedFrom !== undefined) result.notes.push('Converted from an older backup.');
      try {
        for (const { part, plan: partPlan, invalid } of plans) {
          const { change } = partPlan;
          let failedRows = 0;
          let notNeeded = 0;
          if (change.put.length > 0 || change.remove.length > 0) {
            const committed = await part.commit(change);
            if (committed?.failed?.length) {
              result.failed.push(...committed.failed);
              failedRows = committed.failed.length;
            }
            if (committed?.notes?.length) result.notes.push(...committed.notes);
            notNeeded = Math.min(committed?.unchanged ?? 0, partPlan.updated);
          }
          if (part.quiet) continue;
          // Refused rows came out of the puts, adds first: for the parts that
          // can refuse (repositories, extensions) a put is almost always one.
          const failedAdds = Math.min(failedRows, partPlan.added);
          result.added += partPlan.added - failedAdds;
          result.updated += Math.max(0, partPlan.updated - notNeeded - (failedRows - failedAdds));
          result.removed += partPlan.removed;
          result.unchanged += partPlan.unchanged + notNeeded;
          result.kept += partPlan.kept + partPlan.retained;
          result.skipped += partPlan.skipped;
          result.leftOut += partPlan.leftOut;
          if (partPlan.retained > 0) {
            result.notes.push(
              `Kept, because a restore never removes them: ${part.label} that only this computer has (${partPlan.retained}).`
            );
          }
          if (invalid > 0) {
            result.failed.push({
              label: `${invalid} ${part.label}`,
              reason: 'Could not be read by this version of the app.',
            });
          }
        }
        await section.afterRestore?.(result);
      } catch (error) {
        // One bad section must not abandon the rest.
        result.status = 'failed';
        result.reason = describeError(error);
      }
    }

    this.dismissInterrupted();

    const restartRecommended = prepared.some(
      ({ section }) => {
        if (!section.restartAfterRestore) return false;
        const row = results.find((result) => result.id === section.id);
        return !!row && row.status === 'restored' && row.added + row.updated + row.removed > 0;
      }
    );
    return {
      ok: true,
      mode,
      sections: results,
      restartRecommended,
      undoAvailable: this.hasUndo(),
    };
  }

  /** A filename that sorts by date and says what it is. */
  public static suggestedFilename(now = new Date()): string {
    const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return `cloudstream-backup-${stamp}.json`;
  }
}

interface RunOptions {
  /** Save what is here first, for Undo. */
  keepRecovery: boolean;
  kind: RunningRestore['kind'];
}

const OTHER_SYSTEM = 'These name programs on another kind of computer, so they are of no use here.';

function exportSection(section: BackupSection, withoutKeys: boolean): SectionPayload {
  const data: Record<string, unknown[]> = {};
  const leftOut: Record<string, string[]> = {};
  for (const part of section.parts) {
    const rows = part.local();
    if (!withoutKeys || !part.withoutKeys) {
      data[part.id] = rows;
      continue;
    }
    data[part.id] = [];
    for (const row of rows) {
      const bare = part.withoutKeys(row);
      if (bare !== null) data[part.id].push(bare);
      else (leftOut[part.id] ??= []).push(part.identify(row) ?? '');
    }
  }
  return {
    schemaVersion: section.schemaVersion,
    count: countRows(data),
    data,
    ...(Object.keys(leftOut).length ? { leftOut } : {}),
  };
}

function contextOf(part: BackupPart, stored: SectionPayload, envelope: BackupEnvelope): DiffContext {
  return { createdAt: envelope.createdAt, leftOutOfFile: new Set(stored.leftOut?.[part.id] ?? []) };
}

function blankAnalysis(
  id: string,
  label: string,
  description: string,
  group: BackupGroup
): BackupSectionAnalysis {
  return {
    id,
    label,
    description,
    group,
    status: 'ok',
    backupCount: 0,
    localCount: 0,
    counts: emptyStatusCounts(),
    projection: { smart: emptyChangeCounts(), merge: emptyChangeCounts(), replace: emptyChangeCounts() },
    conflicts: [],
    conflictTotal: 0,
    canKeepBoth: false,
    canRemove: true,
    parts: [],
    restartAfterRestore: false,
  };
}

function addPartAnalysis(
  analysis: BackupSectionAnalysis,
  part: BackupPart,
  diff: PartDiff<unknown>
): void {
  const counts = emptyStatusCounts();
  counts.invalid = diff.invalid;
  const samples: string[] = [];
  const removed: string[] = [];
  for (const row of diff.rows) {
    counts[row.status]++;
    if (row.status === 'new' && samples.length < NEW_SAMPLE_LIMIT) samples.push(safeDescribe(part, row.backup));
    if (row.status === 'removedHere' && removed.length < NEW_SAMPLE_LIMIT) removed.push(safeDescribe(part, row.backup));
    if (row.status === 'conflict') {
      analysis.conflictTotal++;
      if (analysis.conflicts.length < CONFLICT_LIST_LIMIT) {
        analysis.conflicts.push(conflictItem(part, row.key, row.backup, row.local));
      }
    }
  }
  for (const status of Object.keys(counts) as RowStatus[]) analysis.counts[status] += counts[status];
  analysis.backupCount += diff.backupCount;
  analysis.localCount += diff.localCount;
  for (const mode of ['smart', 'merge', 'replace'] as const) {
    const projected = projectPart(part, diff, mode);
    const total = analysis.projection[mode];
    for (const key of Object.keys(projected) as Array<keyof typeof projected>) total[key] += projected[key];
  }
  analysis.parts.push({
    id: part.id,
    label: part.label,
    backupCount: diff.backupCount,
    localCount: diff.localCount,
    counts,
    newSamples: samples,
    removedSamples: removed,
  });
}

function conflictItem(part: BackupPart, key: string, backup: unknown, local: unknown): ConflictItem {
  const side = (row: unknown): string => {
    try {
      if (part.preview) return part.preview(row);
      const at = part.updatedAt?.(row);
      return typeof at === 'number' ? `Changed ${new Date(at).toISOString().slice(0, 10)}` : 'Different';
    } catch {
      return 'Different';
    }
  };
  return {
    key: `${part.id}:${key}`,
    label: safeDescribe(part, backup ?? local),
    backup: side(backup),
    current: side(local),
  };
}

function safeDescribe(part: BackupPart, row: unknown): string {
  try {
    return part.describe(row) || 'Untitled';
  } catch {
    return 'Untitled';
  }
}

function blankResult(section: BackupSection): RestoreSectionResult {
  return {
    id: section.id,
    label: section.label,
    status: 'skipped',
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 0,
    kept: 0,
    skipped: 0,
    leftOut: 0,
    failed: [],
    notes: [],
  };
}

function emptySummary(): RestoreSummary {
  return { ok: true, sections: [], restartRecommended: false, undoAvailable: false };
}

function humanise(id: string): string {
  const words = id.replace(/^settings\./, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ');
  return words ? words[0].toUpperCase() + words.slice(1).toLowerCase() : id;
}
