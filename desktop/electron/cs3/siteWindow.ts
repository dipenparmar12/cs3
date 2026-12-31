/**
 * A source's own site in a window the viewer can see, to pass a check that the
 * hidden browser cannot (`webViewHost.ts`), or to sign in.
 *
 * It has a session of its own because the hidden one accepts any certificate,
 * so that sources with an expired one still work: nobody should type a password
 * into that.
 *
 * A visit belongs to the source it was opened from. Opening the window is the
 * viewer's leave for that one source, for that one site; a second source that
 * reads the same site has to be opened itself. The source gets the visit with
 * its own calls (`visitFor`, sent by the bridge's `SiteVisits.kt`) and for its
 * own hidden pages (`sessionFor`). The hidden browser that all extensions share
 * is given only the proof that a person passed the check (`isPass`).
 */
import type { BrowserWindow as Window, Cookie, CookiesSetDetails, Session } from 'electron';
import { browserUserAgent } from './clearance.ts';

export const SITE_PARTITION = 'persist:cs3-site';

export interface SiteState {
  /** The host, without `www.`. */
  site: string;
  /** A visit is kept, and this source uses it. */
  kept: boolean;
  /** Not this one, but another source that reads the site does. */
  elsewhere?: boolean;
}

/** What a bot check leaves behind: it says that a person passed, not who. */
const PASSES = /^(cf_clearance|__cf|_cfuvid|__ddg|sucuri_|incap_ses|visid_incap|datadome)/i;
export const isPass = (name: string): boolean => PASSES.test(name);

/** A page of the site, or of a part of it such as `player.example.com`. */
export const isOn = (host: string, site: string): boolean => {
  const bare = site.replace(/^www\./, '');
  return host === bare || host.endsWith(`.${bare}`);
};

/** A cookie's domain covers a host: its own, or one above it when it starts with a dot. */
export function covers(domain: string | undefined, host: string): boolean {
  if (!domain) return false;
  const bare = domain.replace(/^\./, '').toLowerCase();
  return host === bare || (domain.startsWith('.') && host.endsWith(`.${bare}`));
}

export const siteOf = (url: string): string | null => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? hostname.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** The same cookie, as another jar takes it. A host-only one stays so: naming its domain would widen it. */
export function handedOver(cookie: Cookie): CookiesSetDetails {
  const { name, value, domain = '', path = '/', secure, httpOnly, expirationDate, sameSite } = cookie;
  return {
    url: `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`,
    name, value, path, secure, httpOnly, expirationDate, sameSite,
    ...(domain.startsWith('.') ? { domain } : {}),
  };
}

export interface SiteWindowDeps {
  session: () => Session;
  open: (session: Session, title: string) => Window;
  /** An empty session that lives in memory, one for each site. */
  scratch: (site: string) => Session;
  /** Source to the host it may use the visit of. A profile's own. */
  allowed: { get: () => Record<string, string>; set: (allowed: Record<string, string>) => void };
  /** Incognito: nobody is signed in anywhere. */
  paused: () => boolean;
  /** The hidden browser's jar. */
  give: (cookie: CookiesSetDetails) => Promise<void>;
  take: (url: string, name: string) => Promise<void>;
  /** The site may be asked again at once, whatever it answered before. */
  forgive: (host: string) => void;
}

export class SiteWindows {
  private ready: Session | null = null;
  private readonly scratches = new Map<string, Session>();
  private readonly open = new Map<string, { window: Window; closed: Promise<void> }>();
  private readonly deps: SiteWindowDeps;

  constructor(deps: SiteWindowDeps) {
    this.deps = deps;
  }

  private session(): Session {
    return (this.ready ??= this.guarded(this.deps.session()));
  }

  /** Only pages from the web ever run in these. */
  private guarded(ses: Session): Session {
    // A clearance is bound to the agent that earned it, so both browsers present the same.
    ses.setUserAgent(browserUserAgent(ses.getUserAgent()));
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (event) => event.preventDefault());
    return ses;
  }

  private async cookiesOf(host: string): Promise<Cookie[]> {
    return (await this.session().cookies.get({})).filter(({ domain }) => covers(domain, host));
  }

  /** The host whose visit a source may use now. */
  private leave(provider: string | undefined): string | null {
    if (!provider || this.deps.paused()) return null;
    const allowed = this.deps.allowed.get();
    return Object.hasOwn(allowed, provider) ? allowed[provider]! : null;
  }

  async state(provider: string, url: string): Promise<SiteState | null> {
    const host = siteOf(url);
    if (!host) return null;
    const allowed = this.deps.allowed.get();
    const visited = Object.values(allowed).includes(host) && (await this.cookiesOf(host)).length > 0;
    const kept = visited && Object.hasOwn(allowed, provider) && allowed[provider] === host;
    return { site: host.replace(/^www\./, ''), kept, ...(visited && !kept ? { elsewhere: true } : {}) };
  }

  /**
   * What a source's call to the extension runtime carries, as the document
   * `SiteVisits.kt` reads. `url` is the site the source names now: an update
   * that points it somewhere else does not take the visit along.
   */
  async visitFor(provider: string, url: string | undefined): Promise<string | undefined> {
    const host = this.leave(provider);
    if (!host || !url || siteOf(url) !== host) return undefined;
    const now = Date.now() / 1000;
    const cookies = (await this.cookiesOf(host)).filter(({ expirationDate }) => !expirationDate || expirationDate > now);
    if (cookies.length === 0) return undefined;
    return JSON.stringify({
      userAgent: this.session().getUserAgent(),
      cookies: cookies.map(({ name, value, domain = '', path = '/', secure = false }) => ({
        name, value, path, secure, domain: domain.replace(/^\./, ''), hostOnly: !domain.startsWith('.'),
      })),
    });
  }

  /**
   * The session for a hidden page a source opens on the site it was visited on:
   * that site's cookies and no others, and Chromium's own check of certificates.
   * Null for every other page, which opens in the browser all extensions share.
   */
  async sessionFor(provider: string | undefined, url: string): Promise<Session | null> {
    const site = this.leave(provider);
    const host = siteOf(url);
    if (!site || !host || !isOn(host, site)) return null;
    const cookies = await this.cookiesOf(site);
    if (cookies.length === 0) return null;
    let ses = this.scratches.get(site);
    if (!ses) this.scratches.set(site, (ses = this.guarded(this.deps.scratch(site))));
    for (const cookie of cookies) await ses.cookies.set(handedOver(cookie)).catch(() => undefined);
    return ses;
  }

  /** Answers when the viewer closes the window. A second press brings the one that is open to the front. */
  visit(provider: string, url: string): Promise<SiteState | null> | null {
    const host = siteOf(url);
    if (!host) return null;
    const running = this.open.get(host);
    if (running) running.window.focus();
    return (running?.closed ?? this.show(host, url)).then(async () => {
      if ((await this.cookiesOf(host)).length > 0) this.deps.allowed.set({ ...this.deps.allowed.get(), [provider]: host });
      return this.state(provider, url);
    });
  }

  private show(host: string, url: string): Promise<void> {
    const window = this.deps.open(this.session(), host);
    const { webContents } = window;
    const web = (address: string) => siteOf(address) !== null;
    // Signing in with another account opens a second window; it is held to the same rules.
    webContents.setWindowOpenHandler(({ url: next }) => (web(next) ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } } : { action: 'deny' }));
    webContents.on('will-navigate', (event, next) => {
      if (!web(next)) event.preventDefault();
    });
    // The page may call itself what it likes; the title says where the viewer is.
    const name = () => window.setTitle(`${siteOf(webContents.getURL()) ?? host} – close this window when you are done`);
    window.on('page-title-updated', (event) => event.preventDefault());
    webContents.on('did-navigate', name);
    name();
    const closed = new Promise<void>((done) => window.once('closed', () => done())).then(async () => {
      this.open.delete(host);
      for (const cookie of await this.cookiesOf(host)) {
        if (isPass(cookie.name)) await this.deps.give(handedOver(cookie)).catch(() => undefined);
      }
      this.deps.forgive(host);
    });
    this.open.set(host, { window, closed });
    // A refused certificate or no connection: Chromium shows nothing, and the viewer closes it.
    void window.loadURL(url).catch(() => undefined);
    return closed;
  }

  /** Signs out of the site, for every source that used the visit. */
  async forget(provider: string, url: string): Promise<SiteState | null> {
    const host = siteOf(url);
    if (!host) return null;
    this.deps.allowed.set(Object.fromEntries(Object.entries(this.deps.allowed.get()).filter(([, site]) => site !== host)));
    await this.scratches.get(host)?.clearStorageData();
    for (const cookie of await this.cookiesOf(host)) {
      const { url: at } = handedOver(cookie);
      await this.session().cookies.remove(at, cookie.name);
      await this.deps.take(at, cookie.name);
    }
    return this.state(provider, url);
  }
}
