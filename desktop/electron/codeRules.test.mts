/**
 * Rules from AGENTS.md §12 that can be checked by reading the source.
 *
 *   node --experimental-strip-types electron/codeRules.test.mts
 *
 * Both were cleaned up once and grew back, because nothing failed when they
 * returned (audit 2026-12, root cause 2). A rule a test can read is a rule a
 * test should hold.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(desktop, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sources(rel));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(rel);
  }
  return out;
}

const read = (rel: string) => fs.readFileSync(path.join(desktop, rel), 'utf8');

test('no error is described by its message alone (use describeError)', () => {
  // `x instanceof Error ? x.message : String(x)` drops `error.cause`, where Node
  // keeps the real network reason, and prints "fetch failed" (AUDIT-0006).
  const idiom = /instanceof Error \? ([\w.]+)\.message : String\(\1\)/;
  const found = [...sources('electron'), ...sources('src')]
    .filter((file) => !file.endsWith(path.join('utils', 'errors.ts')))
    .filter((file) => idiom.test(read(file)));
  assert.deepEqual(found, [], `use describeError (src/utils/errors.ts) in: ${found.join(', ')}`);
});

test('the CloudStream window is never put above other apps', () => {
  // Pinned, it covered whatever the viewer switched to; only the small player may float.
  // Raised and lowered in the same tick is not a pin: Windows needs that to redraw a fullscreen window over the taskbar.
  const pulse = /mainWindow\.setAlwaysOnTop\(true, 'screen-saver'\);\s*mainWindow\.setAlwaysOnTop\(false\);/g;
  const found = [...sources('electron'), ...sources('src')].filter((file) => /mainWindow\??\.setAlwaysOnTop/.test(read(file).replace(pulse, '')));
  assert.deepEqual(found, []);
  assert.doesNotMatch(read(path.join('electron', 'main.ts')).match(/mainWindow = new BrowserWindow\(\{[\s\S]*?\n {2}\}\)/)?.[0] ?? assert.fail('main window not found'), /alwaysOnTop/);
});

/**
 * Raw `<button>` elements outside the shared controls (AUDIT-0008). Files are
 * migrated to `src/components/ui` as they are changed; this stops the count
 * growing meanwhile. Lower it when a migration brings it down.
 */
const RAW_BUTTON_CEILING = 619;

test('raw <button> elements do not grow (use Button from src/components/ui)', () => {
  const ui = path.join('src', 'components', 'ui');
  const count = sources('src')
    .filter((file) => file.endsWith('.tsx') && !file.startsWith(ui))
    .reduce((sum, file) => sum + (read(file).match(/<button\b/g)?.length ?? 0), 0);
  assert.ok(count <= RAW_BUTTON_CEILING, `${count} raw <button> elements, ceiling ${RAW_BUTTON_CEILING}`);
});

test('a module never keeps the logger that exists while it loads (use scopedLogger)', () => {
  // Modules load before main.ts installs the real one, so everything the home
  // catalogue, discovery and the built-in providers logged was written nowhere.
  const found = sources('electron').filter((file) => /^(?:export )?(?:const|let) \w+ = getLogger\(\)/m.test(read(file)));
  assert.deepEqual(found, []);
});
