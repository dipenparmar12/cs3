import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  affectedByRemoval,
  matchRepository,
  normaliseSelection,
  planRegionalSetup,
  planRegionReset,
  languageCodes,
  normaliseLanguage,
  rankedLanguages,
  regionalLanguages,
  repositoryRegions,
  liveCountries,
  liveLanguages,
  suggestRegions,
  wantedLanguages,
  type RegionalRepository,
} from './regions.ts';

/**
 * PRD-54. Both failure directions are quiet: a viewer handed another
 * region's scrapers reads it as the app finding the wrong films, and one
 * denied their own region's reads it as the app having nothing.
 */

const repo = (name: string, over: Partial<RegionalRepository> = {}): RegionalRepository => ({
  rawRepoUrl: `https://example.test/${name}/repo.json`,
  name,
  language: 'English',
  verified: true,
  ...over,
});

const global = repo('global', { regions: ['*'], bundled: true });
const globalUnbundled = repo('community', { regions: ['*'] });
const indian = repo('netmirror', { regions: ['IN'], language: 'Hindi / English' });
const indonesian = repo('indostream', { regions: ['SEA'], language: 'Indonesian (ID)' });
const both = repo('csx', { regions: ['*', 'IN'], bundled: true });
const adult = repo('adult', { regions: ['*'], adult: true });
const dead = repo('dead', { regions: ['IN'], verified: false });
const catalogue = [global, globalUnbundled, indian, indonesian, both, adult, dead];

const names = (plan: { repo: RegionalRepository }[]) => plan.map((entry) => entry.repo.name);
/** What the plan installs from — the old meaning of "in the plan" before every repository was added. */
const installs = (plan: { repo: RegionalRepository; install: boolean }[]) =>
  names(plan.filter((entry) => entry.install));

test('India + Global installs from Indian and global repositories, not Indonesian ones', () => {
  const plan = planRegionalSetup(catalogue, ['IN', 'GLOBAL'], { adultAllowed: false });
  assert.deepEqual(installs(plan), ['netmirror', 'csx', 'global', 'community']);
  const indo = plan.find((entry) => entry.repo.name === 'indostream');
  assert.equal(indo?.reason, 'available', 'added, so it is one click away');
  assert.equal(indo?.install, false);
});

test('every verified repository is added; dead and adult ones are not', () => {
  const plan = planRegionalSetup(catalogue, ['GLOBAL'], { adultAllowed: false });
  assert.deepEqual(names(plan).sort(), ['community', 'csx', 'global', 'indostream', 'netmirror']);
});

test('the viewer’s own region’s repositories come first', () => {
  const plan = planRegionalSetup(catalogue, ['IN', 'GLOBAL'], { adultAllowed: false });
  assert.deepEqual(names(plan).slice(0, 2), ['netmirror', 'csx']);
});

test('a region-matched repository installs in any language; a global one is language-filtered', () => {
  const plan = planRegionalSetup(catalogue, ['IN', 'GLOBAL'], { adultAllowed: false });
  const byName = Object.fromEntries(plan.map((entry) => [entry.repo.name, entry]));
  assert.equal(byName.netmirror.install, true);
  assert.equal(byName.netmirror.languages, null);
  assert.equal(byName.csx.languages, null, 'reached through India, so not filtered');
  assert.equal(byName.global.install, true);
  assert.ok(byName.global.languages?.includes('hi') && byName.global.languages.includes('en'));
  assert.ok(!byName.global.languages?.includes('id'));
});

test('an unbundled global repository gives a Global viewer nothing installed', () => {
  const plan = planRegionalSetup(catalogue, ['GLOBAL'], { adultAllowed: false });
  assert.equal(plan.find((entry) => entry.repo.name === 'community')?.install, false);
});

test('an unbundled global repository gives an Indian viewer its Indian-language extensions only', () => {
  const entry = planRegionalSetup(catalogue, ['IN', 'GLOBAL'], { adultAllowed: false }).find(
    (candidate) => candidate.repo.name === 'community'
  );
  assert.equal(entry?.install, true);
  assert.equal(entry?.strict, true, 'only extensions that declare one of them');
  assert.ok(entry?.languages?.includes('ta') && entry.languages.includes('gu') && entry.languages.includes('bn'));
  assert.ok(!entry?.languages?.includes('en'), 'its English extensions stay one click away');
});

test('India alone takes only the Indian-language extensions of global repositories', () => {
  const plan = planRegionalSetup(catalogue, ['IN'], { adultAllowed: false });
  assert.deepEqual(installs(plan), ['netmirror', 'csx', 'global', 'community']);
  for (const name of ['global', 'community']) {
    const entry = plan.find((candidate) => candidate.repo.name === name);
    assert.equal(entry?.strict, true, name);
    assert.ok(!entry?.languages?.includes('en'), `${name}: no English without Global`);
  }
});

test('All regions installs from everything matched, in any language', () => {
  const plan = planRegionalSetup(catalogue, ['ALL'], { adultAllowed: false });
  assert.deepEqual(installs(plan), ['netmirror', 'indostream', 'csx', 'global']);
  assert.equal(wantedLanguages(['ALL']), null);
  assert.equal(plan.find((entry) => entry.repo.name === 'global')?.languages, null);
});

test('adult repositories appear only when allowed, and are never installed from', () => {
  assert.ok(!names(planRegionalSetup(catalogue, ['ALL'], { adultAllowed: false })).includes('adult'));
  const entry = planRegionalSetup(catalogue, ['GLOBAL'], { adultAllowed: true }).find(
    (candidate) => candidate.repo.name === 'adult'
  );
  assert.equal(entry?.install, false);
});

test('already-installed repositories are skipped, so a manual choice is never redone', () => {
  const plan = planRegionalSetup(catalogue, ['IN'], {
    adultAllowed: false,
    skip: new Set([indian.rawRepoUrl]),
  });
  assert.ok(!names(plan).includes('netmirror'));
  assert.deepEqual(installs(plan), ['csx', 'global', 'community']);
});

test('regions are derived from the language text when not declared', () => {
  assert.deepEqual(repositoryRegions({ language: 'Multilingual' }), ['*']);
  assert.deepEqual(repositoryRegions({ language: 'English' }), ['*']);
  assert.deepEqual(repositoryRegions({ language: 'German (DE)' }), ['EU']);
  assert.deepEqual(repositoryRegions({ language: 'Indonesian (ID)' }), ['SEA']);
  assert.ok(repositoryRegions({ language: 'Hindi / English' }).includes('IN'));
  assert.ok(!repositoryRegions({ language: 'Malayalam' }).includes('SEA'), 'Malayalam is not Malay');
  assert.ok(repositoryRegions({ language: 'Arabic (AR)' }).includes('ME'));
  assert.deepEqual(repositoryRegions({ language: 'Klingon', regions: ['KR'] }), ['KR'], 'declared wins');
});

test('removal names only repositories no remaining region covers', () => {
  const affected = affectedByRemoval([global, indian, both, indonesian], ['IN', 'GLOBAL', 'SEA'], ['GLOBAL']);
  assert.deepEqual(names(affected.map((r) => ({ repo: r }))), ['netmirror', 'indostream']);
  assert.equal(matchRepository(both, ['GLOBAL']), 'global', 'csx is still covered by Global');
});

test('the locale suggests a starting selection', () => {
  assert.deepEqual(suggestRegions('en-IN'), ['IN', 'GLOBAL']);
  assert.deepEqual(suggestRegions('id-ID'), ['SEA', 'GLOBAL']);
  assert.deepEqual(suggestRegions('en-US'), ['GLOBAL']);
  assert.deepEqual(suggestRegions('de'), ['EU', 'GLOBAL']);
  assert.deepEqual(suggestRegions(undefined), ['GLOBAL']);
});

test('a stored selection is normalised against the region table', () => {
  assert.deepEqual(normaliseSelection(['in', 'GLOBAL', 'IN', 'mars']), ['IN', 'GLOBAL']);
});

test('cross-region searches other regions’ repositories for the selection’s languages only', () => {
  const german = repo('german', { regions: ['EU'], language: 'German (DE)', bundled: true });
  const plan = planRegionalSetup([global, german, adult], ['GLOBAL'], { adultAllowed: true, crossRegion: true });
  const entry = plan.find((candidate) => candidate.repo.name === 'german');
  assert.equal(entry?.reason, 'language');
  assert.equal(entry?.install, true);
  assert.deepEqual(entry?.languages, ['en']);
  assert.ok(!plan.some((c) => c.repo.name === 'adult' && c.reason === 'language'), 'never through the back door');
  assert.equal(
    planRegionalSetup([german], ['GLOBAL'], { adultAllowed: false })[0]?.install,
    false,
    'off means added, not installed from'
  );
  assert.ok(!planRegionalSetup([german], ['ALL'], { adultAllowed: false, crossRegion: true }).some(
    (c) => c.reason === 'language'
  ));
});

test('multi-region repo only installs and enables selected region languages (e.g. Hindi/English, not Spanish)', () => {
  const abcRepo = repo('abc-multi', {
    regions: ['IN', 'GLOBAL', 'LATAM'],
    language: 'Hindi / English / Spanish',
    bundled: true,
  });
  const setupPlan = planRegionalSetup([abcRepo], ['IN', 'GLOBAL'], { adultAllowed: false });
  assert.equal(setupPlan.length, 1);
  assert.ok(setupPlan[0].languages?.includes('hi'));
  assert.ok(setupPlan[0].languages?.includes('en'));
  assert.ok(!setupPlan[0].languages?.includes('es'));

  const reset = planRegionReset(
    [
      {
        id: 'abc-repo',
        url: 'https://example.test/abc/repo.json',
        language: 'Hindi / English / Spanish',
        extensions: [
          {
            internalName: 'hi_ext',
            language: 'hi',
            providers: [{ name: 'HindiFlix', lang: 'hi' }],
          },
          {
            internalName: 'en_ext',
            language: 'en',
            providers: [{ name: 'EnglishBox', lang: 'en' }],
          },
          {
            internalName: 'es_ext',
            language: 'es',
            providers: [{ name: 'PelisPlus', lang: 'es' }],
          },
          {
            internalName: 'mixed_ext',
            providers: [
              { name: 'MixedHindi', lang: 'hi' },
              { name: 'MixedSpanish', lang: 'es' },
            ],
          },
        ],
      },
      {
        id: 'es-only-repo',
        url: 'https://example.test/es/repo.json',
        language: 'Spanish',
        extensions: [
          {
            internalName: 'latino_ext',
            language: 'es',
            providers: [{ name: 'LatinoTV', lang: 'es' }],
          },
        ],
      },
    ],
    ['IN', 'GLOBAL'],
    true
  );

  assert.deepEqual(reset.enableRepositories, ['abc-repo', 'es-only-repo'], 'availability is not activation');
  assert.deepEqual(reset.disableRepositories, []);
  assert.deepEqual(reset.enableExtensions, ['hi_ext', 'en_ext', 'mixed_ext']);
  assert.deepEqual(reset.disableExtensions, ['es_ext', 'latino_ext']);
  assert.deepEqual(reset.enableProviders, ['HindiFlix', 'EnglishBox', 'MixedHindi']);
  assert.deepEqual(reset.disableProviders, ['PelisPlus', 'MixedSpanish', 'LatinoTV']);
});

test('India ranks its own languages before English', () => {
  const ranked = rankedLanguages(['IN', 'GLOBAL']) ?? [];
  assert.equal(ranked[ranked.length - 1], 'en');
  assert.deepEqual(ranked.slice(0, 3), ['hi', 'ta', 'te']);
  for (const code of ['hi', 'gu', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'pa']) assert.ok(ranked.includes(code), code);
  assert.deepEqual(regionalLanguages(['GLOBAL']), []);
  assert.deepEqual(regionalLanguages(['NA', 'GLOBAL']), [], 'North America is the global English catalogue');
  assert.equal(rankedLanguages(['ALL']), null);
});

test('maintainers’ spellings read as one language', () => {
  assert.equal(normaliseLanguage('hi'), 'hi');
  assert.equal(normaliseLanguage('hi-IN'), 'hi');
  assert.equal(normaliseLanguage('Hindi'), 'hi');
  assert.equal(normaliseLanguage('Gujarati'), 'gu');
  assert.equal(normaliseLanguage('pt-br'), 'pt');
  assert.equal(normaliseLanguage('mx'), 'es');
  assert.equal(normaliseLanguage('jp'), 'ja');
  assert.equal(normaliseLanguage('fil'), 'tl');
  assert.equal(normaliseLanguage('uk'), 'en', 'the UK repositories’ tag');
  assert.equal(normaliseLanguage('Ukrainian'), 'uk-ua');
  assert.equal(normaliseLanguage('German (DE)'), 'de');
  assert.equal(normaliseLanguage('all'), null);
  assert.equal(normaliseLanguage(''), null);
  assert.equal(normaliseLanguage(undefined), null);
  assert.deepEqual(languageCodes('Hindi / English'), ['hi', 'en']);
  assert.equal(languageCodes('Multilingual'), null);
});

test('a reset leaves video-platform extensions and providers to the viewer', () => {
  const reset = planRegionReset(
    [
      {
        id: 'mixed',
        url: 'https://example.test/mixed/repo.json',
        language: 'Multilingual',
        extensions: [
          { internalName: 'YoutubeProvider', name: 'YouTube', providers: [{ name: 'YoutubePlaylists' }] },
          {
            internalName: 'TurkPack',
            language: 'tr',
            providers: [
              { name: 'DiziBox', lang: 'tr' },
              { name: 'YouTube', lang: 'tr' },
            ],
          },
          { internalName: 'Hindi', language: 'hi', providers: [{ name: 'HindiBox', lang: 'hi' }] },
        ],
      },
    ],
    ['IN', 'GLOBAL'],
    false
  );
  const touched = [
    ...reset.enableExtensions,
    ...reset.disableExtensions,
    ...reset.enableProviders,
    ...reset.disableProviders,
  ];
  assert.ok(!touched.includes('YoutubeProvider'));
  assert.ok(!touched.includes('YoutubePlaylists'));
  assert.ok(!touched.includes('YouTube'));
  assert.deepEqual(reset.enableProviders, ['HindiBox']);
  assert.deepEqual(reset.disableProviders, ['DiziBox']);
});

test('channels open on the region chosen, not on the computer’s country', () => {
  assert.deepEqual(liveCountries(['IN', 'GLOBAL'], 'US'), ['IN'], 'an English (United States) computer in India');
  assert.deepEqual(liveCountries(['IN', 'GLOBAL'], 'IN'), ['IN']);
  assert.deepEqual(liveCountries(['IN'], 'PK'), ['PK'], 'offered that region for its country');
  assert.deepEqual(liveCountries(['EU'], 'DE'), ['DE']);
  assert.ok(liveCountries(['EU'], 'IN').length > 30);
  assert.deepEqual(liveCountries(['IN', 'JP'], 'JP'), ['IN', 'JP']);
});

test('a selection that names no country leaves the computer’s', () => {
  assert.deepEqual(liveCountries(['GLOBAL'], 'gb'), ['GB']);
  assert.deepEqual(liveCountries(['ALL'], 'GB'), ['GB']);
  assert.deepEqual(liveCountries([], ''), []);
});

test('the languages of the channels follow the regions, else the computer', () => {
  assert.ok(liveLanguages(['IN', 'GLOBAL'], 'en-US').includes('Hindi'));
  assert.ok(!liveLanguages(['IN', 'GLOBAL'], 'en-US').includes('English'));
  assert.ok(liveLanguages(['EU'], 'de').includes('Ukrainian'));
  assert.deepEqual(liveLanguages(['GLOBAL'], 'de-AT'), ['German']);
  assert.deepEqual(liveLanguages([], ''), []);
});
