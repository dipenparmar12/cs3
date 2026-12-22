import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_THEME_STYLES,
  DEFAULT_APPEARANCE_PREFERENCES,
  SIDEBAR_AUTO_COLLAPSE_PX,
  SIDEBAR_AUTO_EXPAND_PX,
  SIDEBAR_COLLAPSE_SNAP_PX,
  SIDEBAR_WIDTH_COMPACT,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SIDEBAR_WIDTH_STEP,
  clampSidebarWidth,
  parseAppearancePreferences,
  resolveAppearance,
  resolveSidebarLayout,
  sidebarDragResult,
  sidebarKeyResult,
  type SystemAppearanceSignals,
  type ThemeStyleDefinition,
} from './appearanceModel.ts';

const DARK_FULL_SIGNALS: SystemAppearanceSignals = {
  prefersDark: true,
  prefersReducedMotion: false,
  prefersReducedTransparency: false,
  forcedColors: false,
  supportsBackdropFilter: true,
};

const LIGHT_FULL_SIGNALS: SystemAppearanceSignals = {
  ...DARK_FULL_SIGNALS,
  prefersDark: false,
};

test('missing or corrupt storage falls back to Classic Dark defaults', () => {
  assert.deepEqual(parseAppearancePreferences(null), DEFAULT_APPEARANCE_PREFERENCES);
  assert.deepEqual(parseAppearancePreferences(''), DEFAULT_APPEARANCE_PREFERENCES);
  assert.deepEqual(parseAppearancePreferences('{not-json'), DEFAULT_APPEARANCE_PREFERENCES);
  assert.deepEqual(
    parseAppearancePreferences(JSON.stringify({ appearance: 'neon', style: 'future' })),
    DEFAULT_APPEARANCE_PREFERENCES
  );
});

test('valid preferences round-trip and partial objects keep safe defaults', () => {
  const saved = parseAppearancePreferences(
    JSON.stringify({
      version: 1,
      appearance: 'system',
      style: 'glass',
      transparency: 'reduced',
      motion: 'reduced',
      sidebarMode: 'compact',
    })
  );
  assert.deepEqual(saved, {
    version: 1,
    appearance: 'system',
    style: 'glass',
    transparency: 'reduced',
    motion: 'reduced',
    sidebarMode: 'compact',
    sidebarWidth: 240,
  });

  const partial = parseAppearancePreferences(JSON.stringify({ style: 'glass' }));
  assert.equal(partial.style, 'glass');
  assert.equal(partial.appearance, 'dark');
  assert.equal(partial.sidebarMode, 'expanded');
});

test('system appearance tracks OS light/dark independently of style', () => {
  const prefs = { ...DEFAULT_APPEARANCE_PREFERENCES, appearance: 'system' as const, style: 'glass' };
  const darkResolved = resolveAppearance(prefs, DARK_FULL_SIGNALS);
  const lightResolved = resolveAppearance(prefs, LIGHT_FULL_SIGNALS);

  assert.equal(darkResolved.palette, 'dark');
  assert.equal(darkResolved.style, 'glass');
  assert.equal(darkResolved.material, 'full');

  assert.equal(lightResolved.palette, 'light');
  assert.equal(lightResolved.style, 'glass');
  assert.equal(lightResolved.material, 'full');
});

test('explicit light/dark ignores OS palette but respects OS accessibility signals', () => {
  const prefs = { ...DEFAULT_APPEARANCE_PREFERENCES, appearance: 'light' as const, style: 'glass' };
  const resolved = resolveAppearance(prefs, {
    ...DARK_FULL_SIGNALS,
    prefersReducedMotion: true,
    prefersReducedTransparency: true,
  });

  assert.equal(resolved.palette, 'light');
  assert.equal(resolved.material, 'reduced');
  assert.equal(resolved.materialDegraded, true);
  assert.equal(resolved.motion, 'reduced');
  assert.equal(resolved.motionDegraded, true);
});

test('forced colors or unsupported backdrop-filter forces solid material', () => {
  const prefs = { ...DEFAULT_APPEARANCE_PREFERENCES, style: 'glass' };
  const noBlur = resolveAppearance(prefs, { ...DARK_FULL_SIGNALS, supportsBackdropFilter: false });
  assert.equal(noBlur.material, 'solid');
  assert.equal(noBlur.materialDegraded, true);

  const forced = resolveAppearance(prefs, { ...DARK_FULL_SIGNALS, forcedColors: true });
  assert.equal(forced.material, 'solid');
  assert.equal(forced.materialDegraded, true);
  assert.equal(forced.forcedColors, true);
});

test('classic style always resolves to solid material without marking degraded', () => {
  const resolved = resolveAppearance(DEFAULT_APPEARANCE_PREFERENCES, DARK_FULL_SIGNALS);
  assert.equal(resolved.style, 'classic');
  assert.equal(resolved.material, 'solid');
  assert.equal(resolved.materialDegraded, false);
});

test('extensibility: a custom registered style resolves without editing views', () => {
  const customRegistry: ThemeStyleDefinition[] = [
    ...BUILTIN_THEME_STYLES,
    { id: 'mock-prism', label: 'Mock Prism', description: 'Test style', usesTransparency: true },
  ];
  const parsed = parseAppearancePreferences(JSON.stringify({ style: 'mock-prism' }), customRegistry);
  assert.equal(parsed.style, 'mock-prism');
  const resolved = resolveAppearance(parsed, DARK_FULL_SIGNALS, customRegistry);
  assert.equal(resolved.style, 'mock-prism');
  assert.equal(resolved.material, 'full');
});

test('sidebar auto mode uses hysteresis without oscillating', () => {
  assert.equal(resolveSidebarLayout('expanded', 800, 'compact'), 'expanded');
  assert.equal(resolveSidebarLayout('compact', 1920, 'expanded'), 'compact');
  assert.equal(resolveSidebarLayout('auto', SIDEBAR_AUTO_COLLAPSE_PX - 1, 'expanded'), 'compact');
  assert.equal(resolveSidebarLayout('auto', SIDEBAR_AUTO_EXPAND_PX, 'compact'), 'expanded');
  // In the hysteresis band, keep previous layout
  const mid = Math.floor((SIDEBAR_AUTO_COLLAPSE_PX + SIDEBAR_AUTO_EXPAND_PX) / 2);
  assert.equal(resolveSidebarLayout('auto', mid, 'expanded'), 'expanded');
  assert.equal(resolveSidebarLayout('auto', mid, 'compact'), 'compact');
});

test('sidebar width: a stored width survives a reload, a bad one falls back', () => {
  const saved = parseAppearancePreferences(JSON.stringify({ sidebarWidth: 312 }));
  assert.equal(saved.sidebarWidth, 312);
  // Older saves have no width: the default, not NaN.
  assert.equal(parseAppearancePreferences(JSON.stringify({ style: 'glass' })).sidebarWidth, SIDEBAR_WIDTH_DEFAULT);
  for (const bad of ['300', null, Number.NaN, Infinity, {}]) {
    assert.equal(parseAppearancePreferences(JSON.stringify({ sidebarWidth: bad })).sidebarWidth, SIDEBAR_WIDTH_DEFAULT);
  }
  // A hand-edited or out-of-range value is pulled into the range, in whole pixels.
  assert.equal(clampSidebarWidth(10), SIDEBAR_WIDTH_MIN);
  assert.equal(clampSidebarWidth(5000), SIDEBAR_WIDTH_MAX);
  assert.equal(clampSidebarWidth(250.6), 251);
});

test('sidebar drag: widening and narrowing stay inside the range', () => {
  assert.deepEqual(sidebarDragResult('expanded', 240, 60), { layout: 'expanded', width: 300 });
  assert.deepEqual(sidebarDragResult('expanded', 240, 900), { layout: 'expanded', width: SIDEBAR_WIDTH_MAX });
  // Narrower than the minimum but above the snap point: held at the minimum, still labelled.
  assert.deepEqual(sidebarDragResult('expanded', 240, -80), { layout: 'expanded', width: SIDEBAR_WIDTH_MIN });
  // No movement changes nothing (a press without a drag is a click, handled apart).
  assert.deepEqual(sidebarDragResult('expanded', 280, 0), { layout: 'expanded', width: 280 });
});

test('sidebar drag: past the snap point collapses, and keeps the width to come back to', () => {
  const collapsed = sidebarDragResult('expanded', 320, SIDEBAR_COLLAPSE_SNAP_PX - 320 - 1);
  assert.deepEqual(collapsed, { layout: 'compact', width: 320 });
  // Exactly at the snap point stays expanded.
  assert.equal(sidebarDragResult('expanded', 320, SIDEBAR_COLLAPSE_SNAP_PX - 320).layout, 'expanded');
});

test('sidebar drag: from icons, a short drag stays icons, a long one expands to the dragged width', () => {
  assert.deepEqual(sidebarDragResult('compact', 300, 20), { layout: 'compact', width: 300 });
  const toSnap = SIDEBAR_COLLAPSE_SNAP_PX - SIDEBAR_WIDTH_COMPACT;
  assert.deepEqual(sidebarDragResult('compact', 300, toSnap), { layout: 'expanded', width: SIDEBAR_WIDTH_MIN });
  assert.deepEqual(sidebarDragResult('compact', 300, 260 - SIDEBAR_WIDTH_COMPACT), { layout: 'expanded', width: 260 });
  // Dragging icons narrower does nothing odd.
  assert.deepEqual(sidebarDragResult('compact', 300, -50), { layout: 'compact', width: 300 });
});

test('sidebar keyboard: arrows step, ends jump, left past the minimum collapses', () => {
  assert.deepEqual(sidebarKeyResult('expanded', 240, 'ArrowRight'), { layout: 'expanded', width: 240 + SIDEBAR_WIDTH_STEP });
  assert.deepEqual(sidebarKeyResult('expanded', 240, 'ArrowLeft'), { layout: 'expanded', width: 240 - SIDEBAR_WIDTH_STEP });
  assert.deepEqual(sidebarKeyResult('expanded', SIDEBAR_WIDTH_MIN, 'ArrowLeft'), { layout: 'compact', width: SIDEBAR_WIDTH_MIN });
  assert.equal(sidebarKeyResult('compact', 300, 'ArrowLeft'), null);
  assert.deepEqual(sidebarKeyResult('compact', 300, 'ArrowRight'), { layout: 'expanded', width: 300 });
  assert.deepEqual(sidebarKeyResult('expanded', 300, 'Home'), { layout: 'expanded', width: SIDEBAR_WIDTH_MIN });
  assert.deepEqual(sidebarKeyResult('compact', 300, 'End'), { layout: 'expanded', width: SIDEBAR_WIDTH_MAX });
  assert.equal(sidebarKeyResult('expanded', 300, 'Enter'), null);
});
