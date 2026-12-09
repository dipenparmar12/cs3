/**
 * How the extension runtime is started: inside an operating-system sandbox,
 * or not.
 *
 * Extensions are third-party code from repositories nobody here reviews. The
 * class loader keeps them out of the sidecar's internals and nothing else
 * (`PluginClassLoader.java`): without an OS sandbox an extension can read every
 * file the user can (the datastore with viewing history, PIN hashes and server
 * keys included), start programs and reach the local network.
 *
 * On Windows the runtime runs in an AppContainer (`sidecar/sandbox/
 * Cs3Sandbox.cs`). It may read only the Java runtime, the sidecar, the provider
 * runtime and the installed archives, and write only its translation cache,
 * plugin data and temp folder. A job object stops it starting other programs,
 * touching the clipboard or other windows, and ends it with the app. Network:
 * the internet capability only, so devices on a network Windows treats as
 * private are out of reach; Windows still lets it reach this computer's own
 * services (measured 2026-12-09), which is why the app's local servers each
 * require a secret.
 *
 * Fails closed: on Windows, a missing or failing launcher stops extensions
 * with a reason rather than running them unconfined. Only the viewer's own
 * switch (Settings) runs them without it. Other systems have no sandbox yet,
 * and the status says so.
 *
 * Pure, tested (`extensionSandbox.test.mts`).
 */

export const SANDBOX_LAUNCHER = 'cs3-sandbox.exe';
/** The AppContainer's name; its SID is derived from it, so it never changes. */
export const SANDBOX_CONTAINER = 'CloudStream3.Extensions';
/** First word of every line the launcher writes about its own failure. */
export const SANDBOX_FAILURE_PREFIX = 'cs3-sandbox: ';

export type SandboxState = 'on' | 'off' | 'unavailable';

export interface SandboxStatus {
  state: SandboxState;
  /** One sentence for the viewer. */
  detail: string;
  /** What the sandbox, or its absence, still allows. */
  limits: string[];
}

export interface SandboxInput {
  platform: string;
  /** The viewer turned the sandbox off. */
  turnedOff: boolean;
  packaged: boolean;
  launcher: string;
  launcherExists: boolean;
  java: string;
  javaArgs: string[];
  /** Folders the runtime may read. */
  read: string[];
  /** Folders the runtime may read and write. */
  write: string[];
}

export type SandboxPlan =
  | { ok: true; command: string; args: string[]; status: SandboxStatus }
  | { ok: false; reason: string };

const UNCONFINED_LIMITS = [
  'They can read and change any file your account can, including this app’s own data.',
  'They can start other programs and reach devices on your local network.',
];

export function planSandbox(input: SandboxInput): SandboxPlan {
  const unconfined = (status: SandboxStatus): SandboxPlan => ({
    ok: true,
    command: input.java,
    args: input.javaArgs,
    status,
  });

  if (input.platform !== 'win32') {
    return unconfined({
      state: 'unavailable',
      detail: 'Extensions are not sandboxed on this system yet.',
      limits: UNCONFINED_LIMITS,
    });
  }
  if (input.turnedOff) {
    return unconfined({
      state: 'off',
      detail: 'You turned off the extension sandbox.',
      limits: UNCONFINED_LIMITS,
    });
  }
  if (!input.launcherExists) {
    return {
      ok: false,
      reason:
        `Extensions are stopped because their sandbox (${SANDBOX_LAUNCHER}) is missing. ` +
        (input.packaged
          ? 'Reinstall the app to restore it.'
          : 'Run `bun run setup` in desktop/ to build it.') +
        ' Settings → Privacy & safety can also run them without the sandbox.',
    };
  }

  const grants = [
    ...input.read.flatMap((dir) => ['--read', dir]),
    ...input.write.flatMap((dir) => ['--write', dir]),
  ];
  return {
    ok: true,
    command: input.launcher,
    args: ['--name', SANDBOX_CONTAINER, ...grants, '--', input.java, ...input.javaArgs],
    status: {
      state: 'on',
      detail:
        'Extensions run in a sandbox: they can reach the internet, but not your files, other programs or the clipboard.',
      limits: [
        'Windows still lets them reach services running on this computer, and devices on networks it treats as public.',
      ],
    },
  };
}

/** The launcher's own reason when it could not start the runtime, else null. */
export function sandboxFailure(stderrLine: string): string | null {
  return stderrLine.startsWith(SANDBOX_FAILURE_PREFIX)
    ? stderrLine.slice(SANDBOX_FAILURE_PREFIX.length).trim()
    : null;
}
