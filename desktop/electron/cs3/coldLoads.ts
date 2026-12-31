import { activeProfileId, runAsProfile } from '../profiles/profileContext.ts';

/**
 * Extensions that have not loaded once yet, and the pass that loads them
 * behind a usable app.
 *
 * One extension at a time: overlapping loads give providers to the wrong
 * extension (`PluginHost.registrationLock`). And one pass at a time: a caller
 * that asked while a pass was running used to start another over the same
 * archives, so a first run loaded each of 1,335 extensions three times.
 *
 * What is switched off stays here, unloaded, until it is switched on.
 */
export interface ColdLoadsHost {
  /** Whether an extension is switched on; loading one that is off buys nothing. */
  isOn(name: string): boolean;
  /** Starts the extension runtime. False when it cannot run. */
  startRuntime(): Promise<boolean>;
  /** Loads one extension. False when the runtime gave no answer at all. */
  load(name: string): Promise<boolean>;
  /** Optional yield hook before each background load so foreground work goes first. */
  beforeLoad?: () => Promise<void>;
  progress(state: { loaded: number; total: number; running: boolean; current?: string }): void;
}

/** Loads left unanswered in a row before a pass stops asking a stuck runtime. */
const MAX_UNANSWERED = 3;

export class ColdLoads {
  private waiting = new Set<string>();
  private pass: Promise<void> | null = null;
  private readonly host: ColdLoadsHost;

  constructor(host: ColdLoadsHost) {
    this.host = host;
  }

  public get running(): boolean {
    return this.pass !== null;
  }

  public has(name: string): boolean {
    return this.waiting.has(name);
  }

  public add(name: string): void {
    this.waiting.add(name);
  }

  public remove(name: string): void {
    this.waiting.delete(name);
  }

  /** Replaces everything that waits, in the order to load it. */
  public reset(names: string[]): void {
    this.waiting = new Set(names);
  }

  /** Puts these ahead of the rest: the viewer has just switched them on. */
  public loadFirst(names: string[]): void {
    this.waiting = new Set([...names.filter((name) => this.waiting.has(name)), ...this.waiting]);
    void this.start();
  }

  /** Starts the pass, or joins the one running. Resolves when it ends. */
  public start(): Promise<void> {
    if (!this.pass && this.next().length > 0) this.pass = this.run();
    return this.pass ?? Promise.resolve();
  }

  /**
   * Read again before every load, so a switch flipped mid-pass counts at once.
   * As the profile open now: the adult switch is each profile's own, and a pass
   * would otherwise go on reading the profile it was started under.
   */
  private next(): string[] {
    return runAsProfile(activeProfileId(), () => [...this.waiting].filter((name) => this.host.isOn(name)));
  }

  private async run(): Promise<void> {
    let loaded = 0;
    let unanswered = 0;
    try {
      for (let next = this.next(); next.length > 0 && unanswered < MAX_UNANSWERED; next = this.next()) {
        await this.host.beforeLoad?.();
        const refreshed = this.next();
        if (refreshed.length === 0) break;
        const name = refreshed[0];
        this.host.progress({ loaded, total: loaded + refreshed.length, running: true, current: name });
        // Everything keeps waiting when it cannot start: a later `start()` picks it up.
        if (!(await this.host.startRuntime())) return;
        this.waiting.delete(name);
        unanswered = (await this.host.load(name)) ? 0 : unanswered + 1;
        loaded += 1;
      }
    } finally {
      this.pass = null;
      this.host.progress({ loaded, total: loaded, running: false });
    }
  }
}
