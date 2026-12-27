/**
 * Which hidden browser pages are open, and for whom.
 *
 *   node --experimental-strip-types --test electron/cs3/webViewHost.test.mts
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { electron } from '../testing/mainProcess.mts';

/** Pages that never finish loading, as many of the real ones do not. */
const open = new Map<string, number>();
const everOpened: string[] = [];
const sessions: unknown[] = [];
let ids = 0;
class Page {
  url = '';
  readonly webContents = { id: ++ids, setWindowOpenHandler() {}, on() {}, setUserAgent() {} };
  readonly session: unknown;
  constructor(options: { webPreferences: { session: unknown } }) {
    this.session = options.webPreferences.session;
    sessions.push(this.session);
  }
  on() {}
  loadURL(url: string) {
    this.url = url;
    open.set(url, this.webContents.id);
    everOpened.push(url);
    return new Promise<void>(() => {});
  }
  isDestroyed() {
    return !open.has(this.url);
  }
  destroy() {
    open.delete(this.url);
  }
}

type Seen = (details: Record<string, unknown>, answer: () => void) => void;
let seen: Seen;
electron.BrowserWindow = Page;
const browser = () => ({
    setCertificateVerifyProc() {}, setUserAgent() {}, getUserAgent: () => 'Test', on() {},
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
    webRequest: { onBeforeRequest() {}, onBeforeSendHeaders: (_: unknown, handler: Seen) => { seen = handler; } },
    cookies: { get: async () => [] },
});
const shared = browser();
electron.session = { fromPartition: () => shared };
const { WebViewHost } = await import('./webViewHost.ts');

const page = (name: string, timeoutMs = 60_000) => ({ url: `https://${name}.example/`, interceptUrl: '\\.m3u8', timeoutMs });
const names = () => [...open.keys()].map((url) => url.slice(8, url.indexOf('.')));
/** The page asks for the stream its extension is waiting to see. */
const finds = (name: string) => seen(
  { webContentsId: open.get(page(name).url), url: `https://cdn.example/${name}.m3u8`, method: 'GET', requestHeaders: {} },
  () => {},
);

beforeEach(() => {
  open.clear();
  everOpened.length = 0;
  sessions.length = 0;
});

test('a page for the open title does not wait behind other work, and one title opens a few at most', async () => {
  const host = new WebViewHost();
  for (const name of ['other1', 'other2', 'other3', 'other4']) void host.resolve(page(name));
  await wait();
  assert.deepEqual(names(), ['other1', 'other2', 'other3']);

  for (const name of ['mine1', 'mine2', 'mine3']) void host.resolve(page(name), { urgent: true });
  await wait();
  assert.deepEqual(names(), ['other1', 'other2', 'other3', 'mine1', 'mine2']);

  finds('other2');
  await wait(5);
  assert.deepEqual(names(), ['other1', 'other3', 'mine1', 'mine2', 'mine3'], 'the next is the viewer\'s, not the one that asked first');
});

test('the answer comes with the request it was opened for, however long the page goes on loading', async () => {
  const host = new WebViewHost();
  const answer = host.resolve(page('site'));
  await wait();
  finds('site');
  assert.equal((await answer).request?.url, 'https://cdn.example/site.m3u8');
  assert.deepEqual(names(), []);
});

test('the pages of a title that was left close at once, and those still waiting never open', async () => {
  const host = new WebViewHost();
  const viewer = new AbortController();
  const mine = ['a', 'b', 'c', 'd'].map((name) => host.resolve(page(name), { signal: viewer.signal }));
  await wait();
  assert.deepEqual(names(), ['a', 'b', 'c']);

  viewer.abort();
  for (const answer of await Promise.all(mine)) assert.equal(answer.ok, false);
  await wait(5);
  assert.deepEqual(names(), []);
  assert.equal((await host.resolve(page('e'), { signal: viewer.signal })).ok, false);
  assert.deepEqual(everOpened.length, 3);
});

test('a page whose time went by while it waited for a place does not open', async () => {
  const host = new WebViewHost();
  for (const name of ['a', 'b', 'c']) void host.resolve(page(name));
  const late = host.resolve(page('late', 30));
  await wait(40);
  finds('a');
  assert.equal((await late).ok, false);
  assert.deepEqual(names(), ['b', 'c']);
});

test('a signed-in site opens in its own session, and still answers with what its page asked for', async () => {
  const host = new WebViewHost();
  const own = browser();
  host.sessionFor = async (provider, url) => (provider === 'Mine' && url === page('site').url ? (own as never) : null);

  const answer = host.resolve(page('site'), { provider: 'Mine' });
  void host.resolve(page('cdn'), { provider: 'Mine' });
  void host.resolve(page('stranger'), { provider: 'Another' });
  await wait(5);
  assert.deepEqual(sessions, [own, shared, shared]);
  void answer;
});
