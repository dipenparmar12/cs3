import type { ToolOrigin } from '../../electron/platform/toolResolver';

/** Optional external dependencies managed by the background installer. */
export type OptionalDependencyId = 'aria2c' | 'yt-dlp' | 'ffmpeg' | 'mpv';

export type DependencyState =
  | 'not-installed'
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'installing'
  | 'verifying'
  | 'configuring'
  | 'ready'
  | 'failed'
  | 'update-available';

export interface DependencyItemSnapshot {
  id: OptionalDependencyId;
  /** Plain-language label for viewers. */
  title: string;
  /** Technical binary name(s) shown in details / developer mode. */
  technicalName: string;
  /** Plain-language explanation of what installing this enables. */
  benefit: string;
  state: DependencyState;
  /** Whether the app can download and install this binary directly on this OS/arch. */
  canInstallInApp: boolean;
  /** Package-manager hint when `canInstallInApp` is false (e.g. Linux mpv). */
  installHint?: string;
  origin: ToolOrigin;
  version?: string;
  path?: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedFormatted?: string;
  etaFormatted?: string;
  statusMessage?: string;
  error?: string;
}

export interface DependencyManagerSnapshot {
  items: DependencyItemSnapshot[];
  activeCount: number;
  pausedCount: number;
  failedCount: number;
  readyCount: number;
  overallPercent: number;
  updatedAt: number;
}

export type ReminderIntervalDays = 7 | 14 | 30;

export type DependencyReminderAction =
  | 'remind-later'
  | 'dismiss'
  | 'never'
  | 'started-install'
  | 'reset';

export interface DependencyReminderPrefs {
  /** False when the user chooses "Don't remind me again". */
  enabled: boolean;
  /** Minimum days between elapsed-time reminders. */
  intervalDays: ReminderIntervalDays;
  /** Specific dependency IDs permanently suppressed. */
  suppressedIds: OptionalDependencyId[];
  /** Epoch ms until which reminders are snoozed. */
  snoozedUntil: number;
  /** Epoch ms when the user last saw or acted on a reminder. */
  lastPromptedAt: number;
  /** Epoch ms when the app first noted missing optional dependencies. */
  firstSeenAt: number;
  /** True once onboarding has completed or been skipped. */
  onboardingSeen: boolean;
  /** Cumulative active foreground app usage (ms) since last skip/dismiss. */
  activeUsageMs: number;
  /** App sessions elapsed since last skip/dismiss. */
  sessionCount: number;
}

export type DependencyReminderDecision =
  | { show: false; reason: string }
  | {
      show: true;
      missingIds: OptionalDependencyId[];
      summary: string;
      benefits: string[];
    };
