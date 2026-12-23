/**
 * The app's own main-process classes, under Node.
 *
 * They import Electron, and in places files without an extension, which Node
 * cannot load as they are. Imported first, this stands in for the one and
 * resolves the other, so a test runs the real code rather than reading its text:
 *
 *   import { electron, FakeRuntime } from './testing/mainProcess.mts';
 *   const { ContentService } = await import('./contentService.ts');
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SidecarSupervisor } from '../cs3/sidecarSupervisor.ts';

const userData = mkdtempSync(join(tmpdir(), 'cs3-test-'));
process.on('exit', () => rmSync(userData, { recursive: true, force: true }));

let current = userData;
/**
 * An empty data folder for the services made from here on. For a suite whose
 * tests each start the app: a store writes 250 ms after a change, so on a busy
 * machine one test's settings were on disk in time for the next to read.
 */
export function freshUserData(): string {
  return (current = mkdtempSync(join(userData, 'run-')));
}

/** What the app gets from `electron`. Set what a test needs before importing the class. */
export const electron: { app: unknown; BrowserWindow?: unknown; session?: unknown } = {
  app: { getPath: () => current, getAppPath: () => process.cwd(), getVersion: () => '0.0.0', isPackaged: false },
};
Object.assign(globalThis, { electronStandIn: electron });

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') {
      return {
        url: 'data:text/javascript,export const { app, BrowserWindow, session } = globalThis.electronStandIn;',
        shortCircuit: true,
      };
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const source = new URL(`${specifier.replace(/\.js$/, '')}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(source))) return next(source.href, context);
    }
    return next(specifier, context);
  },
  load: (url, context, next) =>
    next(url, url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context),
});

interface Asked {
  id: string;
  method: string;
  params: Record<string, unknown>;
}

/** The extension runtime, played by the test, in place of the Java process. */
export class FakeRuntime {
  readonly asked: Asked[] = [];
  /** The calls the app told it to stop. */
  readonly stopped: string[] = [];
  private readonly supervisor: SidecarSupervisor;

  /** `answer` gives a call's result, or nothing to leave it open. */
  constructor(supervisor: SidecarSupervisor, answer: (call: Asked) => unknown = () => undefined) {
    this.supervisor = supervisor;
    const write = (line: string) => {
      const frame = JSON.parse(line) as Asked;
      if (frame.method === 'cancel') return void this.stopped.push(String(frame.params.id));
      this.asked.push(frame);
      const result = answer(frame);
      if (result !== undefined) queueMicrotask(() => this.say({ id: frame.id, ok: true, result }));
    };
    // Once stopped it stays stopped: a test never starts the real Java process.
    let running = true;
    const stdin = { write, end: () => { running = false; } };
    Object.assign(supervisor, { runs: 1, proc: { killed: false, stdin, kill: () => {} }, ensureStarted: async () => running });
  }

  say(frame: Record<string, unknown>): void {
    (this.supervisor as unknown as { onFrame(line: string): void }).onFrame(JSON.stringify(frame));
  }
}
