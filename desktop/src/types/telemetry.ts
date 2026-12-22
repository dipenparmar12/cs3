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
}

export const rendererFailures = ['react_boundary', 'renderer_exception', 'renderer_rejection'] as const;
export type RendererFailure = (typeof rendererFailures)[number];

export const desktopEventNames = [
  'desktop_first_launch', 'desktop_launch', 'desktop_updated', 'desktop_screen_view',
  'desktop_screen_engagement', 'desktop_operation_started', 'desktop_operation_completed',
  'desktop_operation_failed', 'desktop_operation_cancelled',
] as const;
export type DesktopEventName = (typeof desktopEventNames)[number];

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
    duration_ms?: number;
    engagement_time_msec?: number;
    distribution_channel?: 'github_release';
  };
};

export const maxAnalyticsBatch = 20;
