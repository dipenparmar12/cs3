/**
 * Issue #80: the provider the viewer opened a title from gets the first
 * attempt, and the default search order is the configured one.
 *
 *   node --experimental-strip-types electron/selectedProvider.test.mts
 *
 * The pure parts (walk plan, stale order, source groups) are tested beside
 * their modules. `contentService.ts`, `playbackSession.ts` and `main.ts` use
 * imports that Node's type stripping cannot load, so their wiring is checked
 * here from the source text, as `discoveryMode.test.mts` does.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const content = read('./contentService.ts');
const session = read('./playbackSession.ts');
const plugins = read('./pluginManager.ts');
const main = read('./main.ts');

const tests: Array<[string, () => void]> = [
  ['discovery hands the opened provider to the walk plan', () => {
    assert.match(content, /planSourceDiscovery\(\{\s*ranked, played, routes, answers, selected: selectedProvider,/);
    // Only a provider still enabled and in scope counts.
    assert.match(content, /const selectedProvider = origin && !request\.onlyOrigin && \(await providers\(\)\)\.includes\(origin\)/);
  }],
  ['cached sources from other providers do not stand in for the opened one', () => {
    assert.match(content, /const askSelectedFirst = Boolean\(selectedProvider\) && requestedScope === 'origin' &&\s*!sources\.some\(fromSelected\) && \(!prior \|\| prior\.outcome === 'sources'\)/);
    assert.match(content, /if \(sources\.length && !askSelectedFirst\) \{/);
    // Its own cached sources lead the list, without being marked as played.
    assert.match(content, /const lead = \(source: TorrentResult\) => \(fromSelected\(source\) \? 3 : 0\) \+ proven\(source\);/);
    assert.match(content, /sources\.sort\(\(a, b\) => lead\(b\) - lead\(a\)\);/);
    assert.match(content, /proven\(source\) > 0 \? \{ \.\.\.source, lifecycle: 'previously-played'/);
  }],
  ['cached rows are listed while the opened provider is asked, and never started from', () => {
    // dpn, Dec 19: a Ready title's source list opened empty and searching.
    assert.match(content, /if \(sources\.length && \(askSelectedFirst \|\| unfinished\)\) \{[\s\S]{0,700}?results: sources,[\s\S]{0,200}?provisional: askSelectedFirst,/);
    assert.match(session, /if \(options\.autoStartWhenDone && !session\.started && !progress\.provisional\) \{/);
  }],
  ['the card\'s Ready mark and the cache answer use one rule', () => {
    assert.match(content, /const sources = servableRows\(buckets, this\.cacheServeContext\(base, eligible, eligibleIndexers, permitted\)\);/);
    assert.match(content, /return cacheReadiness\(buckets, this\.cacheServeContext\(base, providers, indexers, permitted\)\);/);
    assert.match(main, /sourceReadinessBatch: \(\) => contentService\.readinessPeeker\(\),/);
  }],
  ['expired links are refreshed from the opened provider first', () => {
    assert.match(content, /orderStaleProviders\(\[\.\.\.names\], lastPlayed\?\.provider, selectedProvider\)/);
  }],
  ['the playback walk tries the opened provider\'s sources first', () => {
    assert.match(session, /const leadOrigin = selectedProviderOf\(session\.request\.mediaUrl\);/);
    assert.match(session, /nextCandidateSources\(session\.sources, session\.unplayable, afterInfoHash, \{ \.\.\.options, leadOrigin \}\)/);
  }],
  ['the configured order is not reshuffled unless the viewer turned on scored ranking', () => {
    assert.match(content, /if \(work\.type && this\.plugins\.isSearchOrderScored\(\)\) \{/);
    assert.match(plugins, /private searchOrderScored: \(\) => boolean = \(\) => false;/);
    assert.match(main, /pluginManager\.setSearchOrderScored\(\(\) => \{\s*const settings = providerAnalytics\.getSettings\(\);\s*return settings\.enabled && settings\.applyToRanking;/);
  }],
];

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${err instanceof Error ? err.message : String(err)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
