import { builtinModules } from 'node:module';
import { spawn, type ChildProcess } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';
import electronBin from 'electron';

import pkg from './package.json' with { type: 'json' };
import { RESTART_EXIT_CODE } from './electron/restart';
import { sourceLocator } from './vite-plugins/sourceLocator';

let electronProcess: ChildProcess | null = null;

/**
 * The plugin ends the dev server when the app quits. The app asks to be started
 * again instead (a reset, "Restart now") by leaving with an agreed exit code;
 * it cannot start itself, because the page comes from this server.
 */
function restartWhenAsked(start: () => Promise<unknown>) {
  const app = (process as { electronApp?: ChildProcess }).electronApp;
  if (!app) return;
  app.removeListener('exit', process.exit);
  app.once('exit', (code) => {
    if (code !== RESTART_EXIT_CODE) process.exit(code ?? 0);
    void start().then(() => restartWhenAsked(start));
  });
}

function sampleRate(value: string | undefined, fallback: number) {
  const rate = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : fallback;
}

function httpsEndpoint(value: string | undefined, dsn = false) {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'https:' && !url.password && !url.search && !url.hash &&
      (dsn ? /^[a-f0-9]+$/.test(url.username) && /^\/\d+$/.test(url.pathname) : !url.username)) return url.href;
  } catch { /* Invalid or absent configuration disables its adapter. */ }
  return '';
}

const telemetry = {
  sentryDsn: httpsEndpoint(process.env.CS3_SENTRY_DSN, true),
  analyticsUrl: httpsEndpoint(process.env.CS3_ANALYTICS_URL),
  build: /^[a-f0-9]{7,40}$/.test(process.env.CS3_BUILD_ID ?? '') ? process.env.CS3_BUILD_ID : 'local',
  distribution: process.env.CS3_DISTRIBUTION_CHANNEL === 'github_release' ? 'github_release' : '',
  errorSample: sampleRate(process.env.CS3_SENTRY_ERROR_SAMPLE, 1),
  traceSample: sampleRate(process.env.CS3_SENTRY_TRACE_SAMPLE, 0.05),
};
/**
 * Community source ratings (issue #38): the project's Supabase URL and its
 * publishable key, which only allows the two functions in
 * tools/community/supabase/schema.sql. Absent → every vote stays local.
 */
const community = {
  url: httpsEndpoint(process.env.CS3_COMMUNITY_URL),
  key: /^[\w.-]{20,400}$/.test(process.env.CS3_COMMUNITY_KEY ?? '') ? process.env.CS3_COMMUNITY_KEY : '',
};

const telemetrySourceMaps = process.env.CS3_SENTRY_SOURCEMAPS === '1' ? 'hidden' as const : false;

/**
 * Main-process externals.
 *
 * Everything in `dependencies` is left as a runtime import rather than bundled.
 * This is not just a size optimisation — it is required for correctness:
 *
 *  - `webtorrent` depends on **native** modules (`node-datachannel`, `utp-native`).
 *    Bundling them rewrites the module's internal relative path to its `.node`
 *    binary, which then resolves against `dist-electron/` and fails at load with
 *    `Cannot find module '../../../build/Release/node_datachannel.node'`.
 *  - A `.node` binary cannot be represented in a JS bundle at all, so the only
 *    correct treatment is to leave the requiring package external and let Node
 *    resolve it from `node_modules` at runtime.
 *
 * Node builtins are listed in both bare (`fs`) and prefixed (`node:fs`) form
 * because dependencies use both spellings.
 */
const nodeBuiltins = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

const runtimeDependencies = Object.keys(pkg.dependencies ?? {});

const mainProcessExternals = [
  'electron',
  ...nodeBuiltins,
  ...runtimeDependencies,
  ...Object.keys(pkg.optionalDependencies),
];

export default defineConfig({
  plugins: [
    // Development only: stamps JSX with its source location for the UI
    // inspector. Before `react()`, which must see the stamped source.
    sourceLocator(),
    react(),
    electron([
      {
        // Main-process entry point
        entry: 'electron/main.ts',
        async onstart(options) {
          if (electronProcess) {
            electronProcess.kill();
            electronProcess = null;
          }
          // `spawn UNKNOWN` (errno -4094) is a known flaky Windows failure: it
          // happens when the OS/antivirus has electron.exe locked for scanning
          // at the exact moment child_process.spawn() opens it. It is transient,
          // not a real problem with the binary, so retry a few times before
          // falling back to a shell-mediated spawn.
          const maxAttempts = 3;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              await options.startup();
              restartWhenAsked(() => options.startup());
              return;
            } catch (err) {
              console.warn(
                `[vite-plugin-electron] startup attempt ${attempt}/${maxAttempts} failed: ${(err as Error).message}`,
              );
              if (attempt === maxAttempts) {
                console.warn('[vite-plugin-electron] falling back to shell spawn...');
                electronProcess = spawn(electronBin as unknown as string, ['.'], {
                  stdio: 'inherit',
                  shell: true,
                });
              } else {
                await new Promise((resolve) => setTimeout(resolve, 300));
              }
            }
          }
        },
        vite: {
          define: { __CS3_TELEMETRY__: JSON.stringify(telemetry), __CS3_COMMUNITY__: JSON.stringify(community) },
          build: {
            outDir: 'dist-electron',
            sourcemap: telemetrySourceMaps,
            rollupOptions: {
              external: [...mainProcessExternals, '@sentry/electron/main'],
            },
          },
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart(options) {
          options.reload();
        },
        vite: {
          build: {
            outDir: 'dist-electron',
            sourcemap: telemetrySourceMaps,
            /*
             * CommonJS, as `preload.cjs`: the window runs sandboxed (audit
             * SEC-01), and a sandboxed preload cannot be an ES module. Set on
             * `lib`, because the plugin derives the format from
             * `"type": "module"` there and overrides `output.format`.
             */
            lib: { entry: 'electron/preload.ts', formats: ['cjs'], fileName: () => 'preload.cjs' },
            rollupOptions: {
              // The preload script is pure IPC plumbing and imports nothing
              // beyond electron itself, but keep builtins external for safety.
              external: ['electron', ...nodeBuiltins],
            },
          },
        },
      },
    ]),
    renderer(),
  ],
  build: {
    sourcemap: telemetrySourceMaps,
    rollupOptions: {
      // The second page is the protected player's, shown in WebView2.
      input: ['index.html', 'protected-player.html'],
      output: {
        /**
         * Three libraries that are large, stable, and wanted at different times.
         *
         * Without this they land in whichever route chunk happens to import
         * them first, and the route splitting in `App.tsx` then drags them in
         * behind an unrelated screen. Named explicitly so each is fetched when
         * the feature that needs it opens:
         *
         *  - `react` is on the first paint, so it is its own chunk purely to
         *    stay cached across builds of the app's own code.
         *  - `shaka-player` and `hls.js` belong to playback. They are only
         *    reached from the player and the trailer popup, both of which are
         *    lazy — so keeping them apart keeps the home screen free of them.
         */
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/]shaka-player[\\/]/.test(id)) return 'shaka';
          if (/[\\/]node_modules[\\/]hls\.js[\\/]/.test(id)) return 'hls';
          if (/[\\/]node_modules[\\/]react(-dom)?[\\/]/.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    watch: {
      // The dev server watches this directory recursively, and on Windows that
      // means holding an open directory handle on anything that appears under
      // it. electron-builder extracts Electron into release/win-unpacked.tmp
      // and renames it into place — a rename Windows refuses while a handle is
      // open, so a packaging run started with `bun run dev` still running dies
      // with `EPERM ... rename win-unpacked.tmp -> win-unpacked`. That names a
      // permission it does have, and says nothing about the watcher that is
      // actually holding it. Nothing in these directories is source anyway.
      ignored: ['**/release/**', '**/media-runtime/**', '**/dist-electron/**'],
    },
  },
});
