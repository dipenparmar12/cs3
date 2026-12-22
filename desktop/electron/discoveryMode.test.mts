/**
 * A play asks every enabled provider unless the viewer chose the ranked walk.
 *
 *   node --experimental-strip-types electron/discoveryMode.test.mts
 *
 * The ranked walk ("Best sources first") was the default: it asks providers in
 * small ranked batches and stops at the first verified source, so a title
 * could end with 10 of 588 providers asked. Every source is the default now,
 * for new installs and for anyone who never changed the setting.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_DISCOVERY_MODE, DISCOVERY_MODE_KEY, discoveryModeOf } from '../src/types/api.ts';

const tests: Array<[string, () => Promise<void> | void]> = [
  ['every provider is the default', () => {
    assert.equal(DEFAULT_DISCOVERY_MODE, 'all');
    assert.equal(DISCOVERY_MODE_KEY, 'cs3_discovery_mode', 'the stored key is unchanged, so a saved choice still counts');
  }],
  ['a setting never touched (absent, empty) searches every provider', () => {
    assert.equal(discoveryModeOf(undefined), 'all');
    assert.equal(discoveryModeOf(null), 'all');
    assert.equal(discoveryModeOf(''), 'all');
  }],
  ['a viewer who chose the ranked walk keeps it; anything unknown does not', () => {
    assert.equal(discoveryModeOf('ranked'), 'ranked');
    assert.equal(discoveryModeOf('all'), 'all');
    assert.equal(discoveryModeOf('best'), 'all');
  }],
  ['the content service and Settings read the shared default, not a literal', () => {
    // contentService.ts cannot load outside the app (extensionless imports), so
    // this reads the source, as ipcSurface.test.mts does for channels.
    const content = readFileSync(new URL('./contentService.ts', import.meta.url), 'utf8');
    assert.match(content, /discoveryModeOf\(this\.settings\.getString\(DISCOVERY_MODE_KEY, DEFAULT_DISCOVERY_MODE/);
    const settings = readFileSync(new URL('../src/components/settings/SourceSearchSettings.tsx', import.meta.url), 'utf8');
    assert.match(settings, /getSetting\(DISCOVERY_MODE_KEY, DEFAULT_DISCOVERY_MODE\)/);
    for (const [name, text] of [['contentService.ts', content], ['SourceSearchSettings.tsx', settings]]) {
      assert.doesNotMatch(text, /'cs3_discovery_mode',\s*'ranked'/, `${name} defaults to the ranked walk again`);
    }
  }],
];

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`  ok   ${name}`); } catch (error) { failed++; console.error(`  FAIL ${name}\n       ${(error as Error).message}`); }
}
console.log(`\n${tests.length - failed} passed${failed ? `, ${failed} failed` : ''}`);
if (failed) process.exit(1);
