/**
 * Pure appearance preference model, validation, resolution and theme registry.
 *
 * Kept free of DOM/React imports so Node's type-stripping test runner can test
 * every migration, OS-signal override and fallback directly.
 */

export type ColorAppearance = 'system' | 'light' | 'dark';
export type ResolvedPalette = 'light' | 'dark';
export type BuiltInStyleId = 'classic' | 'glass';
export type TransparencyPreference = 'system' | 'reduced' | 'off';
export type ResolvedMaterial = 'solid' | 'reduced' | 'full';
export type MotionPreference = 'system' | 'reduced';
export type ResolvedMotion = 'normal' | 'reduced';
export type SidebarMode = 'expanded' | 'compact' | 'auto';
export type ResolvedSidebarLayout = 'expanded' | 'compact';

export interface AppearancePreferences {
  version: 1;
  appearance: ColorAppearance;
  style: string;
  transparency: TransparencyPreference;
  motion: MotionPreference;
  sidebarMode: SidebarMode;
}

export interface SystemAppearanceSignals {
  prefersDark: boolean;
  prefersReducedMotion: boolean;
  prefersReducedTransparency: boolean;
  forcedColors: boolean;
  supportsBackdropFilter: boolean;
}

export interface ResolvedAppearance {
  palette: ResolvedPalette;
  style: string;
  material: ResolvedMaterial;
  motion: ResolvedMotion;
  forcedColors: boolean;
  /** True when OS accessibility or capability lowered the requested glass effect. */
  materialDegraded: boolean;
  /** True when OS reduced-motion lowered the requested motion setting. */
  motionDegraded: boolean;
}

export interface ThemeStyleDefinition {
  id: string;
  label: string;
  description: string;
  usesTransparency: boolean;
}

export const APPEARANCE_STORAGE_KEY = 'cs3.appearance.v1';

/** Hysteresis thresholds for Auto sidebar mode (CSS px). */
export const SIDEBAR_AUTO_COLLAPSE_PX = 1080;
export const SIDEBAR_AUTO_EXPAND_PX = 1200;

export const BUILTIN_THEME_STYLES: readonly ThemeStyleDefinition[] = [
  {
    id: 'classic',
    label: 'Classic',
    description: 'Traditional desktop surfaces',
    usesTransparency: false,
  },
  {
    id: 'glass',
    label: 'Modern',
    description: 'Soft layered surfaces over calm ambient colour',
    usesTransparency: true,
  },
] as const;

/**
 * Default for existing installations (and safe fallback): preserves Classic Dark
 * and expanded navigation so an upgrade never silently changes a user's look.
 */
export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  version: 1,
  appearance: 'dark',
  style: 'classic',
  transparency: 'system',
  motion: 'system',
  sidebarMode: 'expanded',
};

const VALID_APPEARANCES = new Set<ColorAppearance>(['system', 'light', 'dark']);
const VALID_TRANSPARENCIES = new Set<TransparencyPreference>(['system', 'reduced', 'off']);
const VALID_MOTIONS = new Set<MotionPreference>(['system', 'reduced']);
const VALID_SIDEBAR_MODES = new Set<SidebarMode>(['expanded', 'compact', 'auto']);

export function getRegisteredStyle(
  id: string,
  registry: readonly ThemeStyleDefinition[] = BUILTIN_THEME_STYLES
): ThemeStyleDefinition | undefined {
  return registry.find((entry) => entry.id === id);
}

/**
 * Parses and validates a raw persisted JSON string (or object).
 * Missing, corrupt, or unknown values safely fall back to Classic Dark defaults.
 */
export function parseAppearancePreferences(
  raw: string | null | undefined,
  registry: readonly ThemeStyleDefinition[] = BUILTIN_THEME_STYLES
): AppearancePreferences {
  if (!raw) return { ...DEFAULT_APPEARANCE_PREFERENCES };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_APPEARANCE_PREFERENCES };
  }
  return normalizeAppearancePreferences(parsed, registry);
}

export function normalizeAppearancePreferences(
  input: unknown,
  registry: readonly ThemeStyleDefinition[] = BUILTIN_THEME_STYLES
): AppearancePreferences {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_APPEARANCE_PREFERENCES };
  }
  const obj = input as Record<string, unknown>;
  const appearance =
    typeof obj.appearance === 'string' && VALID_APPEARANCES.has(obj.appearance as ColorAppearance)
      ? (obj.appearance as ColorAppearance)
      : DEFAULT_APPEARANCE_PREFERENCES.appearance;

  const style =
    typeof obj.style === 'string' && getRegisteredStyle(obj.style, registry)
      ? obj.style
      : DEFAULT_APPEARANCE_PREFERENCES.style;

  const transparency =
    typeof obj.transparency === 'string' &&
    VALID_TRANSPARENCIES.has(obj.transparency as TransparencyPreference)
      ? (obj.transparency as TransparencyPreference)
      : DEFAULT_APPEARANCE_PREFERENCES.transparency;

  const motion =
    typeof obj.motion === 'string' && VALID_MOTIONS.has(obj.motion as MotionPreference)
      ? (obj.motion as MotionPreference)
      : DEFAULT_APPEARANCE_PREFERENCES.motion;

  const sidebarMode =
    typeof obj.sidebarMode === 'string' &&
    VALID_SIDEBAR_MODES.has(obj.sidebarMode as SidebarMode)
      ? (obj.sidebarMode as SidebarMode)
      : DEFAULT_APPEARANCE_PREFERENCES.sidebarMode;

  return {
    version: 1,
    appearance,
    style,
    transparency,
    motion,
    sidebarMode,
  };
}

/**
 * Resolves user preferences + OS accessibility/capability signals into the
 * concrete attributes applied to `document.documentElement`.
 */
export function resolveAppearance(
  prefs: AppearancePreferences,
  signals: SystemAppearanceSignals,
  registry: readonly ThemeStyleDefinition[] = BUILTIN_THEME_STYLES
): ResolvedAppearance {
  const palette: ResolvedPalette =
    prefs.appearance === 'system' ? (signals.prefersDark ? 'dark' : 'light') : prefs.appearance;

  const styleDef =
    getRegisteredStyle(prefs.style, registry) ??
    getRegisteredStyle(DEFAULT_APPEARANCE_PREFERENCES.style, registry) ??
    BUILTIN_THEME_STYLES[0];

  const motion: ResolvedMotion =
    prefs.motion === 'reduced' || signals.prefersReducedMotion ? 'reduced' : 'normal';
  const motionDegraded = prefs.motion === 'system' && signals.prefersReducedMotion;

  let material: ResolvedMaterial = 'solid';
  let materialDegraded = false;

  if (styleDef.usesTransparency) {
    if (prefs.transparency === 'off') {
      material = 'solid';
    } else if (signals.forcedColors || !signals.supportsBackdropFilter) {
      material = 'solid';
      materialDegraded = true;
    } else if (prefs.transparency === 'reduced') {
      material = 'reduced';
    } else if (signals.prefersReducedTransparency) {
      material = 'reduced';
      materialDegraded = true;
    } else {
      material = 'full';
    }
  }

  return {
    palette,
    style: styleDef.id,
    material,
    motion,
    forcedColors: signals.forcedColors,
    materialDegraded,
    motionDegraded,
  };
}

/**
 * Resolves the effective sidebar layout for a given mode, viewport width, and
 * previous layout (for hysteresis in `auto` mode).
 */
export function resolveSidebarLayout(
  mode: SidebarMode,
  viewportWidth: number,
  previousLayout: ResolvedSidebarLayout = 'expanded'
): ResolvedSidebarLayout {
  if (mode === 'expanded') return 'expanded';
  if (mode === 'compact') return 'compact';
  if (viewportWidth < SIDEBAR_AUTO_COLLAPSE_PX) return 'compact';
  if (viewportWidth >= SIDEBAR_AUTO_EXPAND_PX) return 'expanded';
  return previousLayout;
}
