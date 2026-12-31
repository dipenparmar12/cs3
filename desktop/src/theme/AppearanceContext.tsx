import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  parseAppearanceChoices,
  preferencesFrom,
  resolveAppearance,
  resolveSidebarLayout,
  serializeAppearanceChoices,
  type AppearanceChoices,
  type AppearancePreferences,
  type ResolvedAppearance,
  type ResolvedSidebarLayout,
  type SystemAppearanceSignals,
} from './appearanceModel';

function readSystemSignals(): SystemAppearanceSignals {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return {
      prefersDark: true,
      prefersReducedMotion: false,
      prefersReducedTransparency: false,
      forcedColors: false,
      supportsBackdropFilter: true,
    };
  }
  const supportsBackdropFilter =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    (CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)'));

  return {
    prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
    prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    prefersReducedTransparency: window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
    forcedColors: window.matchMedia('(forced-colors: active)').matches,
    supportsBackdropFilter,
  };
}

function loadChoices(): AppearanceChoices {
  try {
    return parseAppearanceChoices(localStorage.getItem(APPEARANCE_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function applyResolvedAppearanceToRoot(resolved: ResolvedAppearance): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.appearance = resolved.palette;
  root.dataset.style = resolved.style;
  root.dataset.material = resolved.material;
  root.dataset.motion = resolved.motion;
  root.style.colorScheme = resolved.palette;
}

/**
 * Synchronously initializes the document root before React renders so there is
 * no wrong-palette flash on startup.
 */
export function initAppearanceBeforePaint(): void {
  applyResolvedAppearanceToRoot(resolveAppearance(preferencesFrom(loadChoices()), readSystemSignals()));
}

interface AppearanceContextValue {
  preferences: AppearancePreferences;
  resolved: ResolvedAppearance;
  sidebarLayout: ResolvedSidebarLayout;
  persistError: string | null;
  /** Stores these as the viewer's own choices; everything else keeps following the defaults. */
  updatePreferences: (patch: AppearanceChoices) => void;
  /** Forgets one choice, so it follows the default again. */
  resetPreference: (key: keyof AppearanceChoices) => void;
  toggleSidebar: () => void;
  resetAppearance: () => void;
}

const defaultResolved = resolveAppearance(DEFAULT_APPEARANCE_PREFERENCES, {
  prefersDark: true,
  prefersReducedMotion: false,
  prefersReducedTransparency: false,
  forcedColors: false,
  supportsBackdropFilter: true,
});

const AppearanceContext = createContext<AppearanceContextValue>({
  preferences: DEFAULT_APPEARANCE_PREFERENCES,
  resolved: defaultResolved,
  sidebarLayout: 'expanded',
  persistError: null,
  updatePreferences: () => {},
  resetPreference: () => {},
  toggleSidebar: () => {},
  resetAppearance: () => {},
});

export const AppearanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [choices, setChoices] = useState<AppearanceChoices>(loadChoices);
  const preferences = useMemo(() => preferencesFrom(choices), [choices]);
  const [signals, setSignals] = useState<SystemAppearanceSignals>(readSystemSignals);
  const [persistError, setPersistError] = useState<string | null>(null);
  const [sidebarLayout, setSidebarLayout] = useState<ResolvedSidebarLayout>(() =>
    resolveSidebarLayout(
      preferences.sidebarMode,
      typeof window !== 'undefined' ? window.innerWidth : 1440,
      'expanded'
    )
  );

  const resolved = useMemo(() => resolveAppearance(preferences, signals), [preferences, signals]);

  useEffect(() => {
    applyResolvedAppearanceToRoot(resolved);
  }, [resolved]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const id = window.requestAnimationFrame(() => {
      document.documentElement.classList.add('theme-ready');
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === APPEARANCE_STORAGE_KEY) {
        setChoices(parseAppearanceChoices(event.newValue));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const queries = [
      window.matchMedia('(prefers-color-scheme: dark)'),
      window.matchMedia('(prefers-reduced-motion: reduce)'),
      window.matchMedia('(prefers-reduced-transparency: reduce)'),
      window.matchMedia('(forced-colors: active)'),
    ];
    const onChange = () => setSignals(readSystemSignals());
    for (const q of queries) {
      q.addEventListener('change', onChange);
    }
    return () => {
      for (const q of queries) {
        q.removeEventListener('change', onChange);
      }
    };
  }, []);

  useEffect(() => {
    const updateLayout = () => {
      const width = typeof window !== 'undefined' ? window.innerWidth : 1440;
      setSidebarLayout((prev) => resolveSidebarLayout(preferences.sidebarMode, width, prev));
    };
    updateLayout();
    if (preferences.sidebarMode !== 'auto' || typeof window === 'undefined') return;
    window.addEventListener('resize', updateLayout);
    return () => window.removeEventListener('resize', updateLayout);
  }, [preferences.sidebarMode]);

  const save = useCallback((next: AppearanceChoices) => {
    setChoices(next);
    try {
      const record = serializeAppearanceChoices(next);
      if (record) localStorage.setItem(APPEARANCE_STORAGE_KEY, record);
      else localStorage.removeItem(APPEARANCE_STORAGE_KEY);
      setPersistError(null);
    } catch {
      setPersistError('Could not save appearance preference to local storage.');
    }
  }, []);

  const updatePreferences = useCallback(
    (patch: AppearanceChoices) => save({ ...choices, ...patch }),
    [choices, save]
  );

  const resetPreference = useCallback(
    (key: keyof AppearanceChoices) => {
      const rest = { ...choices };
      delete rest[key];
      save(rest);
    },
    [choices, save]
  );

  const toggleSidebar = useCallback(() => {
    save({ ...choices, sidebarMode: sidebarLayout === 'compact' ? 'expanded' : 'compact' });
  }, [choices, save, sidebarLayout]);

  const resetAppearance = useCallback(() => save({}), [save]);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      preferences,
      resolved,
      sidebarLayout,
      persistError,
      updatePreferences,
      resetPreference,
      toggleSidebar,
      resetAppearance,
    }),
    [preferences, resolved, sidebarLayout, persistError, updatePreferences, resetPreference, toggleSidebar, resetAppearance]
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
};

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}
