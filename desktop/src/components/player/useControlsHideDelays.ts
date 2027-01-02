import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_CONTROLS_HIDE_DELAYS, parseHideDelay, type ControlsHideDelays } from './controlsVisibility';

const KEYS: Record<keyof ControlsHideDelays, string> = {
  fullscreen: 'player_controls_hide_fullscreen_ms',
  windowed: 'player_controls_hide_windowed_ms',
};
/** Quick settings opens over a playing video, so a change has to reach that player at once. */
const CHANGED = 'cs3:controls-hide-delays';

/** How long the controls stay after the last activity, and how to change it. */
export function useControlsHideDelays(): [
  ControlsHideDelays,
  (mode: keyof ControlsHideDelays, ms: number) => Promise<void>,
] {
  const [delays, setDelays] = useState<ControlsHideDelays>(DEFAULT_CONTROLS_HIDE_DELAYS);

  useEffect(() => {
    let active = true;
    const read = async () => {
      const api = window.cloudstream;
      if (!api) return;
      try {
        const [fullscreen, windowed] = await Promise.all([
          api.getSetting(KEYS.fullscreen, ''),
          api.getSetting(KEYS.windowed, ''),
        ]);
        if (!active) return;
        setDelays({
          fullscreen: parseHideDelay('fullscreen', fullscreen),
          windowed: parseHideDelay('windowed', windowed),
        });
      } catch {
        // The defaults stand.
      }
    };
    const onChanged = () => void read();
    void read();
    window.addEventListener(CHANGED, onChanged);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, onChanged);
    };
  }, []);

  const change = useCallback(async (mode: keyof ControlsHideDelays, ms: number) => {
    setDelays((current) => ({ ...current, [mode]: ms }));
    await window.cloudstream?.setSetting(KEYS[mode], String(ms));
    window.dispatchEvent(new Event(CHANGED));
  }, []);

  return [delays, change];
}
