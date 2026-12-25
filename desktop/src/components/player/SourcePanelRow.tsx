import React from 'react';
import { AlertTriangle, AudioLines, Check, CheckCircle2, Download, Link2, Loader2, Users } from 'lucide-react';
import type { TorrentResult } from '../../types/torrent';
import { formatReleaseSize, resolveSourceSize } from '../../utils/format';
import { sourceAddress, sourceHost } from '../../utils/sourceExport';
import { verdictLabel, type SourceVerdict } from '../../utils/sourceVerdict';
import { SourceQuality } from '../SourceQuality';
import { Button } from '../ui';

/** What the film will look and sound like; the codecs too for a reader who knows what they mean. */
function describe({ parsed: p }: TorrentResult, technical: boolean): string {
  return [
    p.source !== 'Unknown' && p.source,
    technical && p.videoCodec !== 'Unknown' && p.videoCodec,
    p.hdr.join('/'),
    technical && p.audioCodecs.join('/'),
    p.isDualAudio ? 'Dual audio' : p.isMultiAudio && 'Multi audio',
    p.languages.join(', ').toUpperCase(),
    p.hasHardcodedSubs && 'Hardsubs',
  ].filter(Boolean).join(' · ');
}

/** A release name breaks at its own dots and brackets, not in the middle of a word or of "2.31". */
const breakable = (name: string) =>
  name.split(/(?<=[._\-\])])(?=\S)(?<!\d\.(?=\d))/).map((part, index) => <React.Fragment key={index}>{index > 0 && <wbr />}{part}</React.Fragment>);

/** A size tagged on the end is already in the column beside it. The tooltip keeps the whole name. */
const SIZE_TAG = /\s*[[(]\s*[\d.,]+\s*[KMGT]i?B\s*[\])]\s*$/i;

/**
 * One link: quality and size first, because that is what the choice is made by,
 * then the name in full. The whole row plays it; copy and download are buttons
 * of their own, shown over its end while it is pointed at.
 */
export const SourcePanelRow: React.FC<{
  source: TorrentResult;
  /** The provider named by the header above it. */
  origin: string;
  playing: boolean;
  starting: boolean;
  outcome?: { state: 'played' | 'failed'; reason?: string; verdict?: SourceVerdict };
  playedBefore: boolean;
  /** Provider, and for a developer the extension and repository behind it. */
  chain?: string;
  technical: boolean;
  copied: boolean;
  onSelect: (source: TorrentResult) => void;
  onCopy: (source: TorrentResult) => void;
  onDownload?: (source: TorrentResult) => void;
}> = ({ source, origin, playing, starting, outcome, playedBefore, chain, technical, copied, onSelect, onCopy, onDownload }) => {
  const size = resolveSourceSize(source);
  const address = sourceAddress(source);
  const failed = outcome?.state === 'failed' && !playing;
  // The host it was found on, unless the name begins with it, as most do, or the header says it.
  const host = source.providerName && source.indexerName !== origin && !source.title.toLowerCase().includes(source.indexerName.toLowerCase()) ? source.indexerName : '';
  const about = [source.title, describe(source, technical), sourceHost(source) ?? source.indexerName, chain].filter(Boolean).join('\n');

  return (
    <li className={`source-panel__row${playing ? ' source-panel__row--current' : ''}${failed ? ' source-panel__row--failed' : ''}`}>
      <button
        type="button"
        className="source-panel__play"
        onClick={() => onSelect(source)}
        disabled={starting}
        aria-current={playing || undefined}
        title={`${playing ? 'Playing. Press to start it again.' : 'Play this source'}\n${about}`}
      >
        <span className="source-panel__facts">
          <SourceQuality source={source} />
          {size > 0 && <span className="source-panel__size">{formatReleaseSize(size)}</span>}
        </span>
        <span className="source-panel__text">
          <span className="source-panel__name">{breakable((size > 0 && source.title.replace(SIZE_TAG, '')) || source.title)}</span>
          <span className="source-panel__meta">
            {starting ? <span className="source-panel__playing"><Loader2 className="spin" size={12} /> Starting…</span>
              : playing ? <span className="source-panel__playing"><AudioLines size={12} /> Playing</span>
                : failed ? (
                  <span className="source-panel__failed" title={outcome.reason}><AlertTriangle size={12} /> {verdictLabel(outcome.verdict)}</span>
                ) : outcome || playedBefore ? (
                  <span className="source-panel__played"><CheckCircle2 size={12} /> {outcome ? 'Played' : 'Played last time'}</span>
                ) : null}
            {!source.directUrl && source.magnet && (
              <span title="People sharing it"><Users size={12} /> {source.seedersUnknown ? '?' : source.seeders}</span>
            )}
            {host && <span>{host}</span>}
            {technical && chain && chain !== origin && <span className="source-panel__chain">{chain}</span>}
          </span>
        </span>
      </button>
      <span className="source-panel__actions">
        {address && (
          <Button variant="ambient" size="compact" iconOnly icon={copied ? Check : Link2} onClick={() => onCopy(source)}
            title={`Copy link: ${address.slice(0, 120)}`} aria-label={`Copy the link for ${source.title}`} />
        )}
        {onDownload && (
          <Button variant="ambient" size="compact" iconOnly icon={Download} onClick={() => onDownload(source)}
            title="Download this release" aria-label={`Download ${source.title}`} />
        )}
      </span>
    </li>
  );
};
