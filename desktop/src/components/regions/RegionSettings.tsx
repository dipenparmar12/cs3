import React, { useCallback, useEffect, useState } from 'react';
import type { RegionAffectedRepository, RegionState } from '../../../electron/cs3/bootstrap';
import { planRegionReset, type RegionId } from '../../../electron/cs3/regions';
import { describeError } from '../../utils/errors';
import { useFlash } from '../../utils/useFlash';
import { CrossRegionOption, RegionPicker } from './RegionPicker';
import { SettingFold } from '../settings/SettingRow';
import { Button } from '../ui';

/** Settings' line for the regions: which ones, and the editor under it when opened. */
export const RegionsSetting: React.FC = () => {
  const [names, setNames] = useState<string>();
  const load = useCallback(() => {
    void window.cloudstream?.getRegions?.().then(({ regions, selected }) =>
      setNames(regions.filter((region) => selected.includes(region.id)).map((region) => region.label.replace(/ \(.*\)/, '')).join(', '))
    );
  }, []);
  useEffect(load, [load]);
  return (
    <SettingFold
      label="Your regions"
      summary={names === '' ? 'None chosen' : names}
      description="Where your films and shows come from."
      hint="Adding a region sets up its repositories, extensions and providers in the background. Removing one never deletes anything, and anything you switched on or off yourself keeps your choice."
      keywords="region country language india global asia europe repositories extensions providers onboarding"
    >
      <RegionSettings onChanged={load} />
    </SettingFold>
  );
};

/**
 * Changing regions after the first run (PRD-54 §7).
 *
 * Adding a region sets up what it newly calls for, in the background. Removing
 * one deletes and disables nothing by itself: what it leaves behind is listed,
 * and turning those repositories off is the viewer's press — reversible, with
 * no archive deleted.
 */
export const RegionSettings: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [state, setState] = useState<RegionState | null>(null);
  const [selected, setSelected] = useState<RegionId[]>([]);
  const [affected, setAffected] = useState<RegionAffectedRepository[]>([]);
  const [crossRegion, setCrossRegion] = useState(true);
  const [busy, setBusy] = useState(false);
  const { message, flash } = useFlash();

  useEffect(() => {
    window.cloudstream?.getRegions?.().then((next) => {
      setState(next);
      setSelected(next.selected);
      setCrossRegion(next.crossRegion);
    });
  }, []);

  if (!state) return null;
  const changed =
    [...selected].sort().join() !== [...state.selected].sort().join() || crossRegion !== state.crossRegion;

  const save = async () => {
    const api = window.cloudstream;
    if (!api) return;
    setBusy(true);
    try {
      const result = await api.setRegions(selected, { crossRegion });
      if (!result.ok) throw new Error(result.error);
      setState(result.state);
      setSelected(result.state.selected);
      setCrossRegion(result.state.crossRegion);
      setAffected(result.affected);
      flash('Saved. Anything new is being set up in the background.', 4000);
      onChanged?.();
    } catch (cause) {
      flash(describeError(cause), 5000);
    } finally {
      setBusy(false);
    }
  };

  const resetToRegionDefaults = async () => {
    const api = window.cloudstream;
    if (!api || selected.length === 0) return;
    setBusy(true);
    try {
      const result = await api.setRegions(selected, { crossRegion });
      if (!result.ok) throw new Error(result.error);
      setState(result.state);
      setSelected(result.state.selected);
      setCrossRegion(result.state.crossRegion);
      setAffected([]);

      const treeResult = await api.getProviderTree();
      const tree = Array.isArray(treeResult?.tree) ? treeResult.tree : [];
      const plan = planRegionReset(tree, selected, crossRegion);

      if (plan.enableRepositories.length > 0) {
        await api.setRepositoriesEnabled(plan.enableRepositories, true);
      }
      if (plan.disableRepositories.length > 0) {
        await api.setRepositoriesEnabled(plan.disableRepositories, false);
      }
      if (plan.enableExtensions.length > 0) {
        await api.setExtensionsEnabled(plan.enableExtensions, true);
      }
      if (plan.disableExtensions.length > 0) {
        await api.setExtensionsEnabled(plan.disableExtensions, false);
      }
      if (plan.enableProviders.length > 0) {
        await api.setProvidersEnabled(plan.enableProviders, true);
      }
      if (plan.disableProviders.length > 0) {
        await api.setProvidersEnabled(plan.disableProviders, false);
      }

      flash(
        `Region defaults applied: ${plan.enableExtensions.length} extensions on, ${plan.disableExtensions.length} off. Every repository stays available.`,
        5000
      );
      onChanged?.();
    } catch (cause) {
      flash(describeError(cause), 5000);
    } finally {
      setBusy(false);
    }
  };

  const downloadAll = async () => {
    const api = window.cloudstream;
    if (!api?.downloadAllRepositories) return;
    setBusy(true);
    try {
      const result = await api.downloadAllRepositories();
      if (!result.ok) throw new Error(result.error);
      flash('Reading every repository. Installs follow on the Extensions queue.', 5000);
      onChanged?.();
    } catch (cause) {
      flash(describeError(cause), 5000);
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    const api = window.cloudstream;
    if (!api) return;
    setBusy(true);
    try {
      await api.setRepositoriesEnabled(
        affected.map((repo) => repo.url),
        false
      );
      flash(`Turned off ${affected.length} repositor${affected.length === 1 ? 'y' : 'ies'}.`, 4000);
      setAffected([]);
      onChanged?.();
    } catch (cause) {
      flash(describeError(cause), 5000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="region-settings">
      <RegionPicker regions={state.regions} selected={selected} onChange={setSelected} disabled={busy} />

      <CrossRegionOption
        regions={state.regions}
        selected={selected}
        checked={crossRegion}
        onChange={setCrossRegion}
        disabled={busy}
      />

      <div className="region-settings__actions">
        <Button
          size="compact"
          variant="prominent"
          loading={busy}
          disabled={busy || !changed || selected.length === 0}
          onClick={save}
        >
          Save
        </Button>
        {changed && (
          <Button
            size="compact"
            disabled={busy}
            onClick={() => {
              setSelected(state.selected);
              setCrossRegion(state.crossRegion);
            }}
          >
            Cancel
          </Button>
        )}
        <Button
          size="compact"
          variant="ambient"
          disabled={busy || selected.length === 0}
          onClick={resetToRegionDefaults}
          title="Turn on extensions in your regions' languages and turn off the rest. Repositories stay available, video platforms stay as you set them, and no archive is deleted."
        >
          Reset to region defaults
        </Button>
        <Button
          size="compact"
          variant="ambient"
          disabled={busy || state.needsSelection}
          onClick={downloadAll}
          title="Read every repository and install each eligible extension in the background: those in your languages on, the rest switched off. Video platforms and anything you left out are skipped."
        >
          Download every repository
        </Button>
        {message && <span className="region-settings__note">{message}</span>}
      </div>

      {affected.length > 0 && (
        <div className="region-settings__review">
          <strong>Set up for regions you removed</strong>
          <ul>
            {affected.map((repo) => (
              <li key={repo.url}>{repo.name}</li>
            ))}
          </ul>
          <div className="region-settings__actions">
            <Button size="compact" disabled={busy} onClick={turnOff}>
              Turn these off
            </Button>
            <Button size="compact" variant="ambient" disabled={busy} onClick={() => setAffected([])}>
              Keep them
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
