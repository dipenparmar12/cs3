/**
 * Whether an IPC call came from the app's own page.
 *
 * The preload runs for whatever page a window loads, so every channel trusted
 * any page that got into one of the app's windows. Navigation is refused
 * (`keepOnAppPage` in `main.ts`), but a gap there once gave the floating player
 * window to any dropped link (AUDIT-0033); this is the second wall: a frame
 * that is not the app's page is refused before any handler runs (AUDIT-0034).
 *
 * The app's page is the Vite dev server's origin in development, and
 * `dist/index.html` (inside app.asar when packaged) otherwise. Query and hash
 * are ignored: the floating player is the same page with `?floatingPlayer=1`.
 *
 * Pure, tested (`ipcSender.test.mts`).
 */
export function isAppPage(frameUrl: string | null | undefined, appPage: string, caseInsensitivePaths: boolean): boolean {
  if (!frameUrl) return false;
  try {
    const frame = new URL(frameUrl);
    const app = new URL(appPage);
    if (app.protocol !== 'file:') return frame.origin === app.origin;
    if (frame.protocol !== 'file:' || frame.host !== app.host) return false;
    const a = decodeURIComponent(frame.pathname);
    const b = decodeURIComponent(app.pathname);
    return caseInsensitivePaths ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}
