/**
 * "Reset the app": back to how it is right after its first install. The rules
 * are in `electron/storage/appReset.ts`; not to be confused with "Erase my
 * data" (`userData.ts`), which keeps settings and extensions.
 */

/** What the dialog says before anything is asked. */
export interface AppResetOverview {
  /** The copy of the app it is about; a development build and the installed one have separate data. */
  appName: string;
  development: boolean;
  /** Of the profile in use. */
  titles: number;
  events: number;
  /** Shared by every profile. */
  extensions: number;
  repositories: number;
  /** Where downloads are; never touched. */
  downloadFolder: string;
  finishedDownloads: number;
  /** Downloads that would stop. */
  runningDownloads: number;
  /** Media tools and the extension runtime on disk. */
  toolBytes: number;
  /** Every profile, and which of them ask for their PIN or password first. */
  profiles: Array<{ id: string; name: string; needsSecret: boolean }>;
  /** Things in a backup that open something, as `BackupOverview.secrets`. */
  secrets: string[];
  /** Set when it cannot be done, saying why and what to do. */
  blocked?: string;
}

export interface AppResetRequest {
  /** Save a backup of every profile first; the reset stops if one fails. */
  backup: boolean;
  keepTools: boolean;
  /** PIN or password per profile that needs one. Checked, never stored. */
  secrets: Record<string, string>;
  /** The window's own preferences per profile (`utils/viewPrefs.ts`), for its backup. */
  views: Record<string, Record<string, string>>;
}

export interface AppResetResult {
  ok: boolean;
  error?: string;
  /** The profile whose PIN or password was refused. */
  profileId?: string;
}
