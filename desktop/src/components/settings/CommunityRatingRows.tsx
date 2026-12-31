import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { CommunitySettings, CommunityState } from '../../types/community';
import { SettingRow } from './SettingRow';
import { ConfirmButton } from './ConfirmButton';
import { Button, Switch } from '../ui';

/**
 * Community source ratings (issue #38): what the viewer shares, whether other
 * viewers' ratings may order their sources, and the controls that undo both.
 *
 * Both switches default to off. Sharing is the viewer's own thumbs and the
 * same daily counts the local scores keep, under a random id that is replaced
 * when sharing is turned off; never titles, searches or anything that names
 * what they watched.
 *
 * Every row sits under Source scores' More options: they add to the scores
 * above them, and most viewers never open them.
 */
export const CommunityRatingRows: React.FC<{ onSay?: (message: string) => void }> = ({ onSay }) => {
  const [state, setState] = useState<CommunityState | null>(null);

  const load = useCallback(async () => {
    const response = await window.cloudstream?.getCommunityState?.();
    if (response?.ok) setState(response.state);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!state) return null;

  const update = async (patch: Partial<CommunitySettings>) => {
    const response = await window.cloudstream?.setCommunitySettings?.(patch);
    if (response?.ok) setState({ ...state, settings: response.settings });
    void load();
  };

  const unavailable =
    !state.configured && 'This build has no community service, so your ratings stay on this computer.';
  const sharingNote = state.paused
      ? 'Sharing is paused in private browsing and while adult content is allowed.'
      : state.settings.share
        ? state.pendingRows > 0
          ? `${state.pendingRows} count${state.pendingRows === 1 ? '' : 's'} waiting to be sent.`
          : state.lastSentAt
            ? 'Up to date.'
            : undefined
        : undefined;
  const ratingsNote = state.settings.useCommunity
    ? state.ratingsProviders > 0
      ? `Ratings for ${state.ratingsProviders} source${state.ratingsProviders === 1 ? '' : 's'}.`
      : 'No ratings downloaded yet.'
    : undefined;

  return (
    <>
      <SettingRow
        label="Share my ratings"
        onReset={state.settings.share && (() => void update({ share: false }))}
        level="advanced"
        unavailable={unavailable}
        description="Sends your thumbs and daily source counts to help other viewers."
        hint="Sent: the source’s name, its extension and repository, thumbs up or down with an optional reason, and daily counts of searches and plays that worked, failed, were watched for a while or were left at once. Never titles, searches, links, or anything that says what you watched. Sent under a random id that is replaced when you turn this off."
        note={sharingNote}
        keywords="community ratings thumbs vote crowd privacy send upload contribute other viewers"
      >
        <Switch
          checked={state.settings.share}
          onChange={(checked) => void update({ share: checked })}
          label="Share my ratings"
        />
      </SettingRow>
      <SettingRow
        label="Use other viewers’ ratings"
        onReset={state.settings.useCommunity && (() => void update({ useCommunity: false }))}
        level="advanced"
        unavailable={unavailable}
        keywords="community ratings thumbs crowd"
        description="Lets sources others rated well rank a little higher, once enough people have rated them."
        hint="Downloads one summary of ratings a day. Your own scores still count for more, and a source is never turned off because of what others said."
        note={ratingsNote}
      >
        <Switch
          checked={state.settings.useCommunity}
          onChange={(checked) => void update({ useCommunity: checked })}
          label="Use other viewers’ ratings"
        />
      </SettingRow>
      <SettingRow
        label="New id for shared ratings"
        level="advanced"
        unavailable={unavailable}
        keywords="start a new id anonymous"
        description="Future counts are sent under a new random id, unlinked from earlier ones."
      >
        <Button
          size="compact"
          variant="ambient"
          icon={RotateCcw}
          onClick={async () => {
            await window.cloudstream?.resetCommunity?.('identity');
            onSay?.('A new id will be used from now on.');
            void load();
          }}
        >
          New id
        </Button>
      </SettingRow>
      <SettingRow
        label="Erase my ratings"
        level="advanced"
        keywords="thumbs vote delete clear"
        description={`Forgets your thumbs on this computer${state.localVotes > 0 ? ` (${state.localVotes})` : ''} and anything not yet sent.`}
      >
        <ConfirmButton
          icon={Trash2}
          question="Erase your source ratings?"
          confirmLabel="Erase"
          onConfirm={async () => {
            await window.cloudstream?.resetCommunity?.('local');
            onSay?.('Your ratings were erased.');
            void load();
          }}
        >
          Erase…
        </ConfirmButton>
      </SettingRow>
    </>
  );
};
