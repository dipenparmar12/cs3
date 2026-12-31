import React from 'react';
import { useLiveBeta } from '../../utils/useLiveBeta';
import { SettingGroup, SettingRow } from '../settings/SettingRow';
import { Switch } from '../ui';

export const LiveBetaSetting: React.FC = () => {
  const [live, setLive] = useLiveBeta();
  return (
    <SettingGroup title="Live TV & radio" keywords="live tv radio channels stations iptv broadcast m3u beta">
      <SettingRow
        label="Live TV & radio (beta)"
        onReset={live === false && (() => void setLive(true))}
        description="Free channels and stations in the sidebar and in search, with those of your extensions. Some will not play yet."
        hint="Your favourites, playlists and history are kept while this is off."
      >
        <Switch checked={live === true} onChange={(on) => void setLive(on)} label="Live TV & radio (beta)" />
      </SettingRow>
    </SettingGroup>
  );
};
