import React from 'react';
import { Rocket, ShieldCheck } from 'lucide-react';
import type { AppUpdateState } from '../../../electron/appUpdate/appUpdateService';
import { ChoiceCards, Switch } from '../ui';

/**
 * The first run's second page: the two things only the viewer can say, before
 * the tools and the optional content.
 *
 * Both are the switches Settings has, asked once here: Live TV & radio
 * (`live_beta`) and the update channel (`app_update_channel`). An answer given
 * before stands, so a viewer who turned live TV off sees it off.
 */
export const SetupChoices: React.FC<{
  live: boolean;
  onLive: (on: boolean) => void;
  channel: 'stable' | 'beta';
  onChannel: (channel: 'stable' | 'beta') => void;
  update: AppUpdateState | null;
  disabled: boolean;
}> = ({ live, onLive, channel, onChannel, update, disabled }) => (
  <>
    <section className="setup-choice" aria-label="Live TV and radio">
      <div className="setup-choice__row">
        <span>
          <strong>Live TV and radio</strong>
          <small>Free channels and stations, in the sidebar and in search. It is new, so some will not play yet.</small>
        </span>
        <Switch checked={live} disabled={disabled} onChange={onLive} label="Live TV and radio" />
      </div>
    </section>
    <section className="setup-choice" aria-label="Updates">
      <strong>Which updates do you want?</strong>
      <ChoiceCards
        label="Updates"
        value={channel}
        disabled={disabled}
        onChange={onChannel}
        options={[
          { value: 'stable', label: 'Stable', icon: <ShieldCheck size={16} />, hint: 'Tested versions only.' },
          { value: 'beta', label: 'Beta', icon: <Rocket size={16} />, hint: 'New features and fixes first. Can be rough.' },
        ]}
      />
      {update && !update.enabled && (
        <small>This build does not check for updates. Your answer is kept for one that does.</small>
      )}
    </section>
  </>
);
