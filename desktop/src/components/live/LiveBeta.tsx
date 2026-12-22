import React, { useEffect, useState } from 'react';
import { Tv, X } from 'lucide-react';
import { useAppUpdate } from '../../utils/useAppUpdate';
import { useLiveBeta } from '../../utils/useLiveBeta';
import { SettingGroup, SettingRow } from '../settings/SettingRow';
import { Button, Switch } from '../ui';

/** Asks once whether to try Live TV & radio. Any answer, closing included, is final here; Settings has the switch. */
export const LiveBetaNotice: React.FC<{ held: boolean; onTry: () => void }> = ({ held, onTry }) => {
  const [live, setLive] = useLiveBeta();
  const updateOffered = Boolean(useAppUpdate()?.available);
  const [settled, setSettled] = useState(false);

  // After the first-run questions, never on top of them.
  useEffect(() => {
    const read = () => void window.cloudstream?.getRegions?.().then((regions) => setSettled(!regions.needsSelection));
    read();
    return window.cloudstream?.onBootstrapProgress?.((progress) => {
      if (progress.phase !== 'needs-regions') read();
    });
  }, []);

  if (live !== '' || held || !settled || updateOffered) return null;
  return (
    <div className="toast ext-update-notice app-update-notice" role="status">
      <Tv size={15} aria-hidden />
      <span>
        <strong>Try Live TV &amp; radio?</strong> <span className="nav-tag">Beta</span>
        <span className="app-update-notice__hint">Free channels and stations. Some will not play yet.</span>
      </span>
      <Button size="compact" variant="ambient" onClick={() => void setLive(false)}>
        No thanks
      </Button>
      <Button size="compact" variant="prominent" onClick={() => void setLive(true).then(onTry)}>
        Try it
      </Button>
      <Button variant="ambient" iconOnly icon={X} className="ext-update-notice__close" aria-label="Close" title="Close" onClick={() => void setLive(false)} />
    </div>
  );
};

export const LiveBetaSetting: React.FC = () => {
  const [live, setLive] = useLiveBeta();
  return (
    <SettingGroup title="Live TV & radio" keywords="live tv radio channels stations iptv broadcast m3u beta">
      <SettingRow
        label="Live TV & radio (beta)"
        onReset={live === 'on' && (() => void setLive(false))}
        description="Adds free channels and stations to the sidebar and to search. Some will not play yet."
        hint="Your favourites, playlists and history are kept while this is off."
      >
        <Switch checked={live === 'on'} onChange={(on) => void setLive(on)} label="Live TV & radio (beta)" />
      </SettingRow>
    </SettingGroup>
  );
};
