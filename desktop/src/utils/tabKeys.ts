/**
 * The tab a key moves to in a row of tabs: left and right step and wrap round,
 * Home and End jump to the ends. Null for any other key. The WAI-ARIA tabs
 * pattern: the row is one Tab stop, and the arrow keys move inside it.
 */
export function tabAfterKey<T>(tabs: readonly T[], current: T, key: string): T | null {
  if (key === 'Home') return tabs[0];
  if (key === 'End') return tabs[tabs.length - 1];
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const step = key === 'ArrowRight' ? 1 : -1;
  return tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length];
}
