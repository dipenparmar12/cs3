/**
 * Unit tests for smart dependency reminders, progress aggregation, and
 * restart reconciliation.
 *
 *   node --experimental-strip-types electron/platform/dependencyReminders.test.mts
 */
import assert from 'node:assert/strict';
import {
  ACTIVE_SESSIONS_TRIGGER,
  ACTIVE_USAGE_TRIGGER_MS,
  DAY_MS,
  DEFAULT_REMINDER_PREFS,
  DISMISS_SNOOZE_MS,
  applyReminderAction,
  computeOverallPercent,
  evaluateDependencyReminder,
  normalizeReminderPrefs,
  reconcileInterruptedDependencies,
} from './dependencyReminders.ts';
import type { DependencyItemSnapshot, DependencyReminderPrefs } from '../../src/types/dependencies.ts';

function item(overrides: Partial<DependencyItemSnapshot> = {}): DependencyItemSnapshot {
  return {
    id: 'aria2c',
    title: 'Faster downloads',
    technicalName: 'aria2c',
    benefit: 'Accelerates downloads.',
    state: 'not-installed',
    canInstallInApp: true,
    origin: 'missing',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    ...overrides,
  };
}

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('vacuous case: empty item list produces 0% progress and no reminder', () => {
  assert.equal(computeOverallPercent([]), 0);
  const res = evaluateDependencyReminder({
    items: [],
    prefs: { ...DEFAULT_REMINDER_PREFS, onboardingSeen: true, firstSeenAt: 1 },
    now: 100 * DAY_MS,
    isPlaybackActive: false,
    isModalOpen: false,
    isOffline: false,
  });
  assert.deepEqual(res, { show: false, reason: 'all-ready' });
});

test('never interrupts active playback, open modals, offline mode, or running installs', () => {
  const basePrefs: DependencyReminderPrefs = {
    ...DEFAULT_REMINDER_PREFS,
    onboardingSeen: true,
    firstSeenAt: 1,
  };
  const now = 10 * DAY_MS;
  const items = [item({ id: 'aria2c', state: 'not-installed' })];

  assert.equal(
    evaluateDependencyReminder({ items, prefs: basePrefs, now, isPlaybackActive: true, isModalOpen: false, isOffline: false }).show,
    false
  );
  assert.equal(
    evaluateDependencyReminder({ items, prefs: basePrefs, now, isPlaybackActive: false, isModalOpen: true, isOffline: false }).show,
    false
  );
  assert.equal(
    evaluateDependencyReminder({ items, prefs: basePrefs, now, isPlaybackActive: false, isModalOpen: false, isOffline: true }).show,
    false
  );
  assert.equal(
    evaluateDependencyReminder({
      items: [item({ id: 'aria2c', state: 'downloading', percent: 40 }), item({ id: 'yt-dlp', state: 'not-installed' })],
      prefs: basePrefs,
      now,
      isPlaybackActive: false,
      isModalOpen: false,
      isOffline: false,
    }).show,
    false
  );
});

test('triggers after configured interval days and consolidates multiple missing dependencies into one reminder', () => {
  const start = 1_700_000_000_000;
  const prefs: DependencyReminderPrefs = {
    ...DEFAULT_REMINDER_PREFS,
    onboardingSeen: true,
    firstSeenAt: start,
    intervalDays: 7,
  };
  const items = [
    item({ id: 'aria2c', title: 'Faster downloads', state: 'not-installed' }),
    item({ id: 'yt-dlp', title: 'Stream downloads', state: 'not-installed' }),
    item({ id: 'ffmpeg', title: 'Audio & video converter', state: 'ready', percent: 100 }),
    item({ id: 'mpv', title: 'High-performance player', state: 'not-installed', canInstallInApp: false }),
  ];

  // Before 7 days: silent
  const early = evaluateDependencyReminder({
    items,
    prefs,
    now: start + 6 * DAY_MS,
    isPlaybackActive: false,
    isModalOpen: false,
    isOffline: false,
  });
  assert.deepEqual(early, { show: false, reason: 'threshold-not-met' });

  // At 7 days: single consolidated reminder listing only installable missing items
  const due = evaluateDependencyReminder({
    items,
    prefs,
    now: start + 7 * DAY_MS,
    isPlaybackActive: false,
    isModalOpen: false,
    isOffline: false,
  });
  assert.equal(due.show, true);
  if (due.show) {
    assert.deepEqual(due.missingIds, ['aria2c', 'yt-dlp']);
    assert.equal(due.benefits.length, 2);
  }
});

test('triggers based on active foreground usage once session and usage thresholds are met', () => {
  const start = 1_700_000_000_000;
  const prefs: DependencyReminderPrefs = {
    ...DEFAULT_REMINDER_PREFS,
    onboardingSeen: true,
    firstSeenAt: start,
    intervalDays: 30,
    activeUsageMs: ACTIVE_USAGE_TRIGGER_MS,
    sessionCount: ACTIVE_SESSIONS_TRIGGER,
  };
  const res = evaluateDependencyReminder({
    items: [item({ id: 'aria2c', state: 'not-installed' })],
    prefs,
    now: start + 2 * DAY_MS,
    isPlaybackActive: false,
    isModalOpen: false,
    isOffline: false,
  });
  assert.equal(res.show, true);
});

test('dismiss, remind-later, never, and reset actions update preferences accurately', () => {
  const now = 1_700_000_000_000;
  const base: DependencyReminderPrefs = {
    ...DEFAULT_REMINDER_PREFS,
    onboardingSeen: true,
    intervalDays: 14,
    firstSeenAt: now - 20 * DAY_MS,
    activeUsageMs: ACTIVE_USAGE_TRIGGER_MS,
    sessionCount: 5,
  };
  const items = [item({ id: 'aria2c', state: 'not-installed' })];

  // Dismiss snoozes for 3 days
  const dismissed = applyReminderAction(base, 'dismiss', now);
  assert.equal(dismissed.snoozedUntil, now + DISMISS_SNOOZE_MS);
  assert.equal(
    evaluateDependencyReminder({ items, prefs: dismissed, now: now + DAY_MS, isPlaybackActive: false, isModalOpen: false, isOffline: false }).show,
    false
  );

  // Remind later postpones by intervalDays (14 days)
  const later = applyReminderAction(base, 'remind-later', now);
  assert.equal(later.snoozedUntil, now + 14 * DAY_MS);
  assert.equal(
    evaluateDependencyReminder({ items, prefs: later, now: now + 13 * DAY_MS, isPlaybackActive: false, isModalOpen: false, isOffline: false }).show,
    false
  );
  assert.equal(
    evaluateDependencyReminder({ items, prefs: later, now: now + 14 * DAY_MS, isPlaybackActive: false, isModalOpen: false, isOffline: false }).show,
    true
  );

  // Don't remind me again suppresses permanently until explicitly reset
  const never = applyReminderAction(base, 'never', now);
  assert.equal(never.enabled, false);
  assert.deepEqual(
    evaluateDependencyReminder({ items, prefs: never, now: now + 365 * DAY_MS, isPlaybackActive: false, isModalOpen: false, isOffline: false }),
    { show: false, reason: 'permanently-disabled' }
  );

  // Reset restores enabled reminders while preserving onboardingSeen
  const reset = applyReminderAction(never, 'reset', now + 1000);
  assert.equal(reset.enabled, true);
  assert.equal(reset.onboardingSeen, true);
  assert.equal(reset.snoozedUntil, 0);
});

test('stops automatically once all installable dependencies are ready', () => {
  const res = evaluateDependencyReminder({
    items: [
      item({ id: 'aria2c', state: 'ready', percent: 100 }),
      item({ id: 'yt-dlp', state: 'ready', percent: 100 }),
    ],
    prefs: { ...DEFAULT_REMINDER_PREFS, onboardingSeen: true, firstSeenAt: 1 },
    now: 30 * DAY_MS,
    isPlaybackActive: false,
    isModalOpen: false,
    isOffline: false,
  });
  assert.deepEqual(res, { show: false, reason: 'all-ready' });
});

test('computeOverallPercent averages active and paused items only', () => {
  const pct = computeOverallPercent([
    item({ id: 'aria2c', state: 'downloading', percent: 40 }),
    item({ id: 'yt-dlp', state: 'queued', percent: 0 }),
    item({ id: 'ffmpeg', state: 'ready', percent: 100 }),
  ]);
  assert.equal(pct, 20);
});

test('reconcileInterruptedDependencies returns only unfinished in-flight IDs', () => {
  const interrupted = reconcileInterruptedDependencies(['aria2c', 'yt-dlp', 'aria2c'], {
    aria2c: true,
    'yt-dlp': false,
    ffmpeg: true,
    mpv: false,
  });
  assert.deepEqual(interrupted, ['yt-dlp']);
});

test('normalizeReminderPrefs safely handles corrupt or partial persisted state', () => {
  const clean = normalizeReminderPrefs({ enabled: 'yes', intervalDays: 99, suppressedIds: ['aria2c', 'bogus'], activeUsageMs: -5 });
  assert.equal(clean.enabled, true);
  assert.equal(clean.intervalDays, 7);
  assert.deepEqual(clean.suppressedIds, ['aria2c']);
  assert.equal(clean.activeUsageMs, 0);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
