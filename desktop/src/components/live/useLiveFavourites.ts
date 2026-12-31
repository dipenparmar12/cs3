import { useEffect, useState } from 'react';
import type { LiveChannel } from '../../types/live';
import { sameChannel } from './liveFilters';

const KEY = 'live_favourites';
/** Said after a change, so the live screen and the audio bar show the same hearts. */
const CHANGED = 'cs3:live-favourites';

/** The viewer's favourite channels and stations. */
export function useLiveFavourites() {
  const [favourites, setFavourites] = useState<LiveChannel[]>([]);

  useEffect(() => {
    const read = () =>
      void window.cloudstream?.getSetting(KEY, '[]').then((list) => {
        try {
          setFavourites(JSON.parse(list) as LiveChannel[]);
        } catch {
          setFavourites([]);
        }
      });
    read();
    window.addEventListener(CHANGED, read);
    return () => window.removeEventListener(CHANGED, read);
  }, []);

  const isFavourite = (channel: LiveChannel) => favourites.some((f) => sameChannel(f, channel));
  const toggleFavourite = (channel: LiveChannel) => {
    const next = isFavourite(channel)
      ? favourites.filter((f) => !sameChannel(f, channel))
      : [...favourites, { ...channel, programmes: undefined }];
    setFavourites(next);
    void window.cloudstream?.setSetting(KEY, JSON.stringify(next)).then(() => window.dispatchEvent(new Event(CHANGED)));
  };

  return { favourites, isFavourite, toggleFavourite };
}
