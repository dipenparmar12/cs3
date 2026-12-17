import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_THEME_STYLES,
  DEFAULT_APPEARANCE_PREFERENCES,
  SIDEBAR_AUTO_COLLAPSE_PX,
  SIDEBAR_AUTO_EXPAND_PX,
  parseAppearancePreferences,
  resolveAppearance,
  resolveSidebarLayout,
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
