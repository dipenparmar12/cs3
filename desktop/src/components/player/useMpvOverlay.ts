import { useLayoutEffect, useState } from 'react';
import { MPV_OVERLAY_FRAME } from '../../types/mpv';

const modalSelector = '[aria-modal="true"], dialog[open]';

/** Mount the same React controls above the native video via a same-origin portal. */
export function useMpvOverlay(enabled: boolean): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    let child: Window | null = null;
    let attempted = false;
    const sync = () => {
      if (document.querySelector(modalSelector)) {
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
      const stop = () => setHost(null);
      child.addEventListener('pagehide', stop, { once: true });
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
      setHost(null);
      child?.close();
    };
  }, [enabled]);

  return enabled ? host : null;
}
