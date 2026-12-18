import React, { useRef } from 'react';
import {
  SIDEBAR_WIDTH_COMPACT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  sidebarDragResult,
  sidebarKeyResult,
  type ResolvedSidebarLayout,
  type SidebarDragResult,
} from '../theme/appearanceModel';

/** Movement under this many pixels is a click on the edge, not a drag. */
const CLICK_SLOP_PX = 3;

/**
 * The sidebar's right edge: drag to set its width, click to collapse or expand.
 *
 * As in most desktop apps with a resizable sidebar. Dragging narrower than the
 * snap point folds the sidebar to icons, dragging the icons out past it opens
 * the labels again (`sidebarDragResult`). The width is shown live while
 * dragging (`onPreview`) and saved once, on release (`onCommit`), so a drag is
 * one write rather than sixty a second.
 *
 * A `role="separator"` that takes focus: arrows step the width, Home and End
 * jump to the narrowest and widest, Enter or Space folds and unfolds.
 */
export const SidebarResizeHandle: React.FC<{
  layout: ResolvedSidebarLayout;
  width: number;
  onPreview: (result: SidebarDragResult | null) => void;
  onCommit: (result: SidebarDragResult) => void;
  onToggle: () => void;
}> = ({ layout, width, onPreview, onCommit, onToggle }) => {
  const drag = useRef<{ x: number; layout: ResolvedSidebarLayout; width: number; moved: boolean; last: SidebarDragResult } | null>(
    null
  );

  const end = (target: HTMLElement, pointerId: number, commit: boolean) => {
    const state = drag.current;
    drag.current = null;
    if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
    document.body.classList.remove('is-resizing-sidebar');
    onPreview(null);
    if (!state || !commit) return;
    if (state.moved) onCommit(state.last);
    else onToggle();
  };

  return (
    <div
      className="sidebar__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR_WIDTH_COMPACT}
      aria-valuemax={SIDEBAR_WIDTH_MAX}
      aria-valuenow={layout === 'compact' ? SIDEBAR_WIDTH_COMPACT : width}
      aria-valuetext={layout === 'compact' ? 'Icons only' : `${width} pixels wide`}
      tabIndex={0}
      title={layout === 'compact' ? 'Drag to widen, click to expand' : 'Drag to resize, click to collapse'}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { x: event.clientX, layout, width, moved: false, last: { layout, width } };
        document.body.classList.add('is-resizing-sidebar');
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!state) return;
        const dx = event.clientX - state.x;
        if (!state.moved && Math.abs(dx) < CLICK_SLOP_PX) return;
        state.moved = true;
        state.last = sidebarDragResult(state.layout, state.width, dx);
        onPreview(state.last);
      }}
      onPointerUp={(event) => end(event.currentTarget, event.pointerId, true)}
      onPointerCancel={(event) => end(event.currentTarget, event.pointerId, false)}
      onLostPointerCapture={(event) => {
        // Capture lost mid-drag (the window lost focus): keep what was shown,
        // but never read a press that did not move as a click.
        if (drag.current) end(event.currentTarget, event.pointerId, drag.current.moved);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onToggle();
          return;
        }
        const result = sidebarKeyResult(layout, width, event.key);
        if (!result) return;
        event.preventDefault();
        onCommit(result);
      }}
    >
      <span className="sidebar__resize-line" aria-hidden />
      <span className="sr-only">
        Narrowest {SIDEBAR_WIDTH_MIN} pixels; narrower folds the sidebar to icons.
      </span>
    </div>
  );
};
