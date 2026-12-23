import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ChevronLeft, Download, Globe2, SlidersHorizontal } from 'lucide-react';
import type { RegionState } from '../../../electron/cs3/bootstrap';
import type { RegionId } from '../../../electron/cs3/regions';
import type { BackupFileInfo } from '../../types/backup';
import type { OptionalDependencyId } from '../../types/dependencies';
import { backupClient } from '../../utils/backupClient';
import { describeError } from '../../utils/errors';
import { setAdultMode, useAdultState } from '../../utils/useAdultMode';
import { useAppUpdate } from '../../utils/useAppUpdate';
import { isDependencyBusy, useDependencies } from '../../utils/useDependencies';
import { rereadLiveBeta, useLiveBeta } from '../../utils/useLiveBeta';
import { RestoreDialog } from '../backup/RestoreDialog';
import { SharingLine } from '../sharing/SharingLine';
import { backupToOffer } from '../backup/restoreModel';
import { CrossRegionOption, RegionPicker } from './RegionPicker';
import { RegionExtensionReview } from './RegionExtensionReview';
import { SetupChoices } from './SetupChoices';
import { reviewChanges } from './regionReviewModel';
import type { RegionalPreview } from '../../../electron/cs3/bootstrap';
import { InfoHint } from '../settings/InfoHint';
import { Button, Checkbox, Dialog, DialogActions } from '../ui';

/**
 * Asked once, before anything is installed (PRD-54 §6): where the viewer's
 * content comes from. Pre-ticked from the system locale, so pressing Continue
 * without reading is still a sensible answer, and Skip stores that suggestion
 * so the question never becomes a wall.
 *
 * A second page asks for what no default can know (`SetupChoices`), with the
 * tools and the optional content. "Not now" is on the first page only: on the
 * second it would throw away the regions just chosen.
 *
 * Someone who comes back, to a new computer or after a reset, restores here
 * instead of answering. That ends the first run when the backup holds the
 * regions.
 *
 * Adult content sits under "Optional content", collapsed and off: it is
 * findable by anyone who looks, and asked of nobody who does not.
 *
 * What the regions will install is one line under them, opened on demand
 * (`RegionExtensionReview`): every extension by language, ticked as planned,
 * with video platforms listed last and unticked. "Download every repository"
 * is offered beside it for viewers who would rather fetch everything once.
 */
export const RegionOnboarding: React.FC = () => {
  const [state, setState] = useState<RegionState | null>(null);
  const [selected, setSelected] = useState<RegionId[]>([]);
  const adultState = useAdultState();
  // Untouched until the viewer ticks the box, so an existing `ask` or `on` survives Skip.
  const [adultChoice, setAdultChoice] = useState<boolean | null>(null);
  const adult = adultChoice ?? adultState.mode === 'on';
  const [crossRegion, setCrossRegion] = useState(true);
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  const [preview, setPreview] = useState<RegionalPreview | null>(null);
  const [downloadAll, setDownloadAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { items: depItems, install: installDeps } = useDependencies();
  const [selectedDeps, setSelectedDeps] = useState<Set<OptionalDependencyId>>(new Set());
  const [depsInitialized, setDepsInitialized] = useState(false);
  const touchedRef = useRef(false);
  const [page, setPage] = useState<'regions' | 'setup'>('regions');
  const [storedLive, setLiveBeta] = useLiveBeta();
  const update = useAppUpdate();
  // Untouched until answered, so what is stored survives.
  const [live, setLive] = useState<boolean | null>(null);
  const [channel, setChannel] = useState<'stable' | 'beta' | null>(null);
  const [offer, setOffer] = useState<{ file: BackupFileInfo; path?: string } | null>(null);
  const [restoring, setRestoring] = useState<{ path?: string } | null>(null);
  /** Counts restores, so what is said about sharing is read again: a backup can switch it off. */
  const [restores, setRestores] = useState(0);

  const optionalMissing = useMemo(
    () =>
      depItems.filter(
        (item) => item.canInstallInApp && item.state !== 'ready' && !isDependencyBusy(item.state)
      ),
    [depItems]
  );

  const effectiveSelectedDeps = useMemo(
    () => optionalMissing.filter((item) => selectedDeps.has(item.id)).map((item) => item.id),
    [optionalMissing, selectedDeps]
  );

  // Every tool is recommended, so each starts ticked once; anyone can untick one or press Not now.
  useEffect(() => {
    if (depsInitialized || depItems.length === 0) return;
    setDepsInitialized(true);
    setSelectedDeps(new Set(optionalMissing.map((item) => item.id)));
  }, [depItems, depsInitialized, optionalMissing]);

  const toggleDep = (id: OptionalDependencyId) => {
    setSelectedDeps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const load = useCallback(
    () =>
      window.cloudstream?.getRegions?.().then((next) => {
        setState(next);
        if (!touchedRef.current) {
          setSelected(next.selected);
          setCrossRegion(next.crossRegion);
        }
      }),
    []
  );

  useEffect(() => {
    const api = window.cloudstream;
    void load();
    return api?.onBootstrapProgress?.((progress) => {
      if (progress.phase === 'needs-regions') void load();
    });
  }, [load]);

  const asking = state?.needsSelection === true;
  useEffect(() => {
    if (!asking) return;
    void backupClient.overview()?.then((answer) => setOffer(answer.overview ? backupToOffer(answer.overview) : null), () => undefined);
  }, [asking]);

  const restore = restoring && (
    <RestoreDialog
      firstRun
      file={restoring.path}
      onRestored={() => {
        rereadLiveBeta();
        setRestores((count) => count + 1);
        void window.cloudstream?.updateDependencyReminderPrefs?.({ onboardingSeen: true, firstSeenAt: Date.now() });
      }}
      // Read again first: with the regions back, neither dialog has anything left to ask.
      onClose={() => void Promise.resolve(load()).finally(() => setRestoring(null))}
    />
  );
  if (!state?.needsSelection) return restore;

  const save = async (
    choice: RegionId[],
    depsToInstall: OptionalDependencyId[],
    review?: { include: string[]; exclude: string[]; downloadAll: boolean }
  ) => {
    const api = window.cloudstream;
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      // Adult first, so the run the regions start already knows the answer.
      if (adultChoice !== null && adultChoice !== (adultState.mode === 'on')) {
        await setAdultMode(adultChoice ? 'on' : 'off');
      }
      if (live !== null && live !== storedLive) await setLiveBeta(live);
      if (channel !== null && channel !== update?.channel) await api.setAppUpdateSettings({ channel });
      const result = await api.setRegions(choice, {
        crossRegion,
        include: review?.include,
        exclude: review?.exclude,
        downloadAll: review?.downloadAll,
      });
      if (!result.ok) throw new Error(result.error);
      // Mark onboarding completed and kick off any user-selected tools
      // asynchronously in the background without holding this dialog open.
      await api.updateDependencyReminderPrefs?.({
        onboardingSeen: true,
        firstSeenAt: Date.now(),
      });
      if (depsToInstall.length > 0) {
        void installDeps(depsToInstall);
      }
      setState(result.state);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  };

  const setup = page === 'setup';
  return (
    <>
      <Dialog
        step={page}
        title={setup ? 'Set up your app' : 'Where is your content from?'}
        description={setup ? 'Step 2 of 2. You can change all of this in Settings.' : 'Step 1 of 2'}
        icon={setup ? <SlidersHorizontal size={17} /> : <Globe2 size={17} />}
        size="lg"
        className="region-onboarding"
        // Left by a choice only: a stray Escape or click would make one for the viewer.
        dismissable={false}
        onClose={() => undefined}
        footer={
          <>
            {/* On both pages, and the same one, so an answer on the first still shows on the second. */}
            <SharingLine key={restores} />
            <DialogActions
              start={
                setup ? (
                  <Button variant="ambient" icon={ChevronLeft} disabled={busy} onClick={() => setPage('regions')}>
                    Back
                  </Button>
                ) : (
                  <Button variant="ambient" icon={Archive} disabled={busy} onClick={() => setRestoring({})}>
                    Restore a backup
                  </Button>
                )
              }
            >
              {!setup && <Button disabled={busy} onClick={() => void save(state.suggested, [])}>Not now</Button>}
              <Button
                variant="prominent"
                loading={busy}
                disabled={selected.length === 0}
                onClick={() =>
                  setup
                    ? void save(selected, effectiveSelectedDeps, {
                        ...reviewChanges(preview?.extensions ?? [], overrides),
                        downloadAll,
                      })
                    : setPage('setup')
                }
              >
                {setup ? 'Finish' : 'Next'}
              </Button>
            </DialogActions>
          </>
        }
      >
        {setup ? (
          <>
            <SetupChoices
              live={live ?? storedLive ?? true}
              onLive={setLive}
              channel={channel ?? update?.channel ?? 'stable'}
              onChannel={setChannel}
              update={update}
              disabled={busy}
            />

            {optionalMissing.length > 0 && (
              <section className="region-onboarding__deps" aria-label="Recommended download and playback tools">
                <div className="region-onboarding__deps-head">
                  <strong>
                    <Download size={14} aria-hidden /> Recommended tools
                  </strong>
                  <span>
                    Downloaded in the background while you use the app. Without them some videos lose sound or
                    quality, and some downloads fail.
                  </span>
                </div>
                <ul className="region-onboarding__deps-list">
                  {optionalMissing.map((item) => (
                    <li key={item.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selectedDeps.has(item.id)}
                          disabled={busy}
                          onChange={() => toggleDep(item.id)}
                        />
                        <span>
                          <strong>{item.title}</strong> — {item.benefit}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <details className="region-onboarding__optional">
              <summary>Optional content</summary>
              <label>
                <input type="checkbox" checked={adult} disabled={busy} onChange={(e) => setAdultChoice(e.target.checked)} />
                Include adult / 18+ content
              </label>
            </details>

            <p className="region-onboarding__next">
              Your extensions and tools are set up in the background. You can browse, search and play right away.
            </p>
          </>
        ) : (
          <>
            {offer && (
              <div className="region-onboarding__offer">
                <span>
                  {offer.file.reason === 'reset' ? 'The backup from before the reset' : 'A backup'} is on this computer,
                  from {new Date(offer.file.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.
                </span>
                <Button size="compact" onClick={() => setRestoring({ path: offer.path })}>
                  Restore it
                </Button>
              </div>
            )}

            <p className="region-onboarding__lead">
              Pick one or more regions. CloudStream installs their extensions, in their languages, and adds
              every other repository so it is one click away. You can change this any time in Settings.
            </p>

            <RegionPicker
              regions={state.regions}
              selected={selected}
              onChange={(next) => {
                touchedRef.current = true;
                setSelected(next);
              }}
              disabled={busy}
            />

            <CrossRegionOption
              regions={state.regions}
              selected={selected}
              checked={crossRegion}
              onChange={(next) => {
                touchedRef.current = true;
                setCrossRegion(next);
              }}
              disabled={busy}
            />

            <RegionExtensionReview
              selected={selected}
              crossRegion={crossRegion}
              overrides={overrides}
              onOverridesChange={setOverrides}
              onPreview={setPreview}
              disabled={busy}
            />

            <div className="region-onboarding__download-all">
              <Checkbox
                checked={downloadAll}
                disabled={busy}
                onChange={setDownloadAll}
                label="Also download every repository now"
                description="Everything else installs in the background, switched off, so later you only turn things on."
              />
              <InfoHint label="What downloading every repository does">
                Reads every repository in the catalogue and queues each extension that is not marked down,
                adult, a video platform or one you left out. Those in your languages are turned on; the rest
                are installed switched off. It runs on the Extensions queue, so you can keep using the app,
                and it can take a while and a few hundred megabytes on a slow connection.
              </InfoHint>
            </div>
          </>
        )}

        {error && <p className="region-onboarding__error">{error}</p>}
      </Dialog>
      {restore}
    </>
  );
};
