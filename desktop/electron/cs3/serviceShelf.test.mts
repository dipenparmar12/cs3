/**
 *   node --experimental-strip-types electron/cs3/serviceShelf.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OttPlatformView } from './ottPlatforms.ts';
import { ServiceShelf } from './serviceShelf.ts';

const view = (id: string) => ({ id, name: id }) as OttPlatformView;
const ALL = ['netflix', 'primevideo', 'disney', 'zee', 'hotstar'].map(view);

function shelf(saved: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(saved));
  const service = new ServiceShelf({
    getObject: <T,>(key: string, fallback: T) => (store.has(key) ? (structuredClone(store.get(key)) as T) : fallback),
    setObject: (key, value) => void store.set(key, structuredClone(value)),
  });
  const look = () =>
    service.arrange(ALL).map((p) => `${p.id}${p.pinned ? '*' : ''}${p.recent === undefined ? '' : `@${p.recent}`}${p.hidden ? '-' : ''}`).join(' ');
  return { service, look, store };
}

test('pinned first in their order, the rest as they came', () => {
  const { service, look } = shelf();
  assert.equal(look(), 'netflix primevideo disney zee hotstar');
  service.setPinned(['hotstar', 'disney', 'hotstar', '', 'gone']);
  assert.equal(look(), 'hotstar* disney* netflix primevideo zee');
});

test('hiding takes the pin away, and pinning brings a hidden one back', () => {
  const { service, look } = shelf();
  service.setPinned(['zee', 'disney']);
  service.setHidden(['zee', 'netflix'], true);
  assert.equal(look(), 'disney* netflix- primevideo zee- hotstar');
  service.setPinned(['disney', 'zee']);
  service.setHidden(['netflix'], false);
  assert.equal(look(), 'disney* zee* netflix primevideo hotstar');
});

test('the last opened is first, and is remembered once', () => {
  const { service, look } = shelf();
  for (const id of ['netflix', 'zee', 'netflix', 'netflix']) service.opened(id);
  assert.equal(look(), 'netflix@0 primevideo disney zee@1 hotstar');
  for (let i = 0; i < 40; i++) service.opened(`x${i}`);
  assert.equal(look(), 'netflix primevideo disney zee hotstar', 'only the last thirty');
  service.opened('zee');
  service.forgetOpened();
  assert.equal(look(), 'netflix primevideo disney zee hotstar');
});

test('services switched on by hand before are pinned once, and not again', () => {
  const { service, look } = shelf({ ott_enabled_platforms: { zee: true, disney: false, hotstar: true }, ott_pinned_platforms: ['netflix'] });
  assert.equal(look(), 'netflix* zee* hotstar* primevideo disney-');
  service.setPinned(['netflix']);
  assert.equal(look(), 'netflix* primevideo disney- zee hotstar');
});

test('a very long hand-picked list is not carried over', () => {
  const many = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`s${i}`, true]));
  const { look, store } = shelf({ ott_enabled_platforms: { ...many, zee: true } });
  assert.equal(look(), 'netflix primevideo disney zee hotstar');
  assert.equal(store.get('ott_pinned_platforms'), undefined);
});

test('restoring the defaults leaves what was opened', () => {
  const { service, look } = shelf();
  service.setPinned(['zee']);
  service.setHidden(['disney'], true);
  service.opened('hotstar');
  service.restoreDefaults();
  assert.equal(look(), 'netflix primevideo disney zee hotstar@0');
});
