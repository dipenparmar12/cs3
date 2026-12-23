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
  /** Width of the expanded sidebar in CSS px, set by dragging its edge. */
  sidebarWidth: number;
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

/** The expanded sidebar's width (CSS px): default, and the range a drag may set. */
export const SIDEBAR_WIDTH_DEFAULT = 240;
export const SIDEBAR_WIDTH_MIN = 200;
export const SIDEBAR_WIDTH_MAX = 420;
/** The icons-only sidebar's width (CSS px); matches `--sidebar-width-compact`. */
export const SIDEBAR_WIDTH_COMPACT = 64;
/**
 * Where a drag of the sidebar's edge switches between icons and labels: a
 * drag narrower than this collapses it, a drag from icons past it expands it.
 * Between the icons width and the minimum, so neither end is a dead zone.
 */
export const SIDEBAR_COLLAPSE_SNAP_PX = 140;
/** How far one arrow key moves the edge. */
export const SIDEBAR_WIDTH_STEP = 16;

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
 * What anyone who never chose sees: Modern, light or dark with the system
 * (decided 2026-12-23; it was Classic Dark). A choice is never touched by a
 * change here, because only choices are stored (`AppearanceChoices`).
 */
export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  version: 1,
  appearance: 'system',
  style: 'glass',
  transparency: 'system',
  motion: 'system',
  sidebarMode: 'expanded',
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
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
 * What the viewer set themselves, and all that is stored. A field they never
 * touched is absent, so it keeps following the defaults: moving the sidebar is
 * not choosing a theme.
 *
 * Versions before 2026-12-23 stored every field on any change, the theme with
 * it. Such a record is read as chosen throughout: someone who picked Classic
 * Dark and someone who only moved the sidebar left the same record, and the
 * first must keep their look.
 */
export type AppearanceChoices = Partial<Omit<AppearancePreferences, 'version'>>;

const CHOICE_KEYS = ['appearance', 'style', 'transparency', 'motion', 'sidebarMode', 'sidebarWidth'] as const;

/** The stored choices, without anything missing, corrupt or unknown. */
export function parseAppearanceChoices(
  raw: string | null | undefined,
  registry: readonly ThemeStyleDefinition[] = BUILTIN_THEME_STYLES
): AppearanceChoices {
  if (!raw) return {};
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!stored || typeof stored !== 'object') return {};
  const valid = normalizeAppearancePreferences(stored, registry);
  const kept = CHOICE_KEYS.filter((key) => {
    const value = (stored as Record<string, unknown>)[key];
    // A width is pulled into range rather than dropped; anything else is either valid or not a choice.
    return key === 'sidebarWidth' ? typeof value === 'number' && Number.isFinite(value) : value !== undefined && value === valid[key];
  });
  return Object.fromEntries(kept.map((key) => [key, valid[key]])) as AppearanceChoices;
}

/** What to store, or null for nothing chosen: the record is then removed. */
export function serializeAppearanceChoices(choices: AppearanceChoices): string | null {
  const set = CHOICE_KEYS.filter((key) => choices[key] !== undefined);
  if (set.length === 0) return null;
  return JSON.stringify({ version: 1, ...Object.fromEntries(set.map((key) => [key, choices[key]])) });
}

/** The defaults with the viewer's own choices over them. */
export function preferencesFrom(choices: AppearanceChoices): AppearancePreferences {
  return { ...DEFAULT_APPEARANCE_PREFERENCES, ...choices, version: 1 };
}

/**
 * Parses and validates a raw persisted JSON string.
 * Missing, corrupt, or unknown values fall back to the defaults.
 */
export function parseAppearancePreferences(
  raw: string | null | undefined,
  registry: readonly ThemeStyleDefinition[] = BUILTIN_THEME_STYLES
): AppearancePreferences {
  return preferencesFrom(parseAppearanceChoices(raw, registry));
}

function normalizeAppearancePreferences(
  input: object,
  registry: readonly ThemeStyleDefinition[]
): AppearancePreferences {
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
    sidebarWidth: clampSidebarWidth(obj.sidebarWidth),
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

/** A stored or dragged width, made safe: whole pixels inside the allowed range. */
export function clampSidebarWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SIDEBAR_WIDTH_DEFAULT;
  return Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, value)));
}

export interface SidebarDragResult {
  layout: ResolvedSidebarLayout;
  /** The expanded width to keep. Unchanged by a collapse, so expanding again restores it. */
  width: number;
}

/**
 * Where a drag of the sidebar's edge leaves it.
 *
 * `startLayout` and `startWidth` are the sidebar when the drag began, `dx` how
 * far the edge moved (positive is wider). Dragging the labelled sidebar
 * narrower than {@link SIDEBAR_COLLAPSE_SNAP_PX} collapses it to icons and
 * keeps the width it had, so expanding brings that width back; dragging the
 * icons-only sidebar past the same point expands it to the dragged width.
 */
export function sidebarDragResult(
  startLayout: ResolvedSidebarLayout,
  startWidth: number,
  dx: number
): SidebarDragResult {
  const kept = clampSidebarWidth(startWidth);
  const from = startLayout === 'compact' ? SIDEBAR_WIDTH_COMPACT : kept;
  const proposed = from + (Number.isFinite(dx) ? dx : 0);
  if (proposed < SIDEBAR_COLLAPSE_SNAP_PX) return { layout: 'compact', width: kept };
  return { layout: 'expanded', width: clampSidebarWidth(proposed) };
}

/**
 * The sidebar's edge moved by keyboard: arrows step, Home and End jump to the
 * narrowest and widest. Stepping left from the narrowest collapses to icons;
 * stepping right from icons expands at the narrowest width.
 */
export function sidebarKeyResult(
  layout: ResolvedSidebarLayout,
  width: number,
  key: string
): SidebarDragResult | null {
  const kept = clampSidebarWidth(width);
  switch (key) {
    case 'ArrowLeft':
      if (layout === 'compact') return null;
      if (kept <= SIDEBAR_WIDTH_MIN) return { layout: 'compact', width: kept };
      return { layout: 'expanded', width: clampSidebarWidth(kept - SIDEBAR_WIDTH_STEP) };
    case 'ArrowRight':
      if (layout === 'compact') return { layout: 'expanded', width: kept };
      return { layout: 'expanded', width: clampSidebarWidth(kept + SIDEBAR_WIDTH_STEP) };
    case 'Home':
      return { layout: 'expanded', width: SIDEBAR_WIDTH_MIN };
    case 'End':
      return { layout: 'expanded', width: SIDEBAR_WIDTH_MAX };
    default:
      return null;
  }
}
