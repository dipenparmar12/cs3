/**
 * A source's own site in a window the viewer can see, to pass a check that the
 * hidden browser cannot (`webViewHost.ts`), or to sign in.
 *
 * It has a session of its own because the hidden one accepts any certificate,
 * so that sources with an expired one still work: nobody should type a password
 * into that. This one keeps Chromium's checks. When the window closes, the
 * cookies of the site it was opened on, and of no other, are handed to the
 * hidden browser; from then on that one is strict about the site as well
 * (`keeps`), or a forged certificate could collect the session.
 */
import type { BrowserWindow as Window, Cookie, CookiesSetDetails, Session } from 'electron';
import { browserUserAgent } from './clearance.ts';

export const SITE_PARTITION = 'persist:cs3-site';

export interface SiteState {
  /** The host, without `www.`. */
  site: string;
  /** Something from a visit is kept. */
  kept: boolean;
}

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
  /** The hidden browser's jar. */
  give: (cookie: CookiesSetDetails) => Promise<void>;
  take: (url: string, name: string) => Promise<void>;
  /** The site may be asked again at once, whatever it answered before. */
  forgive: (host: string) => void;
}

export class SiteWindows {
  private ready: Session | null = null;
  private readonly open = new Map<string, { window: Window; closed: Promise<SiteState> }>();
  private readonly deps: SiteWindowDeps;

  constructor(deps: SiteWindowDeps) {
    this.deps = deps;
  }

  private session(): Session {
    if (this.ready) return this.ready;
    const ses = this.deps.session();
    // A clearance is bound to the agent that earned it, so both browsers present the same.
    ses.setUserAgent(browserUserAgent(ses.getUserAgent()));
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (event) => event.preventDefault());
    this.ready = ses;
    return ses;
  }

  private async cookiesOf(host: string): Promise<Cookie[]> {
    return (await this.session().cookies.get({})).filter(({ domain }) => covers(domain, host));
  }

  /** Whether the viewer has been on this host's site and left something there. */
  async keeps(host: string): Promise<boolean> {
    return (await this.cookiesOf(host.toLowerCase())).length > 0;
  }

  async state(url: string): Promise<SiteState | null> {
    const host = siteOf(url);
    return host ? { site: host.replace(/^www\./, ''), kept: await this.keeps(host) } : null;
  }

  /** Answers when the viewer closes the window. A second press brings the one that is open to the front. */
  visit(url: string): Promise<SiteState> | null {
    const host = siteOf(url);
    if (!host) return null;
    const running = this.open.get(host);
    if (running) {
      running.window.focus();
      return running.closed;
    }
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
      for (const cookie of await this.cookiesOf(host)) await this.deps.give(handedOver(cookie)).catch(() => undefined);
      this.deps.forgive(host);
      return (await this.state(url))!;
    });
    this.open.set(host, { window, closed });
    // A refused certificate or no connection: Chromium shows nothing, and the viewer closes it.
    void window.loadURL(url).catch(() => undefined);
    return closed;
  }

  /** Signs out here and in the hidden browser. */
  async forget(url: string): Promise<SiteState | null> {
    const host = siteOf(url);
    if (!host) return null;
    for (const cookie of await this.cookiesOf(host)) {
      const { url: at } = handedOver(cookie);
      await this.session().cookies.remove(at, cookie.name);
      await this.deps.take(at, cookie.name);
    }
    return this.state(url);
  }
}
