/**
 * A site's links reach the viewer as the site finds them.
 *
 *   node --experimental-strip-types --test electron/cs3/linkCollector.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LinkCollector } from './linkCollector.ts';

const link = (n: number) => ({ name: `Film ${n}`, url: `https://host.example/${n}.mkv`, quality: 1080 });

test('the first link is told at once, the next ones together', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: number[] = [];
  const site = new LinkCollector('Site', (links) => told.push(links.length));
  site.add(link(1));
  assert.deepEqual(told, [1], 'a viewer waiting for the first link does not wait for a second');
  site.add(link(2));
  site.add(link(3));
  assert.deepEqual(told, [1]);
  t.mock.timers.tick(250);
  assert.deepEqual(told, [1, 3], 'a site that gives many at once does not redraw the list for each');
  site.add(link(4));
  t.mock.timers.tick(250);
  assert.deepEqual(told, [1, 3, 4]);
});

test('a result without an address is not a link, and does not count as the first', () => {
  const told: number[] = [];
  const site = new LinkCollector('Site', (links) => told.push(links.length));
  site.add({ name: 'Half filled', url: '' });
  assert.deepEqual(told, []);
  assert.equal(site.firstAt, undefined);
  // A title in parts carries its addresses in the parts.
  site.add({ name: 'In parts', url: '', playlist: [{ url: 'https://host.example/a' }, { url: 'https://host.example/b' }] });
  assert.deepEqual(told, [1]);
  assert.equal(typeof site.firstAt, 'number');
});

test('what was told stays as it was, and nothing is told after the end', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: unknown[][] = [];
  const site = new LinkCollector('Site', (links) => told.push(links));
  site.add(link(1));
  site.add(link(2));
  site.stop();
  t.mock.timers.tick(1000);
  assert.equal(told.length, 1);
  assert.equal(told[0].length, 1, 'a list already handed over does not grow behind its reader');
  assert.equal(site.links.length, 2, 'but what the site gave is all there, for a call that ends badly');
});
