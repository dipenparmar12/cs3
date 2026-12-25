import {
  linkFailedLabel,
  NEXT_LINK_LABEL,
  RETRYING_LABEL,
  searchEndedLabel,
  stageLabel,
} from '../../utils/resolveStage.ts';
import { placesChecked } from '../../utils/searchPause.ts';
import type { PlaybackSnapshot } from '../../../electron/playbackSession';

/**
 * What the small player says while it has no picture to show.
 *
 * The full player has an overlay per state, each with its own buttons. At
 * 420px there is room for one line, one detail and, when the app is waiting on
 * the viewer, one way back. The states are asked in the order the full player
 * ranks them, so the two never name different steps of one wait.
 */
export interface MiniStatusInput {
  isDeveloper: boolean;
  /** Another episode is being found. */
  switchingTo?: { season?: number; episode?: number; name?: string } | null;
  switchError?: string | null;
  /** The session, while it has no stream yet. */
  resolving?: {
    phase: 'searching' | 'starting' | 'playing' | 'error';
    sourceCount: number;
    searched: number;
    totalIndexers: number;
    lastIndexerName?: string;
    searchDone: boolean;
    searchCancelled?: boolean;
    canWiden?: boolean;
    goal?: PlaybackSnapshot['goal'];
    retryingElsewhere?: boolean;
    refreshingOrigin?: string;
    restoring?: boolean;
    tried?: number;
  } | null;
  /** The stream is being looked at before it is attached. */
  inspecting: boolean;
  /** The stream was refused; `retrying` and `moreToTry` say the app is still on it. */
  failure?: { dead?: boolean; retrying?: boolean; moreToTry?: boolean } | null;
  /** The native engine has the stream and no frame yet. */
  nativeOpening: boolean;
  buffering: boolean;
  /** A torrent that has stopped delivering. */
  stalled: boolean;
  /** A frame of this stream has been shown. */
  started: boolean;
}

export interface MiniStatus {
  label: string;
  detail?: string;
  tone: 'busy' | 'waiting' | 'error';
  /** Nothing happens until the viewer opens the player. */
  needsViewer?: boolean;
  /** Said for a moment first: a failure is often a beat before the next try. */
  settling?: string;
  /** The film is on screen; this is a mark over it rather than in its place. */
  overPicture?: boolean;
}

const busy = (label: string, detail?: string): MiniStatus => ({ label, detail, tone: 'busy' });
const failed = (label: string, settling?: string, detail?: string): MiniStatus => ({
  label,
  detail,
  settling,
  tone: 'error',
  needsViewer: true,
});

export function miniStatus(input: MiniStatusInput): MiniStatus | null {
  const { isDeveloper, switchingTo, resolving, failure } = input;

  if (switchingTo) {
    const { season, episode, name } = switchingTo;
    const place = season != null && episode != null ? `S${season} E${episode}` : undefined;
    return busy(`Loading ${place ?? name ?? 'the next one'}…`, place ? name : undefined);
  }
  if (input.switchError) return failed('That episode did not start', undefined, input.switchError);

  if (resolving) {
    const { phase, sourceCount, searched, totalIndexers, searchDone, tried } = resolving;
    if (phase === 'error') {
      return failed(searchEndedLabel(resolving), stageLabel('starting', sourceCount, isDeveloper, { tried }));
    }
    const label = stageLabel(phase === 'searching' ? 'searching' : 'starting', sourceCount, isDeveloper, {
      tried,
      restoring: resolving.restoring,
      asked: totalIndexers,
      asking: resolving.lastIndexerName?.startsWith('Asking ') ? resolving.lastIndexerName : undefined,
    });
    // Everybody has answered and the choice is the viewer's.
    if (phase === 'searching' && searchDone && sourceCount > 0) {
      return { label, detail: 'Open the player to choose one.', tone: 'waiting', needsViewer: true };
    }
    if (resolving.refreshingOrigin) return busy(label, `Refreshing ${resolving.refreshingOrigin}…`);
    if (resolving.retryingElsewhere) return busy(label, 'Looking in more places…');
    if (phase === 'searching' && totalIndexers > 1) {
      return busy(label, placesChecked(searched, totalIndexers, resolving.goal));
    }
    return busy(label);
  }

  if (input.inspecting) return busy('Getting it ready…');
  if (failure) {
    if (failure.retrying) return busy(RETRYING_LABEL);
    if (failure.moreToTry) return busy(NEXT_LINK_LABEL);
    return failed(linkFailedLabel(failure.dead, isDeveloper), RETRYING_LABEL);
  }
  if (input.nativeOpening) return busy('Getting it ready…');
  if (input.buffering) {
    if (input.stalled) return failed('Nothing is arriving from this link');
    return { ...busy('Buffering…'), overPicture: input.started || undefined };
  }
  return null;
}

/** A failure that has not stood still yet, said as the step it may turn out to be. */
export const settling = (status: MiniStatus): MiniStatus => busy(status.settling ?? status.label);
