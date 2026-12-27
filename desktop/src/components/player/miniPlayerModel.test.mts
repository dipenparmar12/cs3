import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFloatingWindowBounds,
  filmLength,
  isPointerTap,
  isTextEntryTarget,
  minimizeTarget,
  resolveFloatingPresentation,
  shouldFloatWhileAway,
  shouldHandlePlayerKeydown,
  shouldYieldKeyToControl,
} from './miniPlayerModel.ts';

test('windows-level floating player suppresses the app-level mini player even when mini=true', () => {
  assert.equal(
    resolveFloatingPresentation({
      mini: true,
      hidden: false,
      isFloatingWindowOpen: true,
      isNativePipOpen: false,
    }),
    'windows'
  );

  assert.equal(
    resolveFloatingPresentation({
      mini: true,
      hidden: false,
      isFloatingWindowOpen: false,
      isNativePipOpen: true,
    }),
    'windows'
  );
});

test('app-level mini player renders only when mini=true, visible, and no OS-level window is open', () => {
  assert.equal(
    resolveFloatingPresentation({
      mini: true,
      hidden: false,
      isFloatingWindowOpen: false,
      isNativePipOpen: false,
    }),
    'app'
  );

  assert.equal(
    resolveFloatingPresentation({
      mini: true,
      hidden: true,
      isFloatingWindowOpen: false,
      isNativePipOpen: false,
    }),
    'none'
  );

  assert.equal(
    resolveFloatingPresentation({
      mini: false,
      hidden: false,
      isFloatingWindowOpen: false,
      isNativePipOpen: false,
    }),
    'none'
  );
});

test('keyboard shortcuts work inside focused app mini player but stay disarmed outside it', () => {
  assert.equal(
    shouldHandlePlayerKeydown({
      hidden: false,
      mini: true,
      isFocusInsidePlayer: true,
      isTextEntryTarget: false,
      isModalBlocking: false,
    }),
    true
  );

  assert.equal(
    shouldHandlePlayerKeydown({
      hidden: false,
      mini: true,
      isFocusInsidePlayer: false,
      isTextEntryTarget: false,
      isModalBlocking: false,
    }),
    false
  );

  assert.equal(
    shouldHandlePlayerKeydown({
      hidden: true,
      mini: false,
      isFocusInsidePlayer: true,
      isTextEntryTarget: false,
      isModalBlocking: false,
    }),
    false
  );

  assert.equal(
    shouldHandlePlayerKeydown({
      hidden: false,
      mini: false,
      isFocusInsidePlayer: false,
      isTextEntryTarget: true,
      isModalBlocking: false,
    }),
    false
  );
});

test('floating window bounds clamp cleanly inside display work area', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(computeFloatingWindowBounds(workArea), {
    x: 1920 - 440 - 24,
    y: 1040 - 248 - 24,
    width: 440,
    height: 248,
  });

  assert.deepEqual(
    computeFloatingWindowBounds(workArea, { x: 5000, y: -200, width: 120, height: 80 }),
    {
      x: 1920 - 280,
      y: 0,
      width: 280,
      height: 158,
    }
  );
});

test('pointer tap distinguishes small clicks from window drags', () => {
  assert.equal(isPointerTap(100, 100, 103, 104), true);
  assert.equal(isPointerTap(100, 100, 110, 100), false);
});

test('minimise has somewhere to go in every state of every style', () => {
  const playing = { isNativeEngine: false, started: true, interrupted: false, canOpenWindow: true };
  const loading = { ...playing, started: false, canOpenWindow: false };
  // The reported bug: with the separate window as the style, C and the button
  // did nothing until the film had started. The corner takes it until then.
  assert.equal(minimizeTarget({ ...loading, floatingMode: 'pip' }), 'app', 'finding, starting, being looked at');
  assert.equal(minimizeTarget({ ...playing, floatingMode: 'pip', started: false }), 'app', 'attached, no frame yet');
  assert.equal(minimizeTarget({ ...playing, floatingMode: 'pip', interrupted: true }), 'app', 'an error, a switch, privacy');
  assert.equal(minimizeTarget({ ...playing, floatingMode: 'pip', canOpenWindow: false }), 'app', 'a stream no window can take');
  assert.equal(minimizeTarget({ ...playing, floatingMode: 'pip', isNativeEngine: true }), 'app', 'mpv');
  // Once it plays, the style is honoured as before.
  assert.equal(minimizeTarget({ ...playing, floatingMode: 'pip' }), 'window');
  for (const floatingMode of ['mini', 'background'] as const) {
    assert.equal(minimizeTarget({ ...playing, floatingMode }), 'app');
    assert.equal(minimizeTarget({ ...loading, floatingMode }), 'app');
  }
});

test('the small player floats while the viewer is in another app, and only then', () => {
  const playing = {
    enabled: true,
    floatingMode: 'mini' as const,
    showingMini: true,
    isPlaying: true,
    isNativeEngine: false,
    protectedVideo: false,
    alreadyFloating: false,
  };
  assert.equal(shouldFloatWhileAway(playing), true);
  // Each condition alone keeps the film where it is.
  assert.equal(shouldFloatWhileAway({ ...playing, enabled: false }), false, 'setting off');
  assert.equal(shouldFloatWhileAway({ ...playing, floatingMode: 'background' }), false, 'audio only shows no picture');
  // With the separate window as the style, a corner player was minimised before
  // its film had started. That style has no switch: it always floats.
  assert.equal(shouldFloatWhileAway({ ...playing, floatingMode: 'pip' }), true);
  assert.equal(shouldFloatWhileAway({ ...playing, floatingMode: 'pip', enabled: false }), true);
  assert.equal(shouldFloatWhileAway({ ...playing, showingMini: false }), false, 'full player or hidden');
  assert.equal(shouldFloatWhileAway({ ...playing, isPlaying: false }), false, 'paused: nothing to watch');
  assert.equal(shouldFloatWhileAway({ ...playing, isNativeEngine: true }), false, 'mpv has no stream to hand over');
  assert.equal(shouldFloatWhileAway({ ...playing, protectedVideo: true }), false, 'privacy covers the video');
  assert.equal(shouldFloatWhileAway({ ...playing, alreadyFloating: true }), false, 'one floating window');
});

test('transport and volume range sliders never hijack arrow-key seeking after a click', () => {
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    assert.equal(
      shouldYieldKeyToControl({ key, onButton: false, onSlider: true, inSidePanel: false }),
      false,
      `${key} on player timeline/volume slider must run player shortcut`
    );
    assert.equal(
      shouldYieldKeyToControl({ key, onButton: false, onSlider: true, inSidePanel: true }),
      true,
      `${key} on a side-panel slider stays with the slider`
    );
  }
  assert.equal(shouldYieldKeyToControl({ key: 'Tab', onButton: false, onSlider: false }), true);
  assert.equal(shouldYieldKeyToControl({ key: ' ', onButton: true, onSlider: false }), true);
  assert.equal(shouldYieldKeyToControl({ key: 'Enter', onButton: true, onSlider: false }), true);
  assert.equal(shouldYieldKeyToControl({ key: 'ArrowRight', onButton: true, onSlider: false }), false);
});

test('isTextEntryTarget excludes range sliders, checkboxes and buttons while keeping text inputs', () => {
  assert.equal(isTextEntryTarget(null), false);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'range' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'button' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'BUTTON' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'SELECT' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true }), true);
});

test('a converted stream does not shorten the film to what has arrived', () => {
  const converted = { isConverted: true, offset: 26, known: 365 };
  assert.equal(filmLength(25, converted), 365);
  assert.equal(filmLength(25, { ...converted, known: 0 }), 51);
  assert.equal(filmLength(365, { ...converted, isConverted: false, offset: 0 }), 365);
  assert.equal(filmLength(Infinity, converted), null);
});
