import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTROLS_HIDE_CHOICES,
  CONTROLS_HOVER_FACTOR,
  CONTROLS_IDLE_FULLSCREEN_MS,
  CONTROLS_IDLE_WINDOWED_MS,
  CONTROLS_NEVER_HIDE,
  DEFAULT_CONTROLS_HIDE_DELAYS,
  evaluateControlsVisibility,
  idleTimeoutForMode,
  isRealPointerMove,
  parseHideDelay,
  shouldRevealControlsForKey,
  type ControlsVisibilityInput,
} from './controlsVisibility.ts';

function baseInput(overrides: Partial<ControlsVisibilityInput> = {}): ControlsVisibilityInput {
  return {
    controlsVisible: true,
    isPlaying: true,
    isFullscreen: false,
    dedicatedControls: false,
    isMini: false,
    hasError: false,
    hasOpenPanel: false,
    hasOpenMenu: false,
    isInteracting: false,
    isHoveringControls: false,
    hasVisibleFocusInControls: false,
    pointerInside: true,
    lastActivityAt: 10_000,
    now: 10_500,
    ...overrides,
  };
}

describe('controlsVisibility', () => {
  it('uses a shorter inactivity timeout in fullscreen than in windowed mode', () => {
    assert.equal(idleTimeoutForMode(true), CONTROLS_IDLE_FULLSCREEN_MS);
    assert.equal(idleTimeoutForMode(false), CONTROLS_IDLE_WINDOWED_MS);
    assert.ok(
      CONTROLS_IDLE_FULLSCREEN_MS < CONTROLS_IDLE_WINDOWED_MS,
      'fullscreen timeout must be strictly shorter than windowed timeout'
    );
  });

  it('auto-hides in fullscreen after the fullscreen timeout and hides cursor once hidden', () => {
    const before = evaluateControlsVisibility(
      baseInput({ isFullscreen: true, now: 10_000 + CONTROLS_IDLE_FULLSCREEN_MS - 1 })
    );
    assert.equal(before.shouldAutoHide, false);
    assert.equal(before.showControls, true);
    assert.equal(before.hideCursor, false);

    const atTimeout = evaluateControlsVisibility(
      baseInput({ isFullscreen: true, now: 10_000 + CONTROLS_IDLE_FULLSCREEN_MS })
    );
    assert.equal(atTimeout.shouldAutoHide, true);

    const afterHidden = evaluateControlsVisibility(
      baseInput({ isFullscreen: true, controlsVisible: false, now: 10_000 + CONTROLS_IDLE_FULLSCREEN_MS + 200 })
    );
    assert.equal(afterHidden.showControls, false);
    assert.equal(afterHidden.hideCursor, true);
  });

  it('uses the longer windowed timeout and keeps cursor visible in windowed mode', () => {
    // At fullscreen timeout, windowed controls must still remain visible.
    const atFsTime = evaluateControlsVisibility(
      baseInput({ isFullscreen: false, now: 10_000 + CONTROLS_IDLE_FULLSCREEN_MS })
    );
    assert.equal(atFsTime.shouldAutoHide, false);

    const atWindowedTime = evaluateControlsVisibility(
      baseInput({ isFullscreen: false, now: 10_000 + CONTROLS_IDLE_WINDOWED_MS })
    );
    assert.equal(atWindowedTime.shouldAutoHide, true);

    const hiddenWindowed = evaluateControlsVisibility(
      baseInput({ isFullscreen: false, controlsVisible: false, now: 10_000 + CONTROLS_IDLE_WINDOWED_MS + 100 })
    );
    assert.equal(hiddenWindowed.showControls, false);
    assert.equal(hiddenWindowed.hideCursor, false);
  });

  it('does not force hidden controls to appear when paused (quiet Spacebar / double-click pause)', () => {
    const quietPaused = evaluateControlsVisibility(
      baseInput({ controlsVisible: false, isPlaying: false, isFullscreen: true })
    );
    assert.equal(quietPaused.forcePinned, false);
    assert.equal(quietPaused.showControls, false);
    assert.equal(quietPaused.shouldAutoHide, false);
    assert.equal(quietPaused.hideCursor, true);
  });

  it('keeps already-visible controls open while paused, then hides once playing again', () => {
    const visiblePaused = evaluateControlsVisibility(
      baseInput({ controlsVisible: true, isPlaying: false, isFullscreen: true, now: 30_000 })
    );
    assert.equal(visiblePaused.showControls, true);
    assert.equal(visiblePaused.shouldAutoHide, false);

    const resumedIdle = evaluateControlsVisibility(
      baseInput({
        controlsVisible: true,
        isPlaying: true,
        isFullscreen: true,
        lastActivityAt: 30_000,
        now: 30_000 + CONTROLS_IDLE_FULLSCREEN_MS,
      })
    );
    assert.equal(resumedIdle.shouldAutoHide, true);
  });

  it('keeps controls visible during drag interaction, open menus/panels, errors, or keyboard focus', () => {
    const idleTime = 10_000 + CONTROLS_IDLE_WINDOWED_MS + 5_000;

    for (const patch of [
      { hasVisibleFocusInControls: true },
      { isInteracting: true },
      { hasOpenMenu: true },
      { hasOpenPanel: true },
      { hasError: true },
    ] as Array<Partial<ControlsVisibilityInput>>) {
      const verdict = evaluateControlsVisibility(
        baseInput({ isFullscreen: true, now: idleTime, ...patch })
      );
      assert.equal(verdict.showControls, true);
      assert.equal(verdict.shouldAutoHide, false);
      assert.equal(verdict.hideCursor, false);
    }

    // Force-pinned states reveal controls even if controlsVisible was false.
    for (const patch of [
      { isInteracting: true },
      { hasOpenMenu: true },
      { hasOpenPanel: true },
      { hasError: true },
    ] as Array<Partial<ControlsVisibilityInput>>) {
      const verdict = evaluateControlsVisibility(
        baseInput({ isFullscreen: true, controlsVisible: false, ...patch })
      );
      assert.equal(verdict.forcePinned, true);
      assert.equal(verdict.showControls, true);
      assert.equal(verdict.hideCursor, false);
    }
  });

  it('gives a pointer resting on the bars longer, but does not hold them open for good', () => {
    for (const [isFullscreen, timeout] of [
      [true, CONTROLS_IDLE_FULLSCREEN_MS],
      [false, CONTROLS_IDLE_WINDOWED_MS],
    ] as const) {
      const at = (elapsed: number) =>
        evaluateControlsVisibility(
          baseInput({ isFullscreen, isHoveringControls: true, now: 10_000 + elapsed })
        ).shouldAutoHide;
      assert.equal(at(timeout), false);
      assert.equal(at(timeout * CONTROLS_HOVER_FACTOR - 1), false);
      assert.equal(at(timeout * CONTROLS_HOVER_FACTOR), true);
    }
  });

  it('follows the delays the viewer chose, per mode', () => {
    const hideDelays = { fullscreen: 5_000, windowed: 2_000 };
    const hides = (isFullscreen: boolean, elapsed: number) =>
      evaluateControlsVisibility(baseInput({ isFullscreen, hideDelays, now: 10_000 + elapsed })).shouldAutoHide;
    assert.equal(hides(true, 4_999), false);
    assert.equal(hides(true, 5_000), true);
    assert.equal(hides(false, 1_999), false);
    assert.equal(hides(false, 2_000), true);
  });

  it('never hides when the viewer chose Never, even once the pointer leaves', () => {
    const hideDelays = { fullscreen: CONTROLS_NEVER_HIDE, windowed: CONTROLS_NEVER_HIDE };
    for (const isFullscreen of [true, false]) {
      for (const pointerInside of [true, false]) {
        const verdict = evaluateControlsVisibility(
          baseInput({ isFullscreen, pointerInside, hideDelays, now: 10_000_000 })
        );
        assert.equal(verdict.shouldAutoHide, false);
      }
    }
  });

  it('reads a stored delay, and falls back to the default for anything not on offer', () => {
    for (const mode of ['fullscreen', 'windowed'] as const) {
      assert.ok(CONTROLS_HIDE_CHOICES[mode].includes(DEFAULT_CONTROLS_HIDE_DELAYS[mode]));
      for (const ms of CONTROLS_HIDE_CHOICES[mode]) assert.equal(parseHideDelay(mode, String(ms)), ms);
      for (const bad of ['', null, undefined, 'soon', '-1', '7']) {
        assert.equal(parseHideDelay(mode, bad), DEFAULT_CONTROLS_HIDE_DELAYS[mode]);
      }
    }
  });

  it('pins dedicated/docked controls in windowed mode only, allowing fullscreen auto-hide', () => {
    const windowedDocked = evaluateControlsVisibility(
      baseInput({ dedicatedControls: true, isFullscreen: false, controlsVisible: false })
    );
    assert.equal(windowedDocked.forcePinned, true);
    assert.equal(windowedDocked.showControls, true);

    const fullscreenDocked = evaluateControlsVisibility(
      baseInput({
        dedicatedControls: true,
        isFullscreen: true,
        controlsVisible: true,
        now: 10_000 + CONTROLS_IDLE_FULLSCREEN_MS,
      })
    );
    assert.equal(fullscreenDocked.forcePinned, false);
    assert.equal(fullscreenDocked.shouldAutoHide, true);
  });

  it('hides controls immediately when pointer leaves while playing and unpinned', () => {
    const left = evaluateControlsVisibility(
      baseInput({ pointerInside: false, isPlaying: true, now: 10_100 })
    );
    assert.equal(left.shouldAutoHide, true);
  });

  it('rejects zero-delta synthetic mousemove events even when last pointer is null or controls are hidden', () => {
    const initialSynthetic = isRealPointerMove(
      { movementX: 0, movementY: 0, clientX: 400, clientY: 300 },
      null
    );
    assert.equal(initialSynthetic.real, false);
    assert.deepEqual(initialSynthetic.next, { x: 400, y: 300 });

    const repeatedSynthetic = isRealPointerMove(
      { movementX: 0, movementY: 0, clientX: 400, clientY: 300 },
      initialSynthetic.next
    );
    assert.equal(repeatedSynthetic.real, false);

    const realDelta = isRealPointerMove(
      { movementX: 2, movementY: 0, clientX: 402, clientY: 300 },
      repeatedSynthetic.next
    );
    assert.equal(realDelta.real, true);

    const positionFallback = isRealPointerMove(
      { clientX: 410, clientY: 305 },
      realDelta.next
    );
    assert.equal(positionFallback.real, true);

    const positionStatic = isRealPointerMove(
      { clientX: 410, clientY: 305 },
      positionFallback.next
    );
    assert.equal(positionStatic.real, false);
  });

  it('suppresses control reveal for Spacebar, K, and pure modifier keys while revealing for relevant keys', () => {
    for (const quiet of [' ', 'Spacebar', 'k', 'K', 'Shift', 'Control', 'Alt', 'Meta', '']) {
      assert.equal(shouldRevealControlsForKey(quiet), false, `expected ${JSON.stringify(quiet)} to stay quiet`);
    }
    for (const active of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'j', 'l', 'm', 'f', 's', 'o', 'e', 'v', 'Tab', 'Escape', '5', '>']) {
      assert.equal(shouldRevealControlsForKey(active), true, `expected ${JSON.stringify(active)} to reveal controls`);
    }
  });
});
