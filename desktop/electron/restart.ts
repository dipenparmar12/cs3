/**
 * Starting the app again, for each way it can have been started.
 */

/**
 * What a development build exits with to be started again by the dev server
 * (`vite.config.ts`). `app.relaunch` cannot be used there: the dev server ends
 * when its app does, and the new one would find no page to show.
 */
export const RESTART_EXIT_CODE = 75;

export interface RelaunchOptions {
  args: string[];
  execPath?: string;
}

/**
 * The portable build and the AppImage run from a folder that is unpacked for
 * one run and gone after it; both say in the environment which file the viewer
 * started. Only switches are passed on: a film or a link the app was opened
 * with has been dealt with.
 */
export function relaunchOptions(env: NodeJS.ProcessEnv, argv: string[]): RelaunchOptions {
  const execPath = env.PORTABLE_EXECUTABLE_FILE || env.APPIMAGE;
  return { args: argv.slice(1).filter((arg) => arg.startsWith('--')), ...(execPath ? { execPath } : {}) };
}
