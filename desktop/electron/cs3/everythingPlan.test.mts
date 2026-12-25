/**
 * What "Install everything" would do with each extension.
 *
 *   node --experimental-strip-types --test electron/cs3/everythingPlan.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SitePlugin } from '../../src/types/plugin.ts';
import { isPicked, planEverything, previewOf, type EverythingFacts, type EverythingOptions, type EverythingPlan } from './everythingPlan.ts';
import type { Exclusion } from './exclusions.ts';

const plugin = (internalName: string, patch: Partial<SitePlugin> = {}): SitePlugin =>
  ({ url: `https://h/${internalName}.cs3`, status: 1, version: 1, name: internalName, internalName, language: 'en', tvTypes: ['Movie'], fileSize: 100, ...patch }) as SitePlugin;

const WHY: Record<string, Exclusion> = { Off: 'off', Gone: 'uninstalled', LeftOut: 'left-out', GoneTube: 'uninstalled', Waiting: 'language' };
const facts = (patch: Partial<EverythingFacts> = {}): EverythingFacts => ({
  repositories: [],
  installed: new Map(),
  isRepositoryExcluded: (url) => url === 'https://off',
  exclusionOf: (p) => WHY[p.internalName] ?? null,
  isHeldOff: (p) => p.internalName.endsWith('Tube'),
  isAdult: (p) => p.tvTypes?.includes('NSFW') === true,
  adultAllowed: false,
  isWanted: (p) => p.language === 'en',
  sizeOf: (p) => p.fileSize,
  ...patch,
});
const repo = (repositoryUrl: string, plugins: SitePlugin[], adult = false) => ({ repositoryUrl, adult, plugins });
const french = { language: 'fr' };
const picked = (plan: EverythingPlan, options: EverythingOptions = {}) =>
  plan.entries.filter((entry) => isPicked(entry, options)).map((entry) => entry.plugin.internalName);
const state = (plan: EverythingPlan, name: string) => {
  const entry = plan.entries.find((e) => e.plugin.internalName === name)!;
  return entry.off ? 'off' : entry.switchOn ? 'switched on' : 'on';
};
const BOTH = { includeExcluded: true, includeVideoPlatforms: true };

test('what the viewer excluded and what starts off are two choices, and neither is made for them', () => {
  const plan = planEverything(
    facts({
      repositories: [
        repo('https://a', [plugin('Fine'), plugin('French', french), plugin('Waiting', french), plugin('Off'), plugin('Gone', french), plugin('LeftOut'), plugin('YouTube'), plugin('GoneTube'), plugin('Broken', { status: 0 }), plugin('Mine')]),
        repo('https://off', [plugin('FromOff'), plugin('FromOffFrench', french), plugin('OffTube')]),
      ],
      installed: new Map([['Mine', { plugin: plugin('Mine'), repositoryUrl: 'https://a' }]]),
    })
  );
  const usual = ['Fine', 'French', 'Waiting'];
  assert.deepEqual(picked(plan), usual);
  assert.deepEqual(picked(plan, { includeExcluded: true }), [...usual, 'Off', 'Gone', 'LeftOut', 'FromOff', 'FromOffFrench']);
  assert.deepEqual(picked(plan, { includeVideoPlatforms: true }), [...usual, 'YouTube']);
  assert.deepEqual(picked(plan, BOTH).slice(-2), ['FromOffFrench', 'OffTube'], 'both reasons, both ticks');
  assert.equal(picked(plan, BOTH).length, 11);

  assert.deepEqual(['Fine', 'French', 'Waiting', 'FromOff', 'FromOffFrench'].map((name) => state(plan, name)), ['on', 'off', 'off', 'on', 'off']);
  assert.equal(state(plan, 'Gone'), 'switched on', 'asked for by itself, so its language does not keep it off');
  assert.deepEqual([plan.alreadyInstalled, plan.notWorking], [1, 1]);
});

test('installed ones that are off: by the viewer, by default, or by language', () => {
  const at = (name: string, repositoryUrl = 'https://a', patch: Partial<SitePlugin> = {}) => [name, { plugin: plugin(name, patch), repositoryUrl }] as const;
  const plan = planEverything(
    facts({ installed: new Map([at('Off'), at('YouTube'), at('Waiting'), at('On'), at('InOff', 'https://off'), at('Waiting2', 'https://off'), at('OffAdult', 'https://off', { tvTypes: ['NSFW'] })]) })
  );
  const shown = (options: EverythingOptions) => plan.switchedOff.filter((entry) => isPicked(entry, options)).map((entry) => entry.internalName);
  assert.deepEqual(shown({}), []);
  assert.deepEqual(shown({ includeExcluded: true }), ['Off', 'InOff', 'Waiting2']);
  assert.deepEqual(shown({ includeVideoPlatforms: true }), ['YouTube']);
  assert.deepEqual([plan.languageOff, previewOf(plan).languageOff], [['Waiting'], 1], 'counted by themselves, for their own tick');
});

test('adult extensions follow the adult setting, whatever is ticked', () => {
  const lists = { repositories: [repo('https://a', [plugin('Adult', { tvTypes: ['NSFW'] })]), repo('https://x', [plugin('Unmarked')], true)] };
  const off = planEverything(facts(lists));
  assert.deepEqual(picked(off, BOTH), []);
  assert.equal(off.adultHidden, 2, 'an adult repository counts even when its extensions do not say so');
  const on = planEverything(facts({ ...lists, adultAllowed: true }));
  assert.deepEqual(on.entries.map((e) => [e.plugin.internalName, e.adult]), [['Adult', true], ['Unmarked', true]]);
});

test('a copy in a repository that was kept wins, and so does one that works', () => {
  const kept = planEverything(facts({ repositories: [repo('https://off', [plugin('Shared')]), repo('https://a', [plugin('Shared')])] }));
  assert.deepEqual(kept.entries.map((e) => [e.repositoryUrl, e.excluded]), [['https://a', false]]);
  const broken = { status: 0 };
  const works = planEverything(facts({ repositories: [repo('https://a', [plugin('Shared', broken), plugin('Dead', broken)]), repo('https://b', [plugin('Shared'), plugin('Dead', broken)])] }));
  assert.deepEqual([picked(works), works.notWorking], [['Shared'], 1]);
});

test('the newest working copy is the one installed, bar what the viewer turned off', () => {
  const plan = planEverything(
    facts({
      repositories: [
        repo('https://a', [plugin('Shared', { version: 3 })]),
        repo('https://b', [plugin('Shared', { version: 5 })]),
        repo('https://c', [plugin('Shared', { version: 9, status: 0 })]),
        repo('https://off', [plugin('Shared', { version: 8 })]),
      ],
    })
  );
  assert.deepEqual(plan.entries.map((e) => [e.repositoryUrl, e.plugin.version]), [['https://b', 5]]);
});

test('one that failed for good is counted apart, asked with every copy there is', () => {
  const asked: number[] = [];
  const plan = planEverything(
    facts({
      repositories: [repo('https://a', [plugin('Gone'), plugin('Fine')]), repo('https://b', [plugin('Gone', { version: 2 })])],
      hasFailed: (name, copies) => {
        if (name === 'Gone') asked.push(copies.length);
        return name === 'Gone';
      },
    })
  );
  assert.deepEqual([picked(plan), plan.failedBefore, asked], [['Fine'], 1, [2]]);
});

test('the preview adds up by what has to be ticked, sizes included', () => {
  const plan = planEverything(
    facts({
      repositories: [repo('https://a', [plugin('A', { fileSize: 40 }), plugin('B', { fileSize: undefined }), plugin('C', { fileSize: 0 }), plugin('D', french), plugin('Off'), plugin('YouTube')])],
      installed: new Map(['X', 'Y'].map((name) => [name, { plugin: plugin(name), repositoryUrl: 'https://off' }])),
    })
  );
  const preview = previewOf(plan);
  assert.deepEqual(preview.slices, [
    { excluded: false, platform: false, off: false, count: 3, bytes: 40, unsized: 2, adult: 0 },
    { excluded: false, platform: false, off: true, count: 1, bytes: 100, unsized: 0, adult: 0 },
    { excluded: true, platform: false, off: false, count: 1, bytes: 100, unsized: 0, adult: 0 },
    { excluded: false, platform: true, off: false, count: 1, bytes: 100, unsized: 0, adult: 0 },
  ]);
  assert.deepEqual(preview.switchedOff, [{ excluded: true, platform: false, count: 2 }]);
});
