/**
 * Pure scheduling, state aggregation, and restart-reconciliation rules for
 * background optional dependency installations and smart reminders.
 *
 * Free of `electron` imports so every rule is unit-tested directly under
 * Node's type-stripping loader (`dependencyReminders.test.mts`).
 */

import type {
  DependencyItemSnapshot,
  DependencyReminderAction,
  DependencyReminderDecision,
  DependencyReminderPrefs,
  DependencyState,
  OptionalDependencyId,
  ReminderIntervalDays,
} from '../../src/types/dependencies.ts';

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Short snooze applied when the user clicks the quiet Dismiss (x) button. */
export const DISMISS_SNOOZE_MS = 3 * DAY_MS;
/** Never prompt more than once inside a 24-hour window. */
export const MIN_PROMPT_GAP_MS = DAY_MS;
/** Active foreground app usage required (alongside >=2 sessions) to trigger a usage-based reminder. */
export const ACTIVE_USAGE_TRIGGER_MS = 45 * 60 * 1000;
export const ACTIVE_SESSIONS_TRIGGER = 2;

export const VALID_REMINDER_INTERVALS: readonly ReminderIntervalDays[] = [7, 14, 30];

export const DEFAULT_REMINDER_PREFS: DependencyReminderPrefs = {
  enabled: true,
  intervalDays: 7,
  suppressedIds: [],
  snoozedUntil: 0,
  lastPromptedAt: 0,
  firstSeenAt: 0,
  onboardingSeen: false,
  activeUsageMs: 0,
  sessionCount: 0,
};

const VALID_DEP_IDS = new Set<OptionalDependencyId>(['aria2c', 'yt-dlp', 'ffmpeg', 'mpv']);

export function normalizeReminderPrefs(raw: unknown): DependencyReminderPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_REMINDER_PREFS, suppressedIds: [] };
  const obj = raw as Partial<DependencyReminderPrefs>;
  const intervalDays: ReminderIntervalDays = VALID_REMINDER_INTERVALS.includes(
    obj.intervalDays as ReminderIntervalDays
  )
    ? (obj.intervalDays as ReminderIntervalDays)
    : 7;
  const suppressedIds = Array.isArray(obj.suppressedIds)
    ? Array.from(
        new Set(obj.suppressedIds.filter((id): id is OptionalDependencyId => VALID_DEP_IDS.has(id)))
      )
    : [];
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    intervalDays,
    suppressedIds,
    snoozedUntil: typeof obj.snoozedUntil === 'number' && Number.isFinite(obj.snoozedUntil) ? obj.snoozedUntil : 0,
    lastPromptedAt:
      typeof obj.lastPromptedAt === 'number' && Number.isFinite(obj.lastPromptedAt) ? obj.lastPromptedAt : 0,
    firstSeenAt: typeof obj.firstSeenAt === 'number' && Number.isFinite(obj.firstSeenAt) ? obj.firstSeenAt : 0,
    onboardingSeen: Boolean(obj.onboardingSeen),
    activeUsageMs:
      typeof obj.activeUsageMs === 'number' && Number.isFinite(obj.activeUsageMs) && obj.activeUsageMs > 0
        ? obj.activeUsageMs
        : 0,
    sessionCount:
      typeof obj.sessionCount === 'number' && Number.isFinite(obj.sessionCount) && obj.sessionCount > 0
        ? Math.floor(obj.sessionCount)
        : 0,
  };
}

export function isActiveState(state: DependencyState): boolean {
  return (
    state === 'queued' ||
    state === 'downloading' ||
    state === 'installing' ||
    state === 'verifying' ||
    state === 'configuring'
  );
}

/**
 * Computes overall progress across active/paused/failed/recently-tracked items.
 * Returns 100 when nothing is active and all tracked items are ready, or 0 for empty input.
 */
export function computeOverallPercent(items: readonly DependencyItemSnapshot[]): number {
  const working = items.filter((item) => isActiveState(item.state) || item.state === 'paused');
  if (working.length === 0) return 0;
  const sum = working.reduce((acc, item) => acc + Math.max(0, Math.min(100, item.percent)), 0);
  return Math.round(sum / working.length);
}

export interface EvaluateReminderInput {
  items: readonly DependencyItemSnapshot[];
  prefs: DependencyReminderPrefs;
  now: number;
  isPlaybackActive: boolean;
  isModalOpen: boolean;
  isOffline: boolean;
}

/**
 * Decides whether a non-intrusive reminder should appear right now.
 *
 * Consolidates all missing installable optional dependencies into a single
 * calm notice, and never interrupts playback, open dialogs, offline sessions,
 * or active background installations.
 */
export function evaluateDependencyReminder(input: EvaluateReminderInput): DependencyReminderDecision {
  const { items, prefs, now, isPlaybackActive, isModalOpen, isOffline } = input;

  if (isPlaybackActive) return { show: false, reason: 'playback-active' };
  if (isModalOpen) return { show: false, reason: 'modal-open' };
  if (isOffline) return { show: false, reason: 'offline' };
  if (!prefs.enabled) return { show: false, reason: 'permanently-disabled' };
  if (!prefs.onboardingSeen) return { show: false, reason: 'onboarding-pending' };

  if (items.some((item) => isActiveState(item.state))) {
    return { show: false, reason: 'install-in-progress' };
  }

  const suppressed = new Set(prefs.suppressedIds);
  const missing = items.filter(
    (item) =>
      item.canInstallInApp &&
      (item.state === 'not-installed' || item.state === 'failed') &&
      !suppressed.has(item.id)
  );
  if (missing.length === 0) {
    return { show: false, reason: 'all-ready' };
  }

  if (prefs.snoozedUntil > 0 && now < prefs.snoozedUntil) {
    return { show: false, reason: 'snoozed' };
  }

  if (prefs.lastPromptedAt > 0 && now - prefs.lastPromptedAt < MIN_PROMPT_GAP_MS) {
    return { show: false, reason: 'recent-prompt' };
  }

  const baseline = prefs.lastPromptedAt || prefs.firstSeenAt;
  const intervalElapsed = baseline > 0 && now - baseline >= prefs.intervalDays * DAY_MS;
  const usageReached =
    prefs.activeUsageMs >= ACTIVE_USAGE_TRIGGER_MS && prefs.sessionCount >= ACTIVE_SESSIONS_TRIGGER;

  if (!intervalElapsed && !usageReached) {
    return { show: false, reason: 'threshold-not-met' };
  }

  const missingIds = missing.map((item) => item.id);
  const summary =
    missing.length === 1
      ? `Optional tool available: ${missing[0].title}`
      : `${missing.length} optional tools can improve downloads and playback`;
  const benefits = missing.map((item) => `${item.title} — ${item.benefit}`);

  return {
    show: true,
    missingIds,
    summary,
    benefits,
  };
}

/**
 * Returns updated reminder preferences after a user action.
 */
export function applyReminderAction(
  prefs: DependencyReminderPrefs,
  action: DependencyReminderAction,
  now: number,
  suppressedId?: OptionalDependencyId
): DependencyReminderPrefs {
  switch (action) {
    case 'remind-later':
      return {
        ...prefs,
        snoozedUntil: now + prefs.intervalDays * DAY_MS,
        lastPromptedAt: now,
        activeUsageMs: 0,
        sessionCount: 0,
      };
    case 'dismiss':
      return {
        ...prefs,
        snoozedUntil: now + DISMISS_SNOOZE_MS,
        lastPromptedAt: now,
        activeUsageMs: 0,
      };
    case 'never':
      if (suppressedId) {
        return {
          ...prefs,
          suppressedIds: Array.from(new Set([...prefs.suppressedIds, suppressedId])),
          lastPromptedAt: now,
        };
      }
      return {
        ...prefs,
        enabled: false,
        lastPromptedAt: now,
      };
    case 'started-install':
      return {
        ...prefs,
        lastPromptedAt: now,
        activeUsageMs: 0,
        sessionCount: 0,
      };
    case 'reset':
      return {
        ...DEFAULT_REMINDER_PREFS,
        suppressedIds: [],
        onboardingSeen: prefs.onboardingSeen,
        firstSeenAt: now,
      };
  }
}

/**
 * Reconciles dependency IDs that were still downloading/installing when the
 * previous app process exited unexpectedly. Any ID that did not finish cleanly
 * on disk is returned so the manager can surface a safe retry state instead of
 * marking a partial install ready.
 */
export function reconcileInterruptedDependencies(
  persistedInFlight: readonly OptionalDependencyId[],
  installedOnDisk: Readonly<Record<OptionalDependencyId, boolean>>
): OptionalDependencyId[] {
  const unique = Array.from(new Set(persistedInFlight));
  return unique.filter((id) => VALID_DEP_IDS.has(id) && !installedOnDisk[id]);
}
