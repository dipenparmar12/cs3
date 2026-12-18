/**
 * What the renderer passes on about an uncaught failure: its stack frames and
 * the error's class name, never its message (the main process strips the
 * stack down to app frames before anything leaves the machine).
 *
 * The error event's own location is added as a last frame, because an Error
 * raised by Chromium or Electron often has no frame from the app's bundles,
 * and without one Sentry gets an event with no stack at all.
 */
export function rendererFailure(
  thrown: unknown,
  at?: { filename?: string; lineno?: number; colno?: number },
): { stack?: string; errorName: string } {
  const own = errorLike(thrown) ? thrown.stack.slice(0, 11_800) : undefined;
  const location = at?.filename ? `    at ${at.filename}:${at.lineno ?? 0}:${at.colno ?? 0}` : undefined;
  const stack = [own, location].filter(Boolean).join('\n') || undefined;
  return { stack, errorName: className(thrown) };
}

function errorLike(value: unknown): value is { name?: unknown; stack: string } {
  return typeof value === 'object' && value !== null && typeof (value as { stack?: unknown }).stack === 'string';
}

function className(thrown: unknown): string {
  if (thrown === null || thrown === undefined) return 'NoError';
  if (typeof thrown !== 'object') return `Thrown${(typeof thrown)[0].toUpperCase()}${(typeof thrown).slice(1)}`;
  const name = (thrown as { name?: unknown }).name;
  // Built-in and DOM error names only; anything else could be text someone chose.
  return typeof name === 'string' && /^[A-Z][A-Za-z0-9]{0,40}(?:Error|Exception)$/.test(name) ? name : 'Error';
}
