/**
 * Making many sources answer again, behind the screen.
 *
 * The fix window used to hold the whole run in one call: Search was covered by
 * a window that could not be closed until the last of a hundred downloads had
 * finished. The run lives here now, one for the whole app; the window only
 * starts it and draws its state, which is sent whole after every change.
 *
 * Switches go first, because they are instant, then downloads side by side.
 * Two sources of one extension never run together: the first installs it, and
 * the second finds it installed. Pure apart from what is handed in
 * (`sourceFixes.test.mts`).
 */
import type { RecoveryOutcome, RecoveryPlan } from './providerRecovery.ts';

export interface SourceFixState {
  /** Every source this run was asked for. */
  asked: string[];
  running: boolean;
  /** What is being worked on now. */
  now: string[];
  fixed: string[];
  failed: Array<{ provider: string; error: string }>;
  /** Not started when the viewer pressed Stop. */
  stopped: string[];
}

export interface SourceFixDeps {
  plan(providers: string[]): RecoveryPlan[];
  recover(provider: string): Promise<RecoveryOutcome>;
  /** Downloads side by side. */
  concurrency(): number;
  notify(state: SourceFixState): void;
}

interface Item {
  provider: string;
  extension: string;
  costly: boolean;
}

const idle = (): SourceFixState => ({ asked: [], running: false, now: [], fixed: [], failed: [], stopped: [] });

export class SourceFixes {
  private readonly deps: SourceFixDeps;
  private state = idle();
  private waiting: Item[] = [];
  private busy = new Map<string, Item>();

  constructor(deps: SourceFixDeps) {
    this.deps = deps;
  }

  public snapshot(): SourceFixState {
    return structuredClone(this.state);
  }

  /** Starts, or adds to the run that is going. One that is already in it, or has just been fixed, is not added twice. */
  public start(providers: readonly string[]): SourceFixState {
    if (!this.state.running) this.state = idle();
    const known = new Set([...this.waiting.map((item) => item.provider), ...this.state.now, ...this.state.fixed]);
    const names = [...new Set(providers)].filter((name) => name && !known.has(name));
    if (names.length === 0) return this.snapshot();
    // One tried again is not one more.
    this.state.asked = [...new Set([...this.state.asked, ...names])];
    this.state.failed = this.state.failed.filter((entry) => !names.includes(entry.provider));
    this.waiting.push(
      ...this.deps.plan(names).map((plan) => ({
        provider: plan.provider,
        extension: plan.extension?.internalName ?? plan.provider,
        costly: plan.steps.some((step) => step.costly),
      }))
    );
    this.waiting.sort((a, b) => Number(a.costly) - Number(b.costly));
    this.state.running = true;
    this.pump();
    return this.snapshot();
  }

  /** Those already started finish; the rest are left as they were. */
  public stop(): SourceFixState {
    this.state.stopped.push(...this.waiting.map((item) => item.provider));
    this.waiting = [];
    this.pump();
    return this.snapshot();
  }

  /** Lets go of a run that has ended. */
  public dismiss(): SourceFixState {
    if (!this.state.running) this.state = idle();
    this.changed();
    return this.snapshot();
  }

  private pump(): void {
    const limit = Math.max(1, this.deps.concurrency());
    while (this.busy.size < limit) {
      const at = this.waiting.findIndex((item) => !this.busy.has(item.extension));
      if (at < 0) break;
      const [item] = this.waiting.splice(at, 1);
      this.busy.set(item.extension, item);
      void this.run(item);
    }
    this.state.now = [...this.busy.values()].map((item) => item.provider);
    if (this.busy.size === 0 && this.waiting.length === 0) this.state.running = false;
    this.changed();
  }

  private async run(item: Item): Promise<void> {
    let error: string | undefined;
    try {
      const outcome = await this.deps.recover(item.provider);
      if (!outcome.ok) error = outcome.error ?? 'It did not work, and gave no reason.';
    } catch (thrown) {
      error = thrown instanceof Error && thrown.message ? thrown.message : String(thrown);
    }
    if (error === undefined) this.state.fixed.push(item.provider);
    else this.state.failed.push({ provider: item.provider, error });
    this.busy.delete(item.extension);
    this.pump();
  }

  private changed(): void {
    this.deps.notify(this.snapshot());
  }
}
