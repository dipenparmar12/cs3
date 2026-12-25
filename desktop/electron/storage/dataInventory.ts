/**
 * Everything the app keeps in its data folder, and what a reset does with it.
 *
 * One table, because a reset that forgets a file is worse than none: the app
 * opens "fresh" with someone's extensions, or their thumbs, still there. A
 * store added later has to be added here; `dataInventory.test.mts` reads the
 * sources for the names they use and fails when one is missing.
 *
 * What nobody listed is **kept**, and named in the log. It may be a film.
 */
export interface DataPlace {
  /** A name directly inside the data folder. */
  name: string | RegExp;
  holds: string;
  /**
   * `remove`: gone after a reset. `keep`: never touched. `tools`: removed
   * unless the viewer keeps the downloaded tools.
   */
  reset: 'remove' | 'keep' | 'tools';
  /** Inside a `tools` folder, what is removed even when the tools stay. */
  alwaysRemove?: string[];
}

export const DATA_PLACES: DataPlace[] = [
  // --- the person's own -----------------------------------------------------
  { name: /^cs3_datastore\.json/, holds: 'Library, history, settings, profiles', reset: 'remove' },
  { name: 'cs3_datastore_snapshot.json', holds: 'The copy an Android import takes first', reset: 'remove' },
  { name: 'saved-searches.json', holds: 'Saved searches', reset: 'remove' },
  { name: 'page-snapshots.json', holds: 'Copies of opened and saved pages', reset: 'remove' },
  { name: 'profiles', holds: 'Saved searches of the other profiles', reset: 'remove' },
  { name: 'cs3-community.json', holds: 'Thumbs given to sources', reset: 'remove' },
  { name: 'cs3-provider-analytics.json', holds: 'How well each source did', reset: 'remove' },
  { name: 'torrent-imports.json', holds: 'Torrent files opened', reset: 'remove' },

  // --- extensions -----------------------------------------------------------
  { name: 'extensions', holds: 'Installed extensions', reset: 'remove' },
  { name: 'cs3-provider-registry.json', holds: 'What each extension described', reset: 'remove' },
  {
    name: 'cs3-runtime',
    holds: 'The extension runtime, translated extensions and what extensions stored',
    reset: 'tools',
    alwaysRemove: ['translated', 'plugin-data'],
  },

  // --- the app's own working files ------------------------------------------
  { name: 'bin', holds: 'mpv, FFmpeg, aria2c and yt-dlp', reset: 'tools' },
  { name: 'updates', holds: 'Downloaded app updates', reset: 'remove' },
  { name: 'cache', holds: 'Caches', reset: 'remove' },
  { name: 'temp', holds: 'Working files', reset: 'remove' },
  { name: 'protected-player', holds: 'Working files of the player for protected streams', reset: 'remove' },
  { name: 'logs', holds: 'Logs', reset: 'remove' },
  { name: 'cs3-diagnostics.json', holds: 'Recent failures', reset: 'remove' },
  { name: 'cs3-extension-issues.json', holds: 'Failures per extension', reset: 'remove' },
  // Files of builds before `cache/`; any still here were never moved.
  { name: 'torrent-state', holds: 'Torrent metadata of older builds', reset: 'remove' },
  { name: /^cs3[-_][\w.-]*\.json(\..+)?$/, holds: 'Lists and caches of older builds', reset: 'remove' },
  { name: /^(saved-searches|page-snapshots|torrent-imports)\.json\..+$/, holds: 'Half-written copies', reset: 'remove' },

  // --- never touched --------------------------------------------------------
  { name: 'backups', holds: 'Backups and safety copies', reset: 'keep' },
  { name: 'reset-pending.json', holds: 'The reset in progress', reset: 'keep' },
  { name: /^(reset-old|not-reset)-/, holds: 'What a reset moved aside', reset: 'keep' },

  // --- the browser engine ---------------------------------------------------
  { name: /^(Singleton(Lock|Cookie|Socket)|lockfile)$/, holds: 'The lock of the running app', reset: 'keep' },
  // Open before the app's own code runs. No history or sign-in is in them.
  { name: /^(Local State|Crashpad)$/, holds: 'The browser engine’s own state', reset: 'keep' },
  {
    name: /^(Local Storage|Session Storage|IndexedDB|WebStorage|databases|File System|blob_storage|SharedStorage(-wal)?|Service Worker|shared_proto_db|Partitions)$/,
    holds: 'Theme and window preferences, and what extension pages stored',
    reset: 'remove',
  },
  {
    name: /^(Network|Network Persistent State|TransportSecurity|Trust Tokens(-journal)?|Cookies(-journal)?|DIPS(-\w+)?|Shared Dictionary|Platform Notifications)$/,
    holds: 'Cookies and connection memory',
    reset: 'remove',
  },
  {
    name: /^(Cache|Code Cache|GPUCache|Dawn\w*Cache|GrShaderCache|ShaderCache|GraphiteDawnCache|VideoDecodeStats|Dictionaries|Preferences|Secure Preferences)$/,
    holds: 'Caches and preferences of the browser engine',
    reset: 'remove',
  },
];

export function placeOf(name: string): DataPlace | undefined {
  return DATA_PLACES.find((place) => (typeof place.name === 'string' ? place.name === name : place.name.test(name)));
}
