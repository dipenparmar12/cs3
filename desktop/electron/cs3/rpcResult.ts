/**
 * What one sidecar call answered, and whether it answered at all.
 *
 * A separate module from `sidecarSupervisor.ts` for `groupingForm`'s reason:
 * that one imports `electron` and spawns a child process, so it cannot be
 * loaded under Node's type stripping — and this is the half worth testing.
 *
 * ## The distinction this exists to keep
 *
 * A failed call is one of two completely different things, and flattening them
 * cost a real defect. Either the runtime **answered and the answer was no**, or
 * the runtime **never answered**: it was not running, it was shut down, it
 * crashed, or it did not reply inside the deadline.
 *
 * `PluginManager.inspect` used to turn every `!ok` reply into a `T4_BLOCKED`
 * tier, which states that an archive cannot be loaded. Two things act on that:
 *
 * - `ExtensionUpdater` reads it through `verifyInstalledPlugin` and **rolls the
 *   update back** — undoing an archive that had already downloaded, verified
 *   its publisher's SHA-256 and been written atomically, and reporting the
 *   extension as broken.
 * - The tier is cached, so the extensions screen shows a working extension as
 *   blocked until something re-inspects it.
 *
 * Neither is hypothetical. A bulk update unloads, translates and reloads each
 * archive in turn against a JVM holding a hundred-plus plugins, and the call
 * deadline is 60 seconds. DROP-34 already said an unreachable runtime is not a
 * verdict; it was only being honoured for a sidecar that had never started.
 */

export interface RpcResult {
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
  errorKind?: string;
  /**
   * How long the call waited for a JVM worker before it started (`RpcLanes`).
   * Absent from a runtime older than the lanes, and from host-made failures.
   */
  queuedMs?: number;
}

/**
 * The kinds set by the *host* when no verdict was ever produced.
 *
 * Every one of these is written by `SidecarSupervisor` itself rather than by
 * the JVM, which is what makes the set closed and knowable: they are the ways
 * the conversation can fail rather than the ways an answer can be negative.
 */
export const TRANSPORT_ERROR_KINDS = new Set([
  'SIDECAR_UNAVAILABLE',
  'SIDECAR_STOPPED',
  'SIDECAR_CRASHED',
  'TIMEOUT',
]);

/** Whether a failed call means "the runtime never answered", not "the answer was no". */
export function isTransportFailure(result: RpcResult): boolean {
  return !result.ok && TRANSPORT_ERROR_KINDS.has(result.errorKind ?? '');
}

/**
 * How long the provider itself took: the call's wall time less the time it
 * queued for a worker. The ranking reads latency as the provider's speed, and a
 * call stuck behind a search fan-out was scoring the provider for the app's own
 * queue.
 */
export function providerLatencyMs(startedAt: number, result: RpcResult, now = Date.now()): number {
  return Math.max(0, now - startedAt - (result.queuedMs ?? 0));
}

/** More crashes than this inside {@link CRASH_WINDOW_MS} and the runtime stays down for the session. */
export const MAX_CRASHES_IN_WINDOW = 3;
export const CRASH_WINDOW_MS = 10 * 60_000;

/**
 * Whether the runtime keeps crashing, so starting it again would only crash it
 * again. A burst, not a lifetime count: one plugin crashing the runtime every
 * few minutes used to reach the old limit of 3 in a long session and left
 * every extension switched off until the app restarted (2026-12-12: an evening
 * of searches returned torrents only).
 */
export function crashedTooOften(crashTimes: readonly number[], now = Date.now()): boolean {
  return crashTimes.filter((t) => now - t < CRASH_WINDOW_MS).length > MAX_CRASHES_IN_WINDOW;
}
