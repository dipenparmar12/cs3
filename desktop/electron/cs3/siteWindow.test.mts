import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Cookie, CookiesSetDetails } from 'electron';
import { covers, handedOver, SiteWindows } from './siteWindow.ts';

const cookie = (name: string, domain: string, extra: Partial<Cookie> = {}): Cookie => ({ name, value: name, domain, path: '/', secure: true, sameSite: 'lax', ...extra });

/** The app's side, with a jar and windows that are closed by hand. */
function app(jar: Cookie[]) {
  const given: CookiesSetDetails[] = [];
  const taken: string[] = [];
  const forgiven: string[] = [];
  const windows: Array<EventEmitter & { focused: number; opens: (url: string) => string; goes: (url: string) => boolean }> = [];
  const session = {
    setUserAgent() {}, getUserAgent: () => 'x', on() {}, setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
    cookies: {
      get: async () => [...jar],
      remove: async (url: string, name: string) => void jar.splice(jar.findIndex((c) => c.name === name && covers(c.domain, new URL(url).hostname)), 1),
    },
  };
  const sites = new SiteWindows({
    session: () => session as never,
    open: () => {
      let popup: (details: { url: string }) => { action: string } = () => ({ action: 'none' });
      const contents = Object.assign(new EventEmitter(), { getURL: () => '', setWindowOpenHandler: (handler: typeof popup) => { popup = handler; } });
      const window = Object.assign(new EventEmitter(), {
        webContents: contents, focused: 0, setTitle() {}, loadURL: async () => { throw new Error('certificate'); },
        focus() { window.focused += 1; },
        opens: (url: string) => popup({ url }).action,
        goes: (url: string) => { let stopped = false; contents.emit('will-navigate', { preventDefault: () => { stopped = true; } }, url); return !stopped; },
      });
      windows.push(window);
      return window as never;
    },
    give: async (each) => void given.push(each),
    take: async (_url, name) => void taken.push(name),
    forgive: (host) => void forgiven.push(host),
  });
  return { sites, given, taken, forgiven, windows };
}

test('a cookie covers its own host, and those below it only when it says so', () => {
  assert.ok(covers('.example.com', 'www.example.com') && covers('.example.com', 'example.com') && covers('example.com', 'example.com'));
  assert.ok(!covers('example.com', 'www.example.com') && !covers('.example.com', 'badexample.com') && !covers(undefined, 'example.com'));
});

test('a cookie of one host is not widened to its neighbours on the way over', () => {
  assert.equal(handedOver(cookie('a', 'www.example.com')).domain, undefined);
  assert.equal(handedOver(cookie('a', '.example.com', { path: '/x' })).domain, '.example.com');
  assert.equal(handedOver(cookie('a', '.example.com', { path: '/x' })).url, 'https://example.com/x');
});

test('only the site itself is handed over, when the window closes, and it may be asked again', async () => {
  const { sites, given, forgiven, windows } = app([cookie('clearance', '.example.com'), cookie('account', '.accounts.test')]);
  const visit = sites.visit('https://www.example.com/')!;
  const names = () => given.map((each) => each.name);
  assert.equal(given.length, 0);
  windows[0]!.emit('closed');
  assert.deepEqual(await visit, { site: 'example.com', kept: true });
  assert.deepEqual([names(), forgiven], [['clearance'], ['www.example.com']]);
});

test('a second press shows the window that is open; a page may not leave the web', async () => {
  const { sites, windows } = app([]);
  const [first, second] = [sites.visit('https://a.test/')!, sites.visit('https://a.test/x')!];
  assert.deepEqual([windows.length, windows[0]!.focused], [1, 1]);
  assert.deepEqual([windows[0]!.opens('https://login.test/'), windows[0]!.opens('file:///c:/x')], ['allow', 'deny']);
  assert.deepEqual([windows[0]!.goes('https://a.test/2'), windows[0]!.goes('magnet:?xt=1')], [true, false]);
  windows[0]!.emit('closed');
  assert.deepEqual(await first, await second);
  assert.equal(sites.visit('file:///c:/x'), null);
});

test('forgetting signs out in both browsers, and leaves other sites alone', async () => {
  const jar = [cookie('one', '.example.com'), cookie('two', 'www.example.com'), cookie('other', '.other.test')];
  const { sites, taken } = app(jar);
  assert.ok(await sites.keeps('www.example.com'));
  assert.deepEqual(await sites.forget('https://www.example.com/'), { site: 'example.com', kept: false });
  assert.deepEqual([taken, jar.map((each) => each.name)], [['one', 'two'], ['other']]);
});
