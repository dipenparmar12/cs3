import React, { useCallback } from 'react';
import { Button } from '../ui';
import { useFlash } from '../../utils/useFlash';
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  Download,
  Link2,
  List,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { SourceCapabilityModel } from '../../types/media';
import type { TorrentResult } from '../../types/torrent';
import { CopyErrorButton } from '../CopyErrorButton';
import { ExternalPlayerFallback } from './ExternalPlayerFallback';
import { provenanceChain, sourceAddress, type SourceProvenance } from '../../utils/sourceExport';
import { plainMessage } from '../../utils/experienceMode';
import { useIsDeveloper } from '../../utils/ExperienceModeContext';
import { linkFailedLabel, NEXT_LINK_LABEL, RETRYING_LABEL } from '../../utils/resolveStage';
import { useSettledPhase } from './useSettledPhase';

/**
 * The one surface shown when a stream will not play.
 *
 * There used to be two. `NativeEngineStage` rendered its own full-bleed
 * `.player__overlay` on an mpv failure *and* reported the same failure up
 * through `onError`, which made `VideoPlayer` render its error overlay too —
 * two translucent black panels stacked, each dimming the other, with two
 * different messages about one failure legible through each other. Both were
 * also painted under the native stage, which sits at a higher `z-index`, so on
 * the engine that fails most interestingly neither could be read at all.
 *
 * One owner fixes both halves: the engine reports, this renders, and there is
 * no second overlay to collide with.
 *
 * **A failure to *play* is not a failure to *fetch*.** That distinction is the
 * reason this offers a download at all: a 10-bit HEVC file with Dolby audio
 * behind a slow CDN can be impossible to decode here and perfectly ordinary to
 * download, and every report of "it will not play" from a source that would
 * have downloaded fine was a dead end we put in front of the viewer ourselves.
 * So the actions are ordered by what is most likely to actually get them the
 * film: download it, try another source, convert it, hand it to another player.
 */

type PlaybackErrorPanelProps = {
  message: string;
  title: string;
  episodeTitle?: string;
  streamUrl: string;
  capability: SourceCapabilityModel | null;
  activeSource?: TorrentResult | null;
  provenance?: SourceProvenance;
  /** How far the automatic failover has got, so "given up" reads differently to "still trying". */
  attempts?: { tried: number; total: number };
  /** True when mpv was holding the stream, which makes converting here a real alternative. */
  isNativeEngine?: boolean;
  /** The source is gone, not merely undecodable — no player and no downloader can help. */
  dead?: boolean;
  /** A second way of playing this same source is being tried right now. */
  retrying?: boolean;
  onDownload?: () => void;
  onChooseAnother: () => void;
  /** Forces the ffmpeg ladder in this window. Only meaningful off the native engine. */
  onConvertHere?: () => void;
};

/**
 * Holds the card back for a moment. A failed source is usually followed at once
 * by the next attempt, and drawing "This source would not play" for that beat
 * is the flicker; only an error that stays is shown.
 */
export const PlaybackErrorPanel: React.FC<PlaybackErrorPanelProps> = (props) => {
  const shown = useSettledPhase<'error' | 'wait'>('error', 'wait', 1400, props.message);
  if (shown === 'wait') {
    return (
      <div className="player__overlay player__overlay--simple">
        <Loader2 className="spin" size={32} />
        <p>{RETRYING_LABEL}</p>
      </div>
    );
  }
  return <PlaybackErrorCard {...props} />;
};

const PlaybackErrorCard: React.FC<PlaybackErrorPanelProps> = ({
  message,
  title,
  episodeTitle,
  streamUrl,
  capability,
  activeSource,
  provenance,
  attempts,
  isNativeEngine,
  dead,
  retrying,
  onDownload,
  onChooseAnother,
  onConvertHere,
}) => {
  const { message: copied, flash: setCopied } = useFlash<string>(2000);
  const isDeveloper = useIsDeveloper();
  /**
   * What the viewer reads, and what they can ask for.
   *
   * The internal message is the good one — it names the status code, the stage,
   * the provider — and that is exactly why it is the wrong sentence to open
   * with. `plainMessage` keeps it whole in `detail`; nothing is lost, it is
   * demoted. Developer mode opens with the detail already showing, because
   * somebody in that mode asked for it and a second click is just friction.
   */
  const plain = plainMessage(message);
  // A protected stream saved to disk is a file nothing can open.
  const canDownload = Boolean(onDownload) && !dead && !capability?.requiresEmeDecryption;
  const hasDetail = plain.detail !== '' && plain.detail !== plain.summary;

  const write = useCallback(async (label: string, text: string) => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      // The main-process report below still works when the clipboard refuses.
    }
  }, [setCopied]);

  const address = activeSource ? sourceAddress(activeSource) : '';
  const chain = activeSource ? provenanceChain(activeSource, provenance) : '';
  const stillTrying = attempts && attempts.tried < attempts.total;

  /** Everything about this failure, in the shape a maintainer can act on. */
  const sourceReport = () =>
    [
      `${title}${episodeTitle ? ` — ${episodeTitle}` : ''}`,
      '',
      `Problem: ${message}`,
      activeSource ? `Release: ${activeSource.title}` : '',
      chain ? `Origin: ${chain}` : '',
      activeSource?.indexerName ? `Host/extractor: ${activeSource.indexerName}` : '',
      capability?.requiredStrategy ? `Strategy: ${capability.requiredStrategy}` : '',
      capability?.metadata
        ? `Container: ${capability.metadata.formatName ?? capability.transport}`
        : '',
      capability?.metadata?.video
        ? `Video: ${capability.metadata.video.codec} ${capability.metadata.video.bitDepth}-bit ` +
          `${capability.metadata.video.width}x${capability.metadata.video.height}`
        : '',
      capability?.metadata?.audio?.length
        ? `Audio: ${capability.metadata.audio
            .map((track) => `${track.codec}/${track.channels}ch${track.language ? `:${track.language}` : ''}`)
            .join(', ')}`
        : '',
      address ? `Address: ${address}` : '',
    ]
      .filter(Boolean)
      .join('\n');

  /*
   * Standard mode: the viewer's version of this screen. While failover is still
   * walking the list there is nothing to decide, so nothing to press; once it
   * has stopped, one sentence and the two things likely to get them the film.
   * The copy buttons, the converter, the external players and the detail are
   * a developer's, and developer mode keeps every one of them below.
   */
  if (!isDeveloper) {
    if (retrying || stillTrying) {
      return (
        <div className="player__overlay player__overlay--simple">
          <Loader2 className="spin" size={32} />
          <p>
            {retrying ? RETRYING_LABEL : NEXT_LINK_LABEL}
          </p>
        </div>
      );
    }
    return (
      <div className="player__overlay player__overlay--error">
        <div className="playback-error">
          <AlertTriangle size={32} className="playback-error__icon" />
          <h3 className="playback-error__headline">
            {linkFailedLabel(dead, false)}
          </h3>
          <p className="playback-error__message">{plain.summary}</p>
          <div className="playback-error__actions">
            <Button variant="prominent" icon={List} onClick={onChooseAnother}>
              Try another link
            </Button>
            {canDownload && (
              <Button icon={Download} onClick={onDownload}>
                Download instead
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="player__overlay player__overlay--error">
      <div className="playback-error">
        <AlertTriangle size={32} className="playback-error__icon" />

        <h3 className="playback-error__headline">
          {linkFailedLabel(dead, true)}
        </h3>
        <p className="playback-error__message">{plain.summary}</p>

        {/* The original, already open: someone in this mode asked for it. */}
        {hasDetail && <p className="playback-error__detail">{plain.detail}</p>}

        {/*
          What the app is doing about it right now. Failover is silent
          otherwise, and a dead frame cannot tell "trying the next one" from
          "given up".
        */}
        {stillTrying && (
          <p className="playback-error__attempts">
            Tried {attempts!.tried} of {attempts!.total} sources — trying the next…
          </p>
        )}

        {/* Which extension to look at, for whoever maintains it. */}
        {chain && <p className="playback-error__origin">{chain}</p>}

        {/*
          Download first, and deliberately so. Decoding and fetching are
          different capabilities: a file this build cannot decode is very often
          one that downloads perfectly, and offering only "pick another source"
          sends the viewer back to a list to look for a problem that is not in
          the list.
        */}
        <div className="playback-error__actions">
          {canDownload && (
            <Button variant="prominent" icon={Download} onClick={onDownload}>
              Download it instead
            </Button>
          )}
          <Button icon={List} onClick={onChooseAnother}>
            Choose another source
          </Button>
          {isNativeEngine && onConvertHere && (
            <Button icon={RotateCcw} onClick={onConvertHere}>
              Convert and play here
            </Button>
          )}
        </div>

        {canDownload && (
          <p className="playback-error__note">
            Playing and downloading are different jobs — a file this build cannot decode
            usually downloads without trouble, and plays once it is on disk.
          </p>
        )}

        {/* The facts, for a bug report or for a provider maintainer. */}
        <div className="playback-error__copy">
          {address && (
            <button type="button" className="link-button" onClick={() => void write('link', address)}>
              {copied === 'link' ? <Check size={13} /> : <Link2 size={13} />}
              {copied === 'link' ? 'Link copied' : 'Copy link'}
            </button>
          )}
          <button type="button" className="link-button" onClick={() => void write('info', sourceReport())}>
            {copied === 'info' ? <Check size={13} /> : <ClipboardCopy size={13} />}
            {copied === 'info' ? 'Details copied' : 'Copy source details'}
          </button>
          <CopyErrorButton
            compact
            context={{
              title: episodeTitle ? `${title} — ${episodeTitle}` : title,
              url: streamUrl,
              source: chain || activeSource?.indexerName,
              message,
            }}
          />
        </div>

        {/*
          Offered only when the source is actually there. A 404 plays no better
          in VLC, and sending someone to install a player that cannot help is
          worse than saying nothing.
        */}
        {/* The proxied original, which carries the provider's headers (PRD §121.8). */}
        {!dead && !capability?.requiresEmeDecryption && <ExternalPlayerFallback streamUrl={capability?.resolvedUrl || streamUrl} compact />}
      </div>
    </div>
  );
};
