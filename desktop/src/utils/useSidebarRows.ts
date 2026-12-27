import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SIDEBAR_ROWS, isDefaultSidebarRows, readSidebarRows, type SidebarRows } from './sidebarRows';

const KEY = 'sidebar_rows';
const CHANGED = 'cs3:sidebar-rows';

/** The order and the hidden rows; the sidebar and Settings show the same. */
export function useSidebarRows(): [SidebarRows, (next: SidebarRows) => void] {
  const [rows, setRows] = useState<SidebarRows>(DEFAULT_SIDEBAR_ROWS);
  useEffect(() => {
    void window.cloudstream?.getSetting(KEY, '').then((saved) => setRows(readSidebarRows(saved)));
    const changed = (event: Event) => setRows((event as CustomEvent<SidebarRows>).detail);
    window.addEventListener(CHANGED, changed);
    return () => window.removeEventListener(CHANGED, changed);
  }, []);
  const save = useCallback((next: SidebarRows) => {
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: next }));
    void window.cloudstream?.setSetting(KEY, isDefaultSidebarRows(next) ? '' : JSON.stringify(next));
  }, []);
  return [rows, save];
}
