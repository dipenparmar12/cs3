/**
 * Where a floating list is drawn: in `document.body`, positioned against its
 * trigger with `position: fixed`.
 *
 * A menu drawn inside its trigger's parent is clipped by every ancestor with
 * `overflow` (table scrollers, cards, dialogs, the drawer) and loses to any
 * sibling with its own stacking context, which is why row menus were cut off at
 * the card edge and "Copy error details" disappeared under its own panel.
 * Drawn at the body it can do neither. It flips above the trigger when there is
 * no room below, is clamped inside the window, follows scrolling and resizing,
 * and its height shrinks to what is left rather than running off the screen.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/** Above dialogs, drawers and the player's chrome; below developer tooling. */
export const POPOVER_Z_INDEX = 100000;
const EDGE = 8;
const GAP = 4;

type Props = Omit<React.HTMLAttributes<HTMLDivElement>, 'style'> & {
  anchor: RefObject<HTMLElement | null>;
  /** Which edge of the trigger the list lines up with. */
  align?: 'start' | 'end';
  /** Preferred side; it flips when the other has clearly more room. */
  placement?: 'below' | 'above';
  /** Never narrower than the trigger. */
  matchWidth?: boolean;
  style?: React.CSSProperties;
};

export const PopoverPortal = React.forwardRef<HTMLDivElement, Props>(function PopoverPortal(
  { anchor, align = 'start', placement = 'below', matchWidth, style, children, ...rest },
  forwarded
) {
  const node = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<React.CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' });

  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      node.current = el;
      if (typeof forwarded === 'function') forwarded(el);
      else if (forwarded) (forwarded as React.MutableRefObject<HTMLDivElement | null>).current = el;
    },
    [forwarded]
  );

  const place = useCallback(() => {
    const trigger = anchor.current;
    const list = node.current;
    if (!trigger || !list) return;
    const a = trigger.getBoundingClientRect();
    // The trigger may live in another window (the floating player).
    const view = trigger.ownerDocument.defaultView ?? window;
    const vw = view.innerWidth;
    const vh = view.innerHeight;
    // Measure at natural size: the clamp below must not feed back into it.
    const width = Math.max(list.scrollWidth, list.offsetWidth, matchWidth ? a.width : 0);
    const height = list.scrollHeight;
    const roomBelow = vh - a.bottom - GAP - EDGE;
    const roomAbove = a.top - GAP - EDGE;
    const above = placement === 'above' ? roomAbove >= Math.min(height, 160) || roomAbove > roomBelow : roomBelow < Math.min(height, 160) && roomAbove > roomBelow;
    const maxHeight = Math.max(120, above ? roomAbove : roomBelow);
    let left = align === 'end' ? a.right - width : a.left;
    left = Math.min(Math.max(EDGE, left), Math.max(EDGE, vw - width - EDGE));
    const shown = Math.min(height, maxHeight);
    const next: React.CSSProperties = {
      position: 'fixed',
      left,
      top: above ? Math.max(EDGE, a.top - GAP - shown) : a.bottom + GAP,
      right: 'auto',
      bottom: 'auto',
      maxHeight: height > maxHeight ? maxHeight : undefined,
      overflowY: 'auto',
      minWidth: matchWidth ? a.width : undefined,
      zIndex: POPOVER_Z_INDEX,
      visibility: 'visible',
    };
    // Runs after every render, so only a real move may set state.
    setBox((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [anchor, align, placement, matchWidth]);

  // Before paint, so the list never shows at the corner for a frame.
  useLayoutEffect(place);

  useEffect(() => {
    const view = anchor.current?.ownerDocument.defaultView ?? window;
    view.addEventListener('resize', place);
    view.addEventListener('scroll', place, true);
    return () => {
      view.removeEventListener('resize', place);
      view.removeEventListener('scroll', place, true);
    };
  }, [place, anchor]);

  // Moved to the body, a menu opened over the picture would lose the player's dark palette (theme.css, 1b).
  const onMedia = Boolean(anchor.current?.closest('.player, .player-panel, .trailer-popup, .detail-hero'));

  return createPortal(
    <div {...rest} ref={setRef} data-popover data-on-media={onMedia || undefined} style={{ ...style, ...box }}>
      {children}
    </div>,
    anchor.current?.ownerDocument.body ?? document.body
  );
});
