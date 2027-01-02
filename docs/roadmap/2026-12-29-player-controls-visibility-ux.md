# Media Player Controls Visibility & Auto-Hide UX Specification

**Date:** 2026-12-29  
**Status:** Built & unit-tested (2026-12-29)  
**Updated 2027-01-02:** the defaults are now 1.5 s (fullscreen) and 3 s (windowed), both changeable in Settings → Playback, and a pointer resting on the bars doubles the timeout instead of pinning them. Where the text below says 2.5 s, 5.0 s or "pinned while hovering", this line wins.  
**Scope:** Main player (`VideoPlayer.tsx`), embedded native `mpv` overlay, trailer player (`TrailerPopup.tsx`), floating player (`FloatingPlayerWindow.tsx`), player menus (`HoverMenu.tsx`, `Menu.tsx`, `PlayerCopyMenu.tsx`), and shared pure visibility state machine (`controlsVisibility.ts`).

---

## 1. Problem Statement & Root-Cause Audit

Viewers reported that moving the mouse or pressing keys in the media player — especially in fullscreen mode — reveals the player controls, but the controls fail to automatically disappear after inactivity, leaving the top bar and transport controls permanently obstructing playback. Additionally, pausing or resuming via Spacebar or double-clicking the video canvas unnecessarily pops up all player chrome.

An audit of the shipped implementation (`desktop/src/components/VideoPlayer.tsx` and companion components) identified seven concrete root causes:

| # | Defect | Location | Mechanism |
|---|---|---|---|
| 1 | **Synthetic `mousemove` feedback loop** | `VideoPlayer.tsx:3697` | The comment at line 3629 states that zero-delta `mousemove` events are never activity, but line 3697 guards `if (!real && controlsVisible) return;`. The instant the idle timer sets `controlsVisible = false`, hiding controls / toggling `cursor: none` causes Chromium to emit a synthetic `mousemove` (`movementX: 0, movementY: 0`). Because `controlsVisible` is now `false`, the guard does **not** return, immediately calling `setControlsVisible(true)` and keeping controls permanently visible or flashing back on. Additionally, `isRealMove` returned `true` whenever `lastPointer.current === null`, even on zero-delta events. |
| 2 | **Stuck `isInteracting` lock** | `VideoPlayer.tsx:7347-7351`, `7557-7565` | `.player__seek` and `.player__volume` set `isInteracting = true` on `onPointerDown` and clear it only on their own `onPointerUp`, with no pointer capture, no `onPointerCancel`, and no window-level release listener. Releasing the pointer 1 px outside the slider permanently leaves `isInteracting = true` for the remainder of the session, pinning `keepControls = true` forever. |
| 3 | **Stuck `isHoveringControls` lock** | `VideoPlayer.tsx:6760-6761`, `7280-7281` | `<header>` and `<footer>` toggle `isHoveringControls` via `onMouseEnter`/`onMouseLeave`. Entering/exiting fullscreen or blurring the window shifts the bars away from the pointer without always dispatching `mouseleave`, leaving `isHoveringControls = true`. The `mpv` overlay portal (`overlayRef`) also lacked its own `onMouseEnter`/`onMouseLeave` bindings. |
| 4 | **Drifting / missing menu tracking** | `HoverMenu.tsx:67-69`, `PlayerCopyMenu.tsx:176-178`, `Menu.tsx` | `HoverMenu` calls `onOpenChange(false)` on initial mount (which can decrement `activeMenuCount` while another menu is open) and never cleans up on unmount if unmounted while open (permanently leaking `activeMenuCount > 0`). Meanwhile, `PlayerCopyMenu` declares unused `open` state while rendering `<Menu>` (which has no `onOpenChange` prop), so opening Options (`...`) or Saved menus did not keep controls pinned. |
| 5 | **Single timeout & fullscreen docked pinning** | `VideoPlayer.tsx:377, 3648` | A single `CONTROLS_IDLE_MS = 3_000` applied equally to fullscreen and windowed playback. In addition, `dedicatedControls` (`controlLayout === 'dedicated'`) pinned controls even in fullscreen mode. |
| 6 | **Spacebar & double-click reveal all controls** | `VideoPlayer.tsx:3654, 3748-3768, 5529, 5556-5557, 5764` | `!isPlaying` was included in `keepControls` (forcing `setControlsVisible(true)` on every pause), `onKey` called `revealControls()` unconditionally before inspecting the key, `handlePlayerPointerDown` called `revealControls(e)` on canvas clicks, and `handleSurfaceClick`/`handleSurfaceDoubleClick` explicitly called `revealControls()`. |
| 7 | **Programmatic focus re-triggers reveal & button focus sticks** | `VideoPlayer.tsx:5993, 8036` | `onFocusCapture={() => revealControls()}` fired whenever `playerElement()?.focus()` ran programmatically (after Spacebar, click, double-click, or panel close). Clicking the Fullscreen button left focus on the button without returning focus to the player root. |

Companion players (`TrailerPopup.tsx` and `FloatingPlayerWindow.tsx`) also relied on raw `setTimeout` chains without zero-delta movement filtering, mode-specific timeouts, or quiet Spacebar pause.

---

## 2. Expected UX Behavior & Standards

Modeled on established desktop/streaming player standards (VLC, YouTube, mpv) with CloudStream Desktop's explicit quiet-pause convention:

1. **Reveal on genuine activity**: Real mouse movement (non-zero pointer delta or position change) or relevant keyboard interactions reveal the top bar and bottom transport controls.
2. **Automatic hide during playback**: While media is playing and no control interaction/menu/panel/error is active, controls automatically fade out after inactivity.
3. **Mode-aware inactivity timeouts**:
   - **Fullscreen mode**: `2,500 ms` (2.5 s) — short, immersive viewing.
   - **Windowed mode**: `5,000 ms` (5.0 s) — noticeably longer for desktop accessibility and multitasking.
4. **Quiet pause / resume (CloudStream convention)**:
   - Pressing **Spacebar** (or **K**) to pause or resume does **not** force all player controls to appear when they are currently hidden.
   - Clicking or **double-clicking** the video surface does **not** force all player controls to appear when they are currently hidden.
   - If controls are *already visible* when pausing (e.g., the user moved the mouse or clicked the Pause button), they stay visible while paused so the user can inspect the timeline or settings, and automatically resume the idle countdown once playback resumes.
5. **Active interaction pinning**: Controls remain visible and never disappear while the user is:
   - Hovering over the top header or bottom control bar (while controls are visible).
   - Actively dragging/scrubbing the seek bar or volume slider.
   - Interacting with an open dropdown/hover menu, Options (`...`) menu, Saved menu, or any open player side panel (Episodes, Sources, Subtitles, Downloads, Skip Times).
   - Navigating controls via keyboard (`:focus-visible` inside `.player__top` or `.player__controls`).
   - Viewing a playback error overlay, or using the docked/dedicated control layout in windowed mode.
6. **Fullscreen cursor auto-hide**: In fullscreen mode, once controls are hidden after inactivity, the mouse cursor automatically hides (`cursor: none`) over the video surface (including the native `mpv` overlay). In windowed mode, the cursor stays usable when controls fade out. Any real mouse movement immediately restores both cursor and controls.
7. **Smooth, flicker-free transitions**: CSS opacity/visibility transitions (`0.22s–0.25s ease`) with zero synthetic-event bounce, zero stuck locks, and consistent behavior across HTML5 `<video>`, HLS/DASH, FFmpeg conversion, embedded native `mpv`, trailer popup, and floating player windows.

---

## 3. Interaction Rules Matrix

| Trigger / State | Controls Currently Hidden | Controls Currently Visible | Cursor (Fullscreen) |
|---|---|---|---|
| **Real mouse move** (`movementX/Y ≠ 0` or position changed) | Reveal controls, reset idle timer | Reset idle timer | Visible |
| **Synthetic mouse move** (`movementX/Y === 0`, same coords) | **Ignored** (stay hidden) | **Ignored** (do not reset timer) | Unchanged |
| **Pointer leaves player** (playing, unpinned) | Stay hidden | Hide cleanly | N/A |
| **Spacebar / `K`** (pause or resume) | **Stay hidden** (toggle play/pause quietly) | Stay visible; on resume, restart idle countdown | Stay hidden if controls hidden |
| **Single-click video canvas** (no side panel open) | **Stay hidden** (toggle play/pause quietly) | Toggle play/pause; on resume, restart idle countdown | Stay hidden if controls hidden |
| **Double-click video canvas** (toggle fullscreen) | **Stay hidden** | Toggle fullscreen; reset hover & restart mode timeout | Follows fullscreen + controls state |
| **Relevant keyboard shortcuts** (`←`/`→`, `J`/`L`, `↑`/`↓`, `M`, `0-9`, `Home`/`End`, `<`/`>`, `V`, `S`, `O`, `E`, `N`/`P`, `I`, `F`, `Tab`, etc.) | Reveal controls, reset idle timer | Reset idle timer | Visible |
| **Pure modifier keys** (`Shift`, `Control`, `Alt`, `Meta`) | Ignored | Ignored | Unchanged |
| **Hovering header / bottom controls** (while visible) | N/A (`pointer-events: none` when hidden) | Pinned visible until pointer leaves | Visible |
| **Dragging seek bar or volume slider** | Force-pinned visible | Pinned until pointerup / pointercancel / window blur | Visible |
| **Open menu / popover / side panel / error** | Force-pinned visible | Pinned until closed / cleared | Visible |
| **Keyboard `:focus-visible` inside controls** | Revealed via keyboard navigation | Pinned while focus remains on control | Visible |
| **Fullscreen idle ≥ 2.5 s** (playing, unpinned) | Stay hidden | Hide controls + hide cursor | **Hidden** |
| **Windowed idle ≥ 5.0 s** (playing, unpinned) | Stay hidden | Hide controls | Visible (windowed) |

---

## 4. Edge Cases & Invariants

1. **Invariant VIS-1 (Single hide decision-maker):** Controls hide only from the polled state machine (`evaluateControlsVisibility`), never from overlapping `setTimeout` chains that race against state transitions.
2. **Invariant VIS-2 (Synthetic event immunity):** A zero-movement `mousemove` (`movementX === 0 && movementY === 0` with unchanged or uninitialized coordinates) is **never** treated as user activity, regardless of whether `controlsVisible` is currently `true` or `false`.
3. **Invariant VIS-3 (Two-tier pinning):**
   - `forcePinned` (error, open side panel, open menu/popover, active drag interaction, or windowed dedicated layout) forces controls visible even if they were hidden.
   - `holdWhileVisible` (hovering controls, `:focus-visible` inside controls, or paused state `!isPlaying`) prevents auto-hiding while controls are *already* visible, but **never** forces hidden controls to appear.
4. **Invariant VIS-4 (No stuck interaction or menu counters):**
   - Any active `isInteracting` state attaches window-level `pointerup`, `pointercancel`, and `blur` listeners (across both main window and `mpv` overlay window) so releasing outside a slider can never lock `isInteracting = true`.
   - `HoverMenu` and `Menu` track their reported open state in a ref, emit `onOpenChange(true)` only on `false -> true`, and emit `onOpenChange(false)` on `true -> false` **and** on unmount if still open.
   - As a belt-and-suspenders guard, the poll loop also checks `doc.querySelector('[data-popover][data-on-media]')` so any portalled popover over the player keeps controls pinned even without manual callback wiring.
5. **Invariant VIS-5 (Hover & fullscreen geometry reset):** Changing fullscreen state, blurring the window, or hiding controls clears `isHoveringControls` so a layout shift cannot leave a stale hover lock.
6. **Invariant VIS-6 (Resume grace period):** When playback transitions from paused (`false`) to playing (`true`) while controls are already visible, `lastActivity` refreshes to `now` so controls fade out smoothly after the mode's idle timeout instead of vanishing immediately on the frame of resume.
7. **Invariant VIS-7 (Dedicated layout vs fullscreen):** `dedicatedControls` pins docked chrome only in windowed mode (`!isFullscreen && !isMini`). Entering fullscreen switches to immersive overlay behavior with auto-hide and cursor hiding; exiting fullscreen restores docked chrome.
8. **Invariant VIS-8 (Programmatic root focus is not activity):** `onFocusCapture` reveals controls only when focus enters an interactive element inside `.player__top` or `.player__controls`, never when the player container itself receives programmatic focus after a shortcut or click.

---

## 5. Implementation Approach

1. **Pure State Machine (`desktop/src/components/player/controlsVisibility.ts`)**:
   - Export `CONTROLS_IDLE_FULLSCREEN_MS = 2_500`, `CONTROLS_IDLE_WINDOWED_MS = 5_000`, `idleTimeoutForMode(isFullscreen)`.
   - Export `isRealPointerMove(sample, last)` returning `{ real, next }`.
   - Export `shouldRevealControlsForKey(key)` returning `false` for `' '`, `'k'`, `'K'`, and pure modifiers; `true` for relevant playback/navigation keys.
   - Export `evaluateControlsVisibility(input)` returning `{ showControls, hideCursor, shouldAutoHide, forcePinned, idleTimeoutMs }`.
2. **Unit Tests (`desktop/src/components/player/controlsVisibility.test.mts`)**:
   - Cover every rule and edge case using `node:assert/strict`: fullscreen vs windowed timeouts, synthetic zero-delta mousemove while hidden AND while visible, initial-null pointer zero-delta event, quiet Spacebar/`K` pause & resume, paused-with-controls-visible holding open, resume countdown, force-pinned vs hold-while-visible, fullscreen cursor hiding vs windowed cursor visibility, dedicated layout in windowed vs fullscreen, and pointer-leave behavior.
3. **Wire into `VideoPlayer.tsx` & Menus**:
   - Replace ad-hoc `keepControls`, `isRealMove`, `CONTROLS_IDLE_MS`, and poll interval with `controlsVisibility.ts`.
   - Fix `HoverMenu.tsx`, `Menu.tsx`, and `PlayerCopyMenu.tsx` for leak-free `onOpenChange`.
   - Add window + overlay `pointerup`/`pointercancel`/`blur` cleanup for `isInteracting` and hover reset on fullscreen/blur/hide.
   - Attach `onMouseEnter`/`onMouseLeave` on `overlayRef` for embedded `mpv`, and ensure `watchSurfacePointer` in `main.ts` stays responsive when the overlay window is focused.
   - Remove unconditional `revealControls()` from `onKey` top, `Space`/`K`, `handlePlayerPointerDown` (for video surface clicks), `handleSurfaceClick`, and `handleSurfaceDoubleClick`.
   - Scope `onFocusCapture` to controls chrome; return focus to player root after clicking the Fullscreen button.
   - Split `.player--idle` (controls hidden) and `.player--cursor-hidden` (fullscreen cursor hidden) in `sources.css`.
4. **Align Companion Players**:
   - Apply `controlsVisibility.ts` rules to `TrailerPopup.tsx` (fullscreen vs windowed timeouts, zero-delta move filter, quiet Spacebar/double-click, fullscreen cursor hiding) and `FloatingPlayerWindow.tsx` (zero-delta move filter, quiet Spacebar/click pause).

---

## 6. Acceptance Criteria

- [x] Moving the mouse or pressing a relevant key (seek, volume, mute, speed, subtitles, sources, episodes, etc.) reveals player controls in both fullscreen and windowed modes.
- [x] In fullscreen mode, controls and mouse cursor automatically hide after **2.5 s** of inactivity during playback with zero flickering or reappearance.
- [x] In windowed mode, controls automatically hide after **5.0 s** of inactivity during playback (or on pointer leave) without hiding the cursor unnecessarily.
- [x] Pressing **Spacebar** (or **K**) or **double-clicking** the video surface does **not** force hidden controls to appear.
- [x] Hovering over controls, dragging the seek bar or volume slider (even if released outside the slider), opening any menu/popover/side panel, or keyboard-focusing controls keeps controls visible until finished.
- [x] Embedded `mpv` overlay window behaves identically to HTML5 `<video>` playback.
- [x] All pure unit tests in `controlsVisibility.test.mts`, existing player suites, and `tsc -b` pass cleanly.
