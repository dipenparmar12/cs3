import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Select, Switch } from '../ui';
import { SettingRow } from './SettingRow';
import { useAppUpdate } from '../../utils/useAppUpdate';

/**
 * Settings → App updates (App Update PRD §7.2): the version and the last
 * check's result, Check now, channel, automatic checking, a skipped version.
 */
function describeResult(state: NonNullable<ReturnType<typeof useAppUpdate>>): string {
  if (!state.enabled) return 'This build does not check for updates (a development or test build).';
  if (state.checking) return 'Checking…';
  const when = state.lastCheckedAt ? ` Checked ${new Date(state.lastCheckedAt).toLocaleString()}.` : '';
  const result = state.lastResult;
  if (!result) return `Not checked yet.${when}`;
  if (result.kind === 'up-to-date') return `Up to date.${when}`;
  if (result.kind === 'available') return `Version ${result.version} is available.${when}`;
  return `Could not check: ${result.message}${when}`;
}

/** `brief` is the version line alone, for the end of All settings. */
export const AppUpdateSettings: React.FC<{ brief?: boolean }> = ({ brief = false }) => {
  const state = useAppUpdate();
  if (!state) return null;
  const download = state.download?.version === state.available?.version ? state.download : undefined;
  const ready = download?.phase === 'verified';
  return (
    <>
      <SettingRow
        label={state.current ? `CloudStream ${state.current}` : 'This version'}
        note={download?.message ?? describeResult(state)}
        keywords="update version new release"
      >
        {state.available && (
          <Button size="compact" variant="prominent" loading={download?.phase === 'downloading'}
            onClick={() => ready ? void window.cloudstream?.installAppUpdate() : void window.cloudstream?.downloadAppUpdate()}>
            {ready ? (state.restartSupported ? 'Restart to update' : 'Open update') : 'Download ' + state.available.version}
          </Button>
        )}
        {state.enabled && (
          <Button
            size="compact"
            icon={RefreshCw}
            loading={state.checking}
            onClick={() => void window.cloudstream?.checkAppUpdate?.()}
          >
            Check for updates
          </Button>
        )}
      </SettingRow>

      {!brief && <UpdateChoices state={state} />}
    </>
  );
};

const UpdateChoices: React.FC<{ state: NonNullable<ReturnType<typeof useAppUpdate>> }> = ({ state }) => (
    <>
      <SettingRow
        label="Update channel"
        onReset={state.channel !== 'stable' && (() => void window.cloudstream?.setAppUpdateSettings?.({ channel: 'stable' }))}
        description="Stable is the tested version. Beta gets fixes early but can be rough."
        hint="Stable is tested releases. Beta is builds of the next release, for trying fixes early; it can be rough. Switching back to Stable never installs an older version: it waits for the next stable one."
        keywords="beta stable preview channel"
      >
        <Select
          size="compact"
          aria-label="Update channel"
          value={state.channel}
          onChange={(e) =>
            void window.cloudstream?.setAppUpdateSettings?.({ channel: e.target.value === 'beta' ? 'beta' : 'stable' })
          }
          options={[
            { value: 'stable', label: 'Stable' },
            { value: 'beta', label: 'Beta' },
          ]}
        />
      </SettingRow>

      <SettingRow
        label="Check for updates automatically"
        onReset={!state.autoCheck && (() => void window.cloudstream?.setAppUpdateSettings?.({ autoCheck: true }))}
        description="Check GitHub releases after each launch and daily while the app stays open."
      >
        <Switch
          label="Check for updates automatically"
          checked={state.autoCheck}
          onChange={(autoCheck) => void window.cloudstream?.setAppUpdateSettings?.({ autoCheck })}
        />
      </SettingRow>

      <SettingRow label="Download updates automatically" onReset={!state.autoDownload && (() => void window.cloudstream?.setAppUpdateSettings?.({ autoDownload: true }))}
        description="Downloads and checks new versions in the background."
        unavailable={!state.autoCheck && 'Needs “Check for updates automatically”.'}>
        <Switch label="Download updates automatically" checked={state.autoDownload}
          onChange={(autoDownload) => void window.cloudstream?.setAppUpdateSettings?.({ autoDownload })} />
      </SettingRow>

      {state.skipped && (
        <SettingRow label="Skipped version" note={`${state.skipped} is not offered; a newer one will be.`}>
          <Button size="compact" variant="ambient" onClick={() => void window.cloudstream?.unskipAppUpdate?.()}>
            Offer it again
          </Button>
        </SettingRow>
      )}
    </>
);
