import React from 'react';
import { Loader2, Play, AlertTriangle, RefreshCw, ListVideo, Globe } from 'lucide-react';
import type { TorrentResult } from '../../types/torrent';
import { useIsDeveloper } from '../../utils/ExperienceModeContext';
import { plainMessage } from '../../utils/experienceMode';
import { Button } from '../ui';
import { useSettledPhase } from './useSettledPhase';
import { SourceExpansionMenu, providerCoverage, type SourceExpansionProps } from '../SourceExpansionMenu';

/**
 * What the viewer sees between pressing play and the picture appearing.
 *
 * The wait is unavoidable — sources have to be found and a swarm has to produce
 * leading bytes — but it does not have to be opaque or last as long as the
 * slowest indexer. Showing the count climbing tells the viewer the app is
 * working, and "Play now" hands them the decision about when enough is enough.
 * That is the behaviour Android has, and the reason watching something there
 * feels immediate while waiting on a spinner does not.
 */

interface SourceResolveOverlayProps extends SourceExpansionProps {
  onCancelSearch?: () => void;
  searchCancelled?: boolean;
  phase: 'searching' | 'starting' | 'error';
  sources: TorrentResult[];
  searched: number;
  totalIndexers: number;
  lastIndexerName?: string;
  searchDone: boolean;
  error?: string;
  title: string;
  episodeTitle?: string;
  /** Attempted sources that failed, so a failover is visible rather than silent. */
  attempts: Array<{ title: string; indexerName: string; error: string }>;
  onPlayNow: () => void;
  onOpenSources: () => void;
  onRetry: () => void;
  /**
   * The scoped search came up empty and the app widened by itself.
   *
   * Said out loud rather than left to be inferred from the counter jumping. The
   * wait triples at that moment, and a wait that changes length for no stated
   * reason is the shape of a hang — which is what this used to look like before
   * it was a wait at all, when it was a dead end with a button under it.
   */
  widened?: boolean;
  /**
   * The sources where this title was found have all failed, and the app is
   * looking everywhere else by itself. Standard mode's automatic failover.
   */
  retryingElsewhere?: boolean;
  /** Sources ruled out so far, for "trying link 3 of 12". */
  tried?: number;
  /** A provider whose links are being asked for again, by name. */
  refreshingOrigin?: string;
  /** Starts the whole attempt again. Standard mode's "Try again". */
  onRestart?: () => void;
  onBack: () => void;
}

/**
 * What the wait is called.
 *
 * The stages this app goes through are real and each one is a different thing
 * to be waiting on — a scope being resolved, fifteen scrapers answering, a
 * swarm producing leading bytes. Naming them is the right thing to do for
 * whoever is debugging a source and the wrong thing to put in front of someone
 * who pressed play: "Connecting to the swarm" asks them to know what a swarm
 * is in order to understand that the film is starting.
 *
 * So each stage has both spellings, and neither is a lie — the standard one is
 * the same fact at a coarser grain.
 */
function stageLabel(
  phase: 'searching' | 'starting',
  sourceCount: number,
  isDeveloper: boolean,
  tried = 0
): string {
  if (phase === 'starting') {
    if (isDeveloper) return 'Connecting to the swarm…';
    // The link being tried, as the Android player counts them. Once one has
    // failed this is what says the app is moving on rather than stuck.
    return tried > 0 && sourceCount > 0
      ? `Trying link ${Math.min(tried + 1, sourceCount)} of ${sourceCount}…`
      : 'Starting…';
  }
  if (sourceCount > 0) {
    return isDeveloper
      ? `${sourceCount} source${sourceCount === 1 ? '' : 's'} found`
      : `${sourceCount} link${sourceCount === 1 ? '' : 's'} found`;
  }
  return isDeveloper ? 'Searching for sources…' : 'Finding links…';
}

/** The failed attempts, one line per distinct reason, with who produced them. */
function summariseAttempts(attempts: SourceResolveOverlayProps['attempts']) {
  const byReason = new Map<string, { count: number; who: Set<string> }>();
  for (const a of attempts) {
    const reason = plainMessage(a.error).detail.trim();
    const row = byReason.get(reason) ?? { count: 0, who: new Set<string>() };
    row.count++;
    if (a.indexerName) row.who.add(a.indexerName);
    byReason.set(reason, row);
  }
  return [...byReason].map(([reason, row]) => ({ reason, count: row.count, who: [...row.who] }));
}

export const SourceResolveOverlay: React.FC<SourceResolveOverlayProps> = (props) => {
  const shown = useSettledPhase<SourceResolveOverlayProps['phase']>(props.phase, 'starting');
  return <SourceResolveView {...props} phase={shown} />;
};

const SourceResolveView: React.FC<SourceResolveOverlayProps> = ({
  phase,
  sources,
  searched,
  totalIndexers,
  lastIndexerName,
  searchDone,
  error,
  title,
  episodeTitle,
  attempts,
  onPlayNow,
  onOpenSources,
  onRetry,
  onWiden,
  canWiden,
  walk,
  onCancelSearch,
  searchCancelled,
  widened,
  retryingElsewhere,
  tried = 0,
  refreshingOrigin,
  onRestart,
  onBack,
}) => {
  const isDeveloper = useIsDeveloper();
  const coverage = searchDone && providerCoverage(walk);
  const expansion = searchDone && (
    <SourceExpansionMenu onWiden={onWiden} canWiden={canWiden} walk={walk} />
  );
  const stop = !searchDone && onCancelSearch && (
    <Button onClick={onCancelSearch}>Stop search</Button>
  );
  if (!isDeveloper) {
    const heading = episodeTitle ? `${title} — ${episodeTitle}` : title;
    if (phase === 'error') {
      return (
        <div className="player__overlay player__overlay--simple">
          <AlertTriangle size={32} />
          <p>{searchCancelled ? 'Search stopped' : canWiden ? 'No working link yet' : 'This title would not play right now.'}</p>
          <span className="muted">
            {coverage || (canWiden
              ? 'More providers are available for this title.'
              : sources.length ? 'Try another link or search again.' : 'No links were found. Try again later.')}
          </span>
          <div className="player__overlay-actions">
            {expansion}
            {stop}
            <Button variant="prominent" icon={RefreshCw} onClick={onRestart ?? onRetry}>Try again</Button>
            {sources.length > 0 && (
              <Button icon={ListVideo} onClick={onOpenSources}>Choose a link</Button>
            )}
            <Button onClick={onBack}>Back</Button>
          </div>
        </div>
      );
    }

    return (
      <div className="player__overlay player__overlay--simple">
        {(!searchDone || phase === 'starting') && <Loader2 className="spin" size={36} />}
        <p>{stageLabel(phase, sources.length, false, tried)}</p>
        <span className="muted">{heading}</span>
        {refreshingOrigin ? (
          // The provider that played before is asked first: say so, because a
          // known source being refreshed is not "searching" and not stuck.
          <span className="muted"><RefreshCw size={12} /> Refreshing {refreshingOrigin}…</span>
        ) : lastIndexerName?.startsWith('Refreshing ') && !searchDone ? (
          <span className="muted"><RefreshCw size={12} /> {lastIndexerName}…</span>
        ) : retryingElsewhere ? (
          <span className="muted">
            <Globe size={13} /> Those links did not play — looking in more places…
          </span>
        ) : widened && phase === 'searching' ? (
          <span className="muted">
            <Globe size={13} />{' '}
            {searchDone && sources.length > 0
              ? 'Found elsewhere by title — check it is the right one before playing.'
              : 'Looking for alternative sources…'}
          </span>
        ) : null}
        {phase === 'searching' && totalIndexers > 0 && !searchDone && (
          // The climbing count is what says the app is working rather than stuck.
          <span className="muted">Checked {searched} of {totalIndexers} places</span>
        )}
        {coverage && <span className="muted">{coverage}</span>}
        <div className="player__overlay-actions">
          {phase === 'searching' && sources.length > 0 && (
            // Android's "skip loading": stop waiting for the slowest sites and
            // start with the best of what has arrived.
            <Button variant="prominent" icon={Play} onClick={onPlayNow}>{searchDone ? 'Play now' : 'Skip and play'}</Button>
          )}
          {phase === 'searching' && sources.length > 0 && (
            <Button icon={ListVideo} onClick={onOpenSources}>Choose a link</Button>
          )}
          {phase === 'searching' && expansion}
          {stop}
          <Button onClick={onBack}>Back</Button>
        </div>
      </div>
    );
  }

  // Developer mode from here on: the stages by name, the failover list, and
  // every action, because the stop is the information.
  if (phase === 'error') {
    const groups = summariseAttempts(attempts);
    const total = Math.max(sources.length, attempts.length);
    return (
      <div className="player__overlay">
        <AlertTriangle size={36} />
        <p>{attempts.length > 0 ? `None of the ${total} source${total === 1 ? '' : 's'} started` : 'Could not start playback'}</p>
        {/* The original, verbatim — `plainMessage` keeps it as `detail`. */}
        {error && attempts.length === 0 && <span className="muted">{plainMessage(error).detail}</span>}

        {/* One line per distinct reason, not one per attempt: the same refusal
            repeated four times says it once, with a count. */}
        {groups.length > 0 && (
          <ul className="player__attempts">
            {groups.slice(0, 4).map((g) => (
              <li key={g.reason}>
                {g.count > 1 ? `${g.count}× ` : ''}{g.reason}
                {g.who.length > 0 && <span className="muted"> — {g.who.slice(0, 3).join(', ')}{g.who.length > 3 ? ` +${g.who.length - 3}` : ''}</span>}
              </li>
            ))}
          </ul>
        )}

        {coverage && <span className="muted">{coverage}</span>}
        <div className="player__overlay-actions">
          {sources.length > 0 && (
            <Button variant="prominent" icon={ListVideo} onClick={onOpenSources}>Choose a source ({sources.length})</Button>
          )}
          <Button icon={RefreshCw} onClick={onRetry}>Search again</Button>
          {expansion}
          {stop}
          <Button onClick={onBack}>Back</Button>
        </div>
      </div>
    );
  }

  const best = sources[0];

  return (
    <div className="player__overlay">
      {(!searchDone || phase === 'starting') && <Loader2 className="spin" size={36} />}

      <p>{stageLabel(phase, sources.length, true)}</p>
      {refreshingOrigin && <span className="muted"><RefreshCw size={12} /> Refreshing {refreshingOrigin}…</span>}

      <span className="muted">
        {episodeTitle ? `${title} — ${episodeTitle}` : title}
      </span>

      {/*
        The reason the wait just tripled: an unexplained change of length is the
        shape of a hang.
      */}
      {widened && phase === 'searching' && (
        <span className="muted">
          <Globe size={13} />{' '}
          {searchDone && sources.length > 0
            ? 'These sources were found by title. Check the release before playing.'
            : 'Checking additional providers…'}
        </span>
      )}

      {coverage && <span className="muted">{coverage}</span>}
      {phase === 'searching' && totalIndexers > 0 && !searchDone && (
        <span className="muted">
          Checked {searched} of {totalIndexers} places
          {lastIndexerName && !searchDone ? ` · last: ${lastIndexerName}` : ''}
        </span>
      )}

      {/* Naming the release that would start removes the gamble from pressing
          the button — the viewer can see it is a 1080p WEB-DL, not a CAM. */}
      {phase === 'searching' && best && (
        <span className="muted player__resolve-best">
          Best so far: {best.title}
        </span>
      )}

      <div className="player__overlay-actions">
        {phase === 'searching' && sources.length > 0 && (
          <>
            <Button variant="prominent" icon={Play} onClick={onPlayNow}>Play now</Button>
            <Button icon={ListVideo} onClick={onOpenSources}>Choose source</Button>
          </>
        )}
        {phase === 'searching' && expansion}
        {stop}
        <Button onClick={onBack}>Back</Button>
      </div>
    </div>
  );
};
