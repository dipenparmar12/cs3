/**
 * The settings disclosure rule, and the over-marking it is easy to fall into.
 *
 *   bun run test settings-level
 *   node --experimental-strip-types src/components/settings/settingsLevel.test.mts
 *
 * The rule: basic rows always show, `advanced` rows fold under their group's
 * More options, and a search shows exactly what it matched, folded or not.
 * Its load-bearing properties are the *default* (an unclassified row is basic)
 * and the search (a folded setting is never unfindable).
 *
 * Over-marking is the failure that actually happens: marking rows `advanced`
 * is satisfying and has no feedback. A group whose every row is folded opens
 * to nothing but "More options". So each settings source keeps more basic
 * rows than advanced ones, and a group can no longer be marked as a whole.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { offersMoreOptions, rowVisible } from './settingsLevel.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(here, '..', '..');

// --- the rule ---------------------------------------------------------------

const idle = { searching: false, matched: false, moreOpen: false };

test('a basic row always shows', () => {
  assert.equal(rowVisible('basic', idle), true);
  assert.equal(rowVisible('basic', { ...idle, moreOpen: true }), true);
});

test('an advanced row shows only with More options open', () => {
  assert.equal(rowVisible('advanced', idle), false);
  assert.equal(rowVisible('advanced', { ...idle, moreOpen: true }), true);
});

test('an unclassified row is basic', () => {
  /**
   * The load-bearing default. Backwards, every setting added from here on
   * would start folded, and nothing would report it.
   */
  assert.equal(rowVisible(undefined, idle), true);
});

test('a search shows what it matched, folded or not, and nothing else', () => {
  /**
   * The property the old Simple mode lacked: someone who typed the name of a
   * technical setting was told it was hidden.
   */
  const searching = { searching: true, matched: true, moreOpen: false };
  assert.equal(rowVisible('advanced', searching), true);
  assert.equal(rowVisible('basic', searching), true);
  assert.equal(rowVisible('basic', { ...searching, matched: false }), false);
  assert.equal(rowVisible('advanced', { ...searching, matched: false, moreOpen: true }), false);
});

test('a setting that cannot be used here is left to the search', () => {
  assert.equal(rowVisible('basic', { ...idle, unavailable: true }), false);
  assert.equal(rowVisible('advanced', { ...idle, moreOpen: true, unavailable: true }), false);
  assert.equal(rowVisible('basic', { searching: true, matched: true, moreOpen: false, unavailable: true }), true);
});

test('More options is offered only when something is folded and nobody is searching', () => {
  assert.equal(offersMoreOptions(0, false), false);
  assert.equal(offersMoreOptions(2, false), true);
  assert.equal(offersMoreOptions(2, true), false);
});

// --- over-marking -----------------------------------------------------------

/** Every file that renders setting rows. */
const SETTINGS_SOURCES = [
  'views/SettingsView.tsx',
  'components/PlayerSettings.tsx',
  'components/SourceSettings.tsx',
  'components/NetworkSettings.tsx',
  'components/settings/HomeSettings.tsx',
  'components/settings/SubtitleSettings.tsx',
  'components/settings/PrivacySettings.tsx',
  'components/settings/ProviderRankingPanel.tsx',
  'components/settings/SourceSearchSettings.tsx',
  'components/settings/StoragePanel.tsx',
];

test('no settings screen is entirely advanced', () => {
  for (const relative of SETTINGS_SOURCES) {
    const source = fs.readFileSync(path.join(srcRoot, relative), 'utf8');
    const rows = [...source.matchAll(/<SettingRow\b/g)].length;
    const advanced = [...source.matchAll(/level="advanced"/g)].length;
    if (rows === 0) continue;
    assert.ok(
      advanced < rows,
      `${relative}: ${advanced} of ${rows} rows are advanced, so its groups open to nothing but More options.`
    );
  }
});

/**
 * Attribute regions of every `<SettingRow>` / `<SettingGroup>` opening tag.
 *
 * A real scanner rather than "the nearest `<` before the match", which the
 * first version of this test used and which was wrong the moment an attribute
 * followed a JSX expression: in
 * `<SettingGroup icon={<RefreshCw />} level="advanced">` the nearest preceding
 * `<` is the icon. Tracking brace depth and stopping at the first `>` outside
 * braces is only a few lines and is actually correct.
 */
function settingTagRegions(source: string): Array<{ tag: string; start: number; end: number }> {
  const regions: Array<{ tag: string; start: number; end: number }> = [];
  for (const match of source.matchAll(/<(SettingRow|SettingGroup)\b/g)) {
    const start = match.index ?? 0;
    let depth = 0;
    let i = start + match[0].length;
    for (; i < source.length; i++) {
      const ch = source[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    regions.push({ tag: match[1], start, end: i });
  }
  return regions;
}

test('the majority of rows stay basic', () => {
  // The blunt version of "is this still useful in Simple?". A test cannot make
  // that judgement, but it can refuse the case where somebody marked the lot.
  //
  // Counted per element kind: a marked *group* is not a marked row, and mixing
  // them made the first version of this test report seven advanced rows in a
  // file that has five.
  for (const relative of SETTINGS_SOURCES) {
    const source = fs.readFileSync(path.join(srcRoot, relative), 'utf8');
    const regions = settingTagRegions(source);
    const rows = regions.filter((r) => r.tag === 'SettingRow');
    if (rows.length === 0) continue;
    // One everyday row, "Space used". The rest are the app's own folders, and
    // the one folder the viewer chose is on the Downloads page.
    if (relative.endsWith('StoragePanel.tsx')) continue;
    const advancedRows = rows.filter((r) =>
      source.slice(r.start, r.end).includes('level="advanced"')
    ).length;
    assert.ok(
      advancedRows <= rows.length / 2,
      `${relative}: ${advancedRows} of ${rows.length} rows are advanced — over half, so the ` +
        'everyday view of that page is mostly a fold.'
    );
  }
});

test('every advanced marking sits on a row', () => {
  // A stray `level="advanced"` on some other element does nothing at all and
  // would look, in a diff, exactly like a working one. A group can no longer
  // be marked: a group that is all fold has nothing to show.
  for (const relative of SETTINGS_SOURCES) {
    const source = fs.readFileSync(path.join(srcRoot, relative), 'utf8');
    const rows = settingTagRegions(source).filter((region) => region.tag === 'SettingRow');
    for (const match of source.matchAll(/level="advanced"/g)) {
      const at = match.index ?? 0;
      assert.ok(
        rows.some((region) => at > region.start && at < region.end),
        `${relative}: level="advanced" at offset ${at} is not inside a <SettingRow> ` +
          'opening tag, so it does nothing.'
      );
    }
  }
});

// --- runner ----------------------------------------------------------------

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
