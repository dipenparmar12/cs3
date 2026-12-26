/**
 * Which press of Play the player is still getting ready for.
 *
 * A resume reads the title's page, its history and its last source before a
 * session exists, and that takes seconds. The player is on screen for all of
 * it and can be closed, or left in the corner while something else is played.
 * The work cannot be called back, so it asks here before it opens anything: a
 * player closed while it was getting ready used to come back by itself.
 */
export class PendingStart {
  private current: symbol | null = null;

  /** A new press: whatever was being got ready before it is given up. */
  begin(): symbol {
    this.current = Symbol('start');
    return this.current;
  }

  /** Closed, or a session is starting. Nothing is being got ready any more. */
  clear(): void {
    this.current = null;
  }

  /** Whether this press is still the one the viewer is waiting for. */
  wants(start: symbol): boolean {
    return this.current === start;
  }

  /** Whether another press has the "getting ready" screen now. */
  replaced(start: symbol): boolean {
    return this.current !== null && this.current !== start;
  }
}
