import { useLayoutEffect, useState } from 'react';
import { MPV_OVERLAY_FRAME } from '../../types/mpv';

const modalSelector = '[aria-modal="true"], dialog[open]';

const overlayWindows = new Set<Window>();
const overlayListeners = new Set<() => void>();

function notifyOverlayListeners() {
  for (const listener of overlayListeners) listener();
}

/** Active same-origin overlay windows hosting native player chrome. */
export function getOverlayWindows(): Window[] {
  return [...overlayWindows].filter((win) => !win.closed);
}

/** Subscribe to overlay windows opening or closing (used by Developer UI Inspector). */
export function subscribeOverlayWindows(listener: () => void): () => void {
  overlayListeners.add(listener);
  return () => {
    overlayListeners.delete(listener);
  };
}

/** Mount the same React controls above the native video via a same-origin portal. */
export function useMpvOverlay(enabled: boolean): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    let child: Window | null = null;
    let attempted = false;
    const unregister = (win: Window | null) => {
      if (win && overlayWindows.delete(win)) notifyOverlayListeners();
    };
    const sync = () => {
      if (document.querySelector(modalSelector)) {
        unregister(child);
        setHost(null);
        child?.close();
        child = null;
        attempted = false;
        return;
      }
      if (attempted) return;
      attempted = true;
      child = window.open('about:blank', MPV_OVERLAY_FRAME);
      if (!child) return;
      const overlay = child.document;
      overlay.title = document.title;
      for (const sheet of document.querySelectorAll('head style, head link[rel="stylesheet"]')) {
        const clone = sheet.cloneNode(true) as HTMLElement;
        if (sheet instanceof HTMLLinkElement) clone.setAttribute('href', sheet.href);
        overlay.head.append(clone);
      }
      overlay.body.style.background = 'transparent';
      const win = child;
      overlayWindows.add(win);
      notifyOverlayListeners();
      const stop = () => {
        unregister(win);
        setHost(null);
      };
      win.addEventListener('pagehide', stop, { once: true });
      setHost(overlay.body);
    };
    sync();
    const observer = new MutationObserver(changes => {
      if (changes.some(change => change.type === 'attributes' ||
        [...change.addedNodes, ...change.removedNodes].some(node =>
          node instanceof Element && (node.matches(modalSelector) || node.querySelector(modalSelector))))) sync();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal', 'open'] });
    return () => {
      observer.disconnect();
      unregister(child);
      setHost(null);
      child?.close();
    };
  }, [enabled]);

  return enabled ? host : null;
}
