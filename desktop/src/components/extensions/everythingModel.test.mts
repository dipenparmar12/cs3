/**
 *   node --experimental-strip-types --test src/components/extensions/everythingModel.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EverythingPreview, EverythingSlice } from '../../../electron/cs3/everythingPlan.ts';
import { otherLanguages, addedBy, describeAdded, describeDownload, describeEverythingButton, describeLeftOut, sumEverything } from './everythingModel.ts';

const idle = { batch: undefined, failed: 0, unfinished: false, justInstalled: 0 };
const button = (patch: object) => describeEverythingButton({ ...idle, ...patch });

test('the button says where the run is, and one running run comes before anything else', () => {
  assert.equal(button({}).label, 'Install everything');
  const batch = { total: 1050, done: 118, failed: 2, cancelled: 0 };
  const running = button({ batch, failed: 2, unfinished: true });
  assert.deepEqual([running.state, running.label, running.percent], ['installing', 'Installing 121 of 1,050', 11]);
  assert.match(running.title, /^930 extensions to go\. 2 failed so far\./);
  assert.equal(button({ batch: { total: 1, done: 0, failed: 0, cancelled: 0 } }).label, 'Installing…');
});

test('stopped, failed and finished each have their own words', () => {
  const ended = { total: 10, done: 4, failed: 2, cancelled: 4 };
  assert.equal(button({ batch: ended, failed: 2, unfinished: true }).label, 'Continue installing');
  assert.equal(button({ batch: ended, failed: 2 }).label, '2 couldn’t install');
  assert.equal(button({ batch: ended, failed: 2, justInstalled: 4 }).label, '2 couldn’t install', 'a failure is not announced as success');
  assert.equal(button({ justInstalled: 1050 }).label, 'Installed 1,050');
});

const slice = (patch: Partial<EverythingSlice>): EverythingSlice => ({ excluded: false, platform: false, off: false, count: 1, bytes: 1024, unsized: 0, adult: 0, ...patch });
const offer: EverythingPreview = {
  slices: [
    slice({ count: 600, bytes: 60 * 1024 ** 2, adult: 5 }),
    slice({ off: true, count: 400, bytes: 40 * 1024 ** 2, unsized: 12 }),
    slice({ excluded: true, count: 19 }),
    slice({ platform: true, count: 8 }),
    slice({ excluded: true, platform: true, count: 1 }),
  ],
  switchedOff: [{ excluded: true, platform: false, count: 4 }, { excluded: false, platform: true, count: 2 }],
  alreadyInstalled: 1332,
  languageOff: 30,
  notWorking: 1,
  failedBefore: 51,
  adultHidden: 120,
};

test('each tick adds what it says, and one held back twice needs both', () => {
  const none = sumEverything(offer, {});
  assert.deepEqual([none.install, none.off, none.adult, none.switchOn], [1000, 400, 5, 0]);
  assert.deepEqual(addedBy(offer, {}, 'includeExcluded'), { install: 19, switchOn: 4 });
  assert.deepEqual(addedBy(offer, { includeVideoPlatforms: true }, 'includeExcluded'), { install: 20, switchOn: 4 });
  assert.equal(sumEverything(offer, { includeExcluded: true, includeVideoPlatforms: true }).install, 1028);
  assert.equal(describeAdded({ install: 19, switchOn: 4 }), '19 to install, 4 to switch on');
  assert.equal(describeAdded({ install: 0, switchOn: 1 }), '1 to switch on');
});

test('the size is never said to be more certain than it is', () => {
  assert.equal(describeDownload(sumEverything(offer, {})), 'At least 100 MB to download. 12 extensions do not say how big they are.');
  assert.equal(describeDownload({ ...sumEverything(offer, {}), unsized: 0 }), 'About 100 MB to download.');
  assert.equal(describeDownload({ ...sumEverything(offer, {}), bytes: 0 }), 'The repositories do not say how big the download is.');
  assert.equal(describeDownload({ ...sumEverything(offer, {}), install: 0 }), null);
});

test('what is skipped comes with its reason', () => {
  assert.deepEqual(describeLeftOut(offer), ['1,332 already installed', '1 marked as not working by its maker', '51 that couldn’t be installed before and have no new file (they are under Problems)', '120 adult, because adult content is off']);
  assert.deepEqual(describeLeftOut({ ...offer, alreadyInstalled: 0, notWorking: 0, failedBefore: 0, adultHidden: 0 }), []);
});

test('other languages arrive switched off unless their tick says otherwise', () => {
  assert.equal(otherLanguages(offer, {}), 430);
  const on = sumEverything(offer, { includeOtherLanguages: true });
  assert.deepEqual([on.install, on.off, on.switchOn], [1000, 0, 30]);
});
