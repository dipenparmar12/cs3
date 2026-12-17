import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  parseAppearancePreferences,
  resolveAppearance,
  resolveSidebarLayout,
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

function loadPreferences(): AppearancePreferences {
  try {
    return parseAppearancePreferences(localStorage.getItem(APPEARANCE_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_APPEARANCE_PREFERENCES };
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
  const prefs = loadPreferences();
  const signals = readSystemSignals();
  applyResolvedAppearanceToRoot(resolveAppearance(prefs, signals));
}

interface AppearanceContextValue {
  preferences: AppearancePreferences;
  resolved: ResolvedAppearance;
  sidebarLayout: ResolvedSidebarLayout;
  persistError: string | null;
  updatePreferences: (patch: Partial<Omit<AppearancePreferences, 'version'>>) => void;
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
  toggleSidebar: () => {},
  resetAppearance: () => {},
});

export const AppearanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [preferences, setPreferences] = useState<AppearancePreferences>(loadPreferences);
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
        setPreferences(parseAppearancePreferences(event.newValue));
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

  const save = useCallback((next: AppearancePreferences) => {
    setPreferences(next);
    try {
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next));
      setPersistError(null);
    } catch {
      setPersistError('Could not save appearance preference to local storage.');
    }
  }, []);

  const updatePreferences = useCallback(
    (patch: Partial<Omit<AppearancePreferences, 'version'>>) => {
      save({ ...preferences, ...patch, version: 1 });
    },
    [preferences, save]
  );

  const toggleSidebar = useCallback(() => {
    const nextMode = sidebarLayout === 'compact' ? 'expanded' : 'compact';
    save({ ...preferences, sidebarMode: nextMode, version: 1 });
  }, [preferences, save, sidebarLayout]);

  const resetAppearance = useCallback(() => {
    save({ ...DEFAULT_APPEARANCE_PREFERENCES });
  }, [save]);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      preferences,
      resolved,
      sidebarLayout,
      persistError,
      updatePreferences,
      toggleSidebar,
      resetAppearance,
    }),
    [preferences, resolved, sidebarLayout, persistError, updatePreferences, toggleSidebar, resetAppearance]
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
};

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}
