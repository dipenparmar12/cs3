/**
 * The app's background-activity window: a small movable window in the
 * bottom-right corner for work that keeps going while the viewer is elsewhere
 * (extension installs, bulk episode downloads).
 *
 * Laid out like any small dialog: a title bar on top (grip, status, one line
 * saying what is happening, then expand, minimise and close), the body under
 * it when expanded, then a footer. Drag the title bar to move it; the spot is
 * remembered per window and kept on screen. Double-click the title bar to put
 * it back in its corner. Minimise leaves a small pill that still spins while
 * work runs. Close is the caller's to define (usually: hidden until something
 * new starts).
 *
 * One frame for every such window, so they look and behave the same. What
 * goes inside, and when the window shows, is the caller's.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, GripVertical, Loader2, Minus, Pause, X } from 'lucide-react';
import { Button } from './Button';
import {
  clampTrayOffset,
  DEFAULT_TRAY_OFFSET,
  dragTrayOffset,
  parseTrayOffset,
  parseTraySize,
  resizeTray,
  type TrayOffset,
  type TraySize,
} from './trayPosition';

export type FloatingTrayView = 'collapsed' | 'open' | 'minimized';

/** `busy` spins; `paused` holds still; `failed` is red once nothing is running; `done` is a quiet tick. */
export type FloatingTrayTone = 'busy' | 'paused' | 'failed' | 'done';

interface FloatingTrayProps {
  /** Accessible name of the window, e.g. "Background activity". */
  label: string;
  /** The one line in the title bar. */
  summary: string;
  tone: FloatingTrayTone;
  /** The number on the minimised pill. */
  count: number;
  view: FloatingTrayView;
  onViewChange: (view: FloatingTrayView) => void;
  onClose: () => void;
  /** Tooltip on the close button. */
  closeTitle?: string;
  /** localStorage key for where the viewer moved it. */
  positionKey: string;
  defaultOffset?: TrayOffset;
  /** Shown under the title bar while expanded. */
  children?: React.ReactNode;
  /** Shown under the body while expanded. */
  footer?: React.ReactNode;
  /** Extra title-bar buttons, before expand, minimise and close. */
  tools?: React.ReactNode;
  /**
   * Lets the viewer resize the open window from its top-left corner (it is
   * anchored bottom-right, so that is the corner that moves). The size is
   * remembered beside the position; double-click the corner to undo it.
   */
  resizable?: boolean;
  className?: string;
}

function readPosition(key: string, fallback: TrayOffset): TrayOffset {
  try {
    return parseTrayOffset(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function readSize(key: string): TraySize | null {
  try {
    return parseTraySize(localStorage.getItem(`${key}.size`));
  } catch {
    return null;
  }
}

function saveSize(key: string, size: TraySize | null): void {
  try {
    if (size) localStorage.setItem(`${key}.size`, JSON.stringify(size));
    else localStorage.removeItem(`${key}.size`);
  } catch {
    // Storage full or blocked: the size holds until the window closes.
  }
}

function savePosition(key: string, offset: TrayOffset): void {
  try {
    localStorage.setItem(key, JSON.stringify(offset));
  } catch {
    // Storage full or blocked: the window still moves, it just will not remember.
  }
}

export const FloatingTray: React.FC<FloatingTrayProps> = ({
  label,
  summary,
  tone,
  count,
  view,
  onViewChange,
  onClose,
  closeTitle = 'Close',
  positionKey,
  defaultOffset = DEFAULT_TRAY_OFFSET,
  children,
  footer,
  tools,
  resizable = false,
  className,
}) => {
  const [offset, setOffset] = useState<TrayOffset>(() => readPosition(positionKey, defaultOffset));
  const [size, setSize] = useState<TraySize | null>(() => (resizable ? readSize(positionKey) : null));
  const tray = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; y: number; start: TrayOffset; moved: boolean } | null>(null);
  const resize = useRef<{ x: number; y: number; start: TraySize; chrome: number; latest: TraySize } | null>(null);

  const onResizeDown = (event: React.PointerEvent<HTMLElement>) => {
    const node = tray.current;
    if (event.button !== 0 || !node) return;
    event.preventDefault();
    const rect = node.getBoundingClientRect();
    const bodyHeight = body.current?.getBoundingClientRect().height ?? 0;
    const start = size ?? { width: rect.width, height: bodyHeight };
    resize.current = { x: event.clientX, y: event.clientY, start, chrome: rect.height - bodyHeight, latest: start };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onResizeMove = (event: React.PointerEvent<HTMLElement>) => {
    const state = resize.current;
    if (!state) return;
    const next = resizeTray(state.start, event.clientX - state.x, event.clientY - state.y,
      { width: window.innerWidth, height: window.innerHeight }, state.chrome);
    state.latest = next;
    setSize(next);
  };
  const onResizeUp = (event: React.PointerEvent<HTMLElement>) => {
    const state = resize.current;
    resize.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (state) saveSize(positionKey, state.latest);
  };

  // Keep the whole window on screen when it grows (list opened, rows arrive)
  // or the app window shrinks.
  const keepOnScreen = useCallback(() => {
    const node = tray.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    setOffset((current) => {
      const next = clampTrayOffset(current, rect, { width: window.innerWidth, height: window.innerHeight });
      return next.right === current.right && next.bottom === current.bottom ? current : next;
    });
  }, []);
  useLayoutEffect(keepOnScreen, [keepOnScreen, view]);
  useEffect(() => {
    window.addEventListener('resize', keepOnScreen);
    const node = tray.current;
    const observer = node && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(keepOnScreen) : null;
    if (node) observer?.observe(node);
    return () => {
      window.removeEventListener('resize', keepOnScreen);
      observer?.disconnect();
    };
  }, [keepOnScreen, view]);

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    drag.current = { x: event.clientX, y: event.clientY, start: offset, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    const node = tray.current;
    if (!state || !node) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    state.moved = true;
    const rect = node.getBoundingClientRect();
    setOffset(clampTrayOffset(dragTrayOffset(state.start, dx, dy), rect, { width: window.innerWidth, height: window.innerHeight }));
  };
  const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (state?.moved) savePosition(positionKey, offset);
  };
  const resetPosition = () => {
    setOffset(defaultOffset);
    savePosition(positionKey, defaultOffset);
  };

  const status =
    tone === 'busy' ? <Loader2 size={14} className="spin" />
      : tone === 'paused' ? <Pause size={14} />
        : tone === 'failed' ? <AlertCircle size={14} />
          : <CheckCircle2 size={14} />;
  const position = { right: offset.right, bottom: offset.bottom };

  if (view === 'minimized') {
    return (
      <button
        type="button"
        ref={(node) => { tray.current = node; }}
        className={`ui-tray-pill ui-tray-pill--${tone}${className ? ` ${className}-pill` : ''}`}
        style={position}
        onClick={() => onViewChange('collapsed')}
        aria-label={`${label}: ${summary}. Show`}
        title={summary}
      >
        {status}
        <span>{count}</span>
      </button>
    );
  }

  const open = view === 'open';
  const sized = open && resizable && size;
  return (
    <aside
      ref={(node) => { tray.current = node; }}
      className={`ui-tray ui-tray--${tone}${open ? ' ui-tray--open' : ''}${sized ? ' ui-tray--sized' : ''}${className ? ` ${className}` : ''}`}
      style={sized ? { ...position, width: size.width, maxWidth: 'none' } : position}
      aria-live="polite"
      aria-label={label}
    >
      {open && resizable ? (
        <span
          className="ui-tray__resize"
          aria-hidden
          title="Drag to resize. Double-click for the usual size."
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          onPointerCancel={onResizeUp}
          onDoubleClick={() => {
            setSize(null);
            saveSize(positionKey, null);
          }}
        />
      ) : null}
      <div
        className="ui-tray__head"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(event) => { if (!(event.target as Element).closest('button')) resetPosition(); }}
        title="Drag to move. Double-click to put it back in the corner."
      >
        <GripVertical size={13} className="ui-tray__grip" aria-hidden />
        <span className="ui-tray__status" aria-hidden>{status}</span>
        <span className="ui-tray__summary">{summary}</span>
        <span className="ui-tray__tools">
          {tools}
          <Button
            variant="ambient"
            iconOnly
            size="compact"
            icon={open ? ChevronDown : ChevronUp}
            aria-expanded={open}
            aria-label={open ? 'Hide the list' : 'Show the list'}
            title={open ? 'Hide the list' : 'Show the list'}
            onClick={() => onViewChange(open ? 'collapsed' : 'open')}
          />
          <Button variant="ambient" iconOnly size="compact" icon={Minus} aria-label="Minimise" title="Minimise" onClick={() => onViewChange('minimized')} />
          <Button variant="ambient" iconOnly size="compact" icon={X} aria-label="Close" title={closeTitle} onClick={onClose} />
        </span>
      </div>
      {open ? (
        <>
          <div
            ref={body}
            className="ui-tray__body"
            style={sized ? { height: size.height, maxHeight: 'none' } : undefined}
          >
            {children}
          </div>
          {footer ? <div className="ui-tray__foot">{footer}</div> : null}
        </>
      ) : null}
    </aside>
  );
};
