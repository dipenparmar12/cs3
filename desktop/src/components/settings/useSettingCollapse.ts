import { useCallback, useState } from 'react';
import { useSettingsQuery } from './SettingsLevelContext';

/**
 * Manages persistent collapse/expand state for a settings section.
 *
 * Rules:
 *  1. Starts at `defaultCollapsed` (expanded unless the group says otherwise).
 *  2. Persists the viewer's choice across launches via localStorage; an
 *     explicit choice is stored either way, so it outlives a changed default.
 *  3. Auto-expands unconditionally when a search query is active so matching
 *     nested settings rows are never hidden from the viewer.
 */
export function useSettingCollapse(key: string, defaultCollapsed = false): [boolean, () => void] {
  const query = useSettingsQuery();
  const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const storageKey = `cs3:settings:collapsed:${normalizedKey}`;

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      return stored === null ? defaultCollapsed : stored === 'true';
    } catch {
      return defaultCollapsed;
    }
  });

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(storageKey, next ? 'true' : 'false');
      } catch {
        // Storage access may be restricted; ignore gracefully
      }
      return next;
    });
  }, [storageKey]);

  // When search query is active, force expanded so matching rows are visible
  const isCollapsed = query !== '' ? false : collapsed;
  return [isCollapsed, toggle];
}
