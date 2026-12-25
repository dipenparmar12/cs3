export const telemetryScreens = [
  'home', 'search', 'live', 'library', 'history', 'downloads', 'extensions', 'settings', 'catalogue',
  'details', 'player',
] as const;
export type TelemetryScreen = (typeof telemetryScreens)[number];

export const telemetryOperations = [
  'search_request', 'search_cancel', 'playback_request', 'download_request', 'download_retry',
  'runtime_repair', 'update_check', 'update_download', 'update_install', 'region_setup',
] as const;
export type TelemetryOperation = (typeof telemetryOperations)[number];

export const telemetryConsentKeys = ['errors', 'usage', 'performance'] as const;
export type TelemetryConsent = Record<(typeof telemetryConsentKeys)[number], boolean>;
export interface TelemetrySettings {
  consent: TelemetryConsent;
  available: TelemetryConsent;
  /** The viewer has been shown what is shared, or has chosen it. */
  told: boolean;
}

export const rendererFailures = ['react_boundary', 'renderer_exception', 'renderer_rejection'] as const;
export type RendererFailure = (typeof rendererFailures)[number];

/**
 * Things a viewer does on purpose. Each is one IPC channel (`featureOf` in
 * `electron/telemetry/telemetry.ts`), so a new one is a line here and a line
 * there. Incognito is deliberately absent: nothing records that it was used.
 */
export const telemetryFeatures = [
  'save_title', 'save_from_player', 'save_search', 'choose_search_sources', 'switch_source_profile',
  'switch_source', 'play_now', 'add_online_subtitle',
  'floating_player', 'external_player', 'watch_trailer', 'thumbs', 'set_library_status',
  'download_series', 'open_torrent_file', 'open_magnet', 'add_live_channel', 'choose_home_catalogue',
  'manage_extensions', 'add_repository', 'switch_extension', 'switch_provider', 'switch_repository',
  'pin_or_block_provider', 'export_backup', 'restore_backup',
] as const;
export type TelemetryFeature = (typeof telemetryFeatures)[number];

/** Where in a source's work an attempt belongs. `index` is a repository's list loading. */
export const sourceStages = [
  'index', 'install', 'update', 'search', 'detail', 'links', 'playback', 'download',
] as const;
export type SourceStage = (typeof sourceStages)[number];

/** The scored kinds of `FailureKind`: categories, never a message. */
export const sourceFailureReasons = [
  'none', 'timeout', 'runtime-unavailable', 'blocked', 'not-found', 'server-error', 'network', 'expired',
  'unreadable-reply', 'provider-error', 'other',
] as const;
export type SourceFailureReason = (typeof sourceFailureReasons)[number];

export const searchOutcomes = ['found', 'nothing', 'stopped'] as const;
export const playbackOutcomes = ['played', 'failed', 'left'] as const;
export const playbackLinkTypes = ['hls', 'dash', 'file', 'torrent', 'other'] as const;
export const playbackKept = ['under_1_min', '1_to_5_min', 'over_5_min'] as const;

/** A name sent in place of one that is on no public list. */
export const unlistedSource = 'unlisted';
/** Provider, extension and repository names: no `?`, `=`, `%` or `:`, so an address with a query cannot pass. */
export const sourceNamePattern = /^[\p{L}\p{N}][\p{L}\p{N} ._+()&'!,/-]{0,79}$/u;

export const desktopEventNames = [
  'desktop_first_launch', 'desktop_launch', 'desktop_updated', 'desktop_screen_view',
  'desktop_screen_engagement', 'desktop_operation_started', 'desktop_operation_completed',
  'desktop_operation_failed', 'desktop_operation_cancelled', 'desktop_feature_used',
  'desktop_source_health', 'desktop_search_result', 'desktop_playback_result',
] as const;
export type DesktopEventName = (typeof desktopEventNames)[number];

/** Whole numbers an event may carry, with the most each may be. The relay refuses anything else. */
export const telemetryCounts = {
  uses: 10_000, attempts: 100_000, worked: 100_000, nothing_found: 100_000, failed: 100_000,
  response_total_ms: 1_000_000_000, duration_ms: 3_600_000, startup_ms: 3_600_000,
  sources_asked: 10_000, sources_failed: 10_000, sources_tried: 1_000,
} as const;
export type TelemetryCount = keyof typeof telemetryCounts;

/** What each event must carry besides the common fields. Read by the app, the relay and the report. */
export const eventFields: Partial<Record<DesktopEventName, { counts: readonly TelemetryCount[]; optional?: readonly TelemetryCount[] }>> = {
  desktop_feature_used: { counts: ['uses'] },
  desktop_source_health: { counts: ['attempts', 'worked', 'nothing_found', 'failed', 'response_total_ms'] },
  desktop_search_result: { counts: ['duration_ms', 'sources_asked', 'sources_failed'] },
  desktop_playback_result: { counts: ['sources_tried'], optional: ['startup_ms'] },
};

export type DesktopEvent = {
  name: DesktopEventName;
  params: {
    app_version: string;
    release_channel: 'stable' | 'beta' | 'development';
    platform: 'win32' | 'darwin' | 'linux' | 'other';
    session_id: number;
    timestamp_micros: number;
    screen_name?: TelemetryScreen;
    operation_type?: TelemetryOperation;
    engagement_time_msec?: number;
    distribution_channel?: 'github_release';
    feature?: TelemetryFeature;
    stage?: SourceStage;
    repository?: string;
    extension?: string;
    provider?: string;
    extension_version?: number;
    failure_reason?: SourceFailureReason;
    outcome?: (typeof searchOutcomes)[number] | (typeof playbackOutcomes)[number];
    link_type?: (typeof playbackLinkTypes)[number];
    kept?: (typeof playbackKept)[number];
  } & Partial<Record<TelemetryCount, number>>;
};

/** Google's own limit for one request (Measurement Protocol, read 2026-12-23). */
export const maxAnalyticsBatch = 25;
/** Longest single stretch one engagement event may report. */
export const maxEngagementMs = 600_000;
/** Google takes events up to 72 hours old; the app stops at 48. */
export const maxEventAgeMs = 48 * 60 * 60 * 1000;
/**
 * Raised whenever the relay must be deployed again before a build goes out:
 * a new event, a new allowed value, a new limit. `tools/telemetry/check-relay.mjs`
 * compares it with the deployed relay's.
 */
export const relayVersion = 2;
