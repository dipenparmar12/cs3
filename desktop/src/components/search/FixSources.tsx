/**
 * "Fix sources": the selected sources a search could not ask, what each needs,
 * and doing it for as many as the viewer ticks.
 *
 * The work is not this window's. Pressing the button starts it in the main
 * process and the window folds into the small one in the corner, so a hundred
 * downloads never stand between the viewer and the next search. The choosing
 * can be put aside as well, and is found as it was left. Drawn once for the
 * app, over whichever screen is open (`sourceFixStore.ts`).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Ban, CheckCircle2, Loader2, Minus, RotateCcw, Square, Wrench } from 'lucide-react';
import { Button, Checkbox, Chip, Dialog, DialogActions, SearchInput, SelectionToolbar } from '../ui';
import { FloatingTray, type FloatingTrayView } from '../ui/FloatingTray';
import { invertSelection } from '../../utils/tableModel';
import { describeError } from '../../utils/errors';
import { plainJobFailure } from '../extensions/jobFailure';
import { sourceFix, useSourceFix } from './sourceFixStore';
import {
  describeRun,
  findPlans,
  firstPicks,
  kindOf,
  SOURCE_KINDS,
  summarisePicks,
  whyStuck,
  withoutTitleAdvice,
  type SourceKind,
  type SourcePlan,
} from './fixSourcesModel';
import './fixSources.css';

const POSITION_KEY = 'cs3.fixSources.position';
/** Above the corner other background windows start in. */
const OFFSET = { right: 20, bottom: 72 };

export const FixSources: React.FC = () => {
  const { open, minimised, run } = useSourceFix();
  return (
    <>
      {open ? <Choosing key={open.join('\n')} providers={open} minimised={minimised} raised={run !== null} /> : null}
      {run ? <Running /> : null}
    </>
  );
};

const Choosing: React.FC<{ providers: readonly string[]; minimised: boolean; raised: boolean }> = ({ providers, minimised, raised }) => {
  const [plans, setPlans] = useState<SourcePlan[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [chosenKind, setKind] = useState<SourceKind | 'all'>('all');
  const [small, setSmall] = useState<FloatingTrayView>('collapsed');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const result = await window.cloudstream?.planProviderRecoveryBulk?.([...providers]);
        if (!result?.ok || !result.plans) throw new Error(result?.error ?? 'The extensions could not be asked about these.');
        if (!live) return;
        setPlans(result.plans);
        setPicked(firstPicks(result.plans));
      } catch (error) {
        if (!live) return;
        setPlans([]);
        setProblem(describeError(error));
      }
    })();
    return () => {
      live = false;
    };
  }, [providers]);

  const all = useMemo(() => plans ?? [], [plans]);
  const counts = useMemo(() => new Map(SOURCE_KINDS.map(({ id }) => [id, all.filter((plan) => kindOf(plan) === id).length])), [all]);
  // Its last row may just have been excluded.
  const kind = chosenKind !== 'all' && !counts.get(chosenKind) ? 'all' : chosenKind;
  const shown = useMemo(() => findPlans(all, query, kind), [all, query, kind]);
  const shownNames = shown.map((plan) => plan.provider);
  // Only what is on screen: a filter never lets a button act on rows it hides.
  const picks = summarisePicks(shown, picked);
  const pickedShown = shownNames.filter((name) => picked.has(name)).length;
  const kinds = SOURCE_KINDS.filter(({ id }) => (counts.get(id) ?? 0) > 0);
  const note = SOURCE_KINDS.find(({ id }) => id === kind)?.note;

  if (minimised) {
    const left = all.filter((plan) => !plan.excluded).length || providers.length;
    return (
      <FloatingTray
        label="Fix sources"
        summary={`Fix sources, ${left} left to choose from`}
        tone="paused"
        count={left}
        view={small}
        onViewChange={(next) => (next === 'open' ? sourceFix.minimise(false) : setSmall(next))}
        onClose={sourceFix.close}
        positionKey={`${POSITION_KEY}.choosing`}
        defaultOffset={raised ? { ...OFFSET, bottom: OFFSET.bottom + 56 } : OFFSET}
      />
    );
  }

  const fix = async () => {
    try {
      await sourceFix.start(picks.fix);
      sourceFix.close();
    } catch (error) {
      setProblem(describeError(error));
    }
  };
  const exclude = async () => {
    const names = new Set(picks.exclude);
    try {
      await sourceFix.exclude([...names]);
      if (names.size === all.length) return sourceFix.close();
      setPlans(all.map((plan) => (names.has(plan.provider) ? { ...plan, excluded: true } : plan)));
      setPicked(new Set([...picked].filter((name) => !names.has(name))));
    } catch (error) {
      setProblem(describeError(error));
    }
  };

  return (
    <Dialog
      size="lg"
      className="fix-sources"
      icon={<Wrench size={18} />}
      title="Fix sources"
      description={`${providers.length} of the sources you chose ${providers.length === 1 ? 'is' : 'are'} turned off or not installed. This runs in the background while you search.`}
      onClose={sourceFix.close}
      footer={
        <DialogActions>
          <Button variant="ambient" icon={Minus} onClick={() => sourceFix.minimise(true)} title="Keeps your ticks">Minimise</Button>
          <Button icon={Ban} disabled={picks.exclude.length === 0} onClick={() => void exclude()} title="Searches leave them out and stop warning about them. They are listed in Extensions, under Excluded">
            Exclude{picks.exclude.length > 0 ? ` ${picks.exclude.length}` : ''}
          </Button>
          <Button variant="prominent" icon={Wrench} disabled={picks.fix.length === 0} onClick={() => void fix()}>
            {picks.fix.length > 0 ? picks.label : 'Turn on'}
          </Button>
        </DialogActions>
      }
    >
      {problem ? <p className="fix-sources__error" role="alert"><AlertCircle size={14} aria-hidden /> {problem}</p> : null}
      {plans === null ? (
        <p className="fix-sources__wait"><Loader2 size={16} className="spin" aria-hidden /> Working out what each one needs…</p>
      ) : (
        <>
          <div className="fix-sources__find">
            <SearchInput variant="compact" value={query} onChange={setQuery} label="Search sources" meta={query ? `${shown.length} of ${all.length}` : undefined} />
            {kinds.length > 1 ? (
              <span className="fix-sources__kinds" role="group" aria-label="Show">
                <Chip size="compact" selected={kind === 'all'} onClick={() => setKind('all')}>All</Chip>
                {kinds.map((entry) => (
                  <Chip key={entry.id} size="compact" selected={kind === entry.id} count={counts.get(entry.id)} onClick={() => setKind(entry.id)}>{entry.label}</Chip>
                ))}
              </span>
            ) : null}
          </div>
          <SelectionToolbar
            count={pickedShown}
            total={shown.length}
            noun={['source', 'sources']}
            onSelectAll={() => setPicked(new Set([...picked, ...shownNames]))}
            onInvert={() => setPicked(new Set([...[...picked].filter((name) => !shownNames.includes(name)), ...invertSelection(picked, shownNames)]))}
            onSelectNone={() => setPicked(new Set([...picked].filter((name) => !shownNames.includes(name))))}
          >
            {picks.downloads > 0 ? <span className="dt__muted">{picks.downloads} to download</span> : note ? <span className="dt__muted">{note}</span> : null}
          </SelectionToolbar>
          <ul className="fix-sources__list">
            {shown.map((plan) => {
              const its = kindOf(plan);
              return (
                <li key={plan.provider}>
                  <Checkbox
                    checked={picked.has(plan.provider)}
                    onChange={(on) => {
                      const next = new Set(picked);
                      if (on) next.add(plan.provider);
                      else next.delete(plan.provider);
                      setPicked(next);
                    }}
                    label={
                      <span className="fix-sources__name">
                        {plan.provider}
                        {plan.extension && plan.extension.name !== plan.provider ? <span className="dt__muted">{plan.extension.name}</span> : null}
                      </span>
                    }
                    description={its === 'stuck' ? whyStuck(plan) : undefined}
                  />
                  <span className={`fix-sources__kind fix-sources__kind--${its}`}>{SOURCE_KINDS.find(({ id }) => id === its)!.label}</span>
                </li>
              );
            })}
            {shown.length === 0 ? <li className="dt__empty">{all.length === 0 ? 'Nothing to fix.' : 'No sources match.'}</li> : null}
          </ul>
        </>
      )}
    </Dialog>
  );
};

/** The run, in the corner, over whatever the viewer goes on to do. */
const Running: React.FC = () => {
  const run = useSourceFix().run!;
  const [view, setView] = useState<FloatingTrayView>('collapsed');
  const failed = run.failed.length;
  const done = run.fixed.length + failed;
  const waiting = run.asked.length - done - run.now.length - run.stopped.length;
  // Ended with something to read: it opens itself once.
  useEffect(() => {
    if (!run.running && failed > 0) setView('open');
  }, [run.running, failed]);

  return (
    <FloatingTray
      label="Fixing sources"
      summary={describeRun(run)}
      tone={run.running ? 'busy' : failed > 0 ? 'failed' : 'done'}
      count={run.running ? run.asked.length - done : run.fixed.length}
      view={view}
      onViewChange={setView}
      onClose={run.running ? () => setView('minimized') : sourceFix.dismiss}
      closeTitle={run.running ? 'Minimise. It carries on.' : 'Close'}
      positionKey={POSITION_KEY}
      defaultOffset={OFFSET}
      footer={
        run.running ? (
          <>
            <span className="ui-tray__hint">Keeps going if you leave this screen</span>
            {waiting > 0 ? <Button size="compact" icon={Square} onClick={sourceFix.stop}>Stop {waiting} waiting</Button> : null}
          </>
        ) : failed > 0 ? (
          <>
            <Button size="compact" variant="ambient" icon={Ban} onClick={() => void sourceFix.exclude(run.failed.map((entry) => entry.provider)).then(sourceFix.dismiss)}>
              Exclude {failed === 1 ? 'it' : `these ${failed}`}
            </Button>
            <Button size="compact" icon={RotateCcw} onClick={() => void sourceFix.start(run.failed.map((entry) => entry.provider))}>Try again</Button>
          </>
        ) : null
      }
    >
      <ul className="ui-tray__list">
        {run.now.map((name) => (
          <li key={name} className="fix-run fix-run--running">
            <span className="fix-run__icon" aria-hidden><Loader2 size={13} className="spin" /></span>
            <span className="fix-run__main"><span className="fix-run__name">{name}</span></span>
          </li>
        ))}
        {run.failed.map((entry) => (
          <li key={entry.provider} className="fix-run fix-run--failed">
            <span className="fix-run__icon" aria-hidden><AlertCircle size={13} /></span>
            <span className="fix-run__main">
              <span className="fix-run__name">{entry.provider}</span>
              <span className="fix-run__why" title={entry.error}>{plainJobFailure(withoutTitleAdvice(entry.error))}</span>
            </span>
          </li>
        ))}
        {run.fixed.map((name) => (
          <li key={name} className="fix-run fix-run--done">
            <span className="fix-run__icon" aria-hidden><CheckCircle2 size={13} /></span>
            <span className="fix-run__main"><span className="fix-run__name">{name}</span></span>
          </li>
        ))}
      </ul>
    </FloatingTray>
  );
};
