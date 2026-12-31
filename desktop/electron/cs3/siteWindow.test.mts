import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Cookie, CookiesSetDetails } from 'electron';
import { covers, handedOver, isOn, isPass, SiteWindows } from './siteWindow.ts';

const cookie = (name: string, domain: string, extra: Partial<Cookie> = {}): Cookie => ({ name, value: name, domain, path: '/', secure: true, sameSite: 'lax', ...extra });

/** The app's side, with a jar and windows that are closed by hand. */
function app(jar: Cookie[]) {
  const given: CookiesSetDetails[] = [];
  const taken: string[] = [];
  const forgiven: string[] = [];
  const store = { allowed: {} as Record<string, string>, paused: false };
  /** What each hidden session was filled with, by the site it is for. */
  const scratches: Record<string, CookiesSetDetails[]> = {};
  const windows: Array<EventEmitter & { focused: number; opens: (url: string) => string; goes: (url: string) => boolean }> = [];
  const session = {
    setUserAgent() {}, getUserAgent: () => 'Browser', on() {}, setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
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
    scratch: (site) => {
      const held: CookiesSetDetails[] = (scratches[site] ??= []);
      return { ...session, cookies: { set: async (each: CookiesSetDetails) => void held.push(each) }, clearStorageData: async () => void held.splice(0) } as never;
    },
    allowed: { get: () => store.allowed, set: (next) => { store.allowed = next; } },
    paused: () => store.paused,
    give: async (each) => void given.push(each),
    take: async (_url, name) => void taken.push(name),
    forgive: (host) => void forgiven.push(host),
  });
  return { sites, given, taken, forgiven, windows, store, scratches };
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

test('the browser all extensions share learns that a person passed the check, not who it was', async () => {
  const { sites, given, forgiven, windows } = app([cookie('cf_clearance', '.example.com'), cookie('session', '.example.com'), cookie('cf_clearance', '.accounts.test')]);
  const visit = sites.visit('Mine', 'https://www.example.com/')!;
  assert.equal(given.length, 0);
  windows[0]!.emit('closed');
  assert.deepEqual(await visit, { site: 'example.com', kept: true });
  assert.deepEqual([given.map((each) => [each.name, each.domain]), forgiven], [[['cf_clearance', '.example.com']], ['www.example.com']]);
  assert.deepEqual(['__cf_bm', '__ddg1_', 'PHPSESSID', 'token'].map(isPass), [true, true, false, false]);
});

test('a visit is for the one source it was opened from, on that site', async () => {
  const url = 'https://www.example.com/';
  const { sites, windows, store, scratches } = app([cookie('session', '.example.com'), cookie('old', '.example.com', { expirationDate: 1 }), cookie('google', '.accounts.test')]);
  const visit = sites.visit('Mine', url)!;
  windows[0]!.emit('closed');
  await visit;

  assert.deepEqual(JSON.parse((await sites.visitFor('Mine', url))!), {
    userAgent: 'Browser',
    cookies: [{ name: 'session', value: 'session', path: '/', secure: true, domain: 'example.com', hostOnly: false }],
  });
  assert.equal(await sites.visitFor('Another', url), undefined);
  assert.equal(await sites.visitFor('toString', url), undefined);
  assert.equal(await sites.visitFor('Mine', 'https://elsewhere.test/'), undefined, 'an update that names another site does not take the visit along');
  assert.deepEqual(await sites.state('Another', url), { site: 'example.com', kept: false, elsewhere: true });

  assert.ok(await sites.sessionFor('Mine', 'https://player.example.com/v/1'));
  assert.deepEqual(scratches['www.example.com']!.map((each) => each.name), ['session', 'old'], 'a page sees no other site’s sign-in');
  for (const [who, page] of [['Another', url], [undefined, url], ['Mine', 'https://accounts.test/'], ['Mine', 'https://badexample.com/']] as const) {
    assert.equal(await sites.sessionFor(who, page), null);
  }
  assert.ok(isOn('example.com', 'www.example.com') && !isOn('example.com.evil.test', 'example.com'));

  store.paused = true;
  assert.deepEqual([await sites.visitFor('Mine', url), await sites.sessionFor('Mine', url)], [undefined, null], 'nobody is signed in in Incognito');
});

test('a window that was closed without passing or signing in gives no leave', async () => {
  const { sites, windows, store } = app([]);
  const visit = sites.visit('Mine', 'https://a.test/')!;
  windows[0]!.emit('closed');
  assert.deepEqual([await visit, store.allowed], [{ site: 'a.test', kept: false }, {}]);
});

test('a second press shows the window that is open; a page may not leave the web', async () => {
  const { sites, windows } = app([]);
  const [first, second] = [sites.visit('Mine', 'https://a.test/')!, sites.visit('Mine', 'https://a.test/x')!];
  assert.deepEqual([windows.length, windows[0]!.focused], [1, 1]);
  assert.deepEqual([windows[0]!.opens('https://login.test/'), windows[0]!.opens('file:///c:/x')], ['allow', 'deny']);
  assert.deepEqual([windows[0]!.goes('https://a.test/2'), windows[0]!.goes('magnet:?xt=1')], [true, false]);
  windows[0]!.emit('closed');
  assert.deepEqual(await first, await second);
  assert.equal(sites.visit('Mine', 'file:///c:/x'), null);
});

test('forgetting signs out in both browsers, and leaves other sites alone', async () => {
  const jar = [cookie('one', '.example.com'), cookie('two', 'www.example.com'), cookie('other', '.other.test')];
  const { sites, taken, store } = app(jar);
  store.allowed = { Mine: 'www.example.com', Twin: 'www.example.com', Other: 'other.test' };
  assert.equal((await sites.state('Mine', 'https://www.example.com/'))!.kept, true);
  assert.deepEqual(await sites.forget('Mine', 'https://www.example.com/'), { site: 'example.com', kept: false });
  assert.deepEqual(store.allowed, { Other: 'other.test' });
  assert.deepEqual([taken, jar.map((each) => each.name)], [['one', 'two'], ['other']]);
});
