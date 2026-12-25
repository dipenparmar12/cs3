import type { TorrentResult } from '../types/torrent';
import { describeQuality } from '../utils/sourceQuality';

/**
 * A row's quality, the same in every source list.
 *
 * A question mark where the evidence disagrees, a dash where nothing says; the
 * tooltip has the reason. Never a guess in the look of a fact.
 */
export function SourceQuality({ source, className = '' }: { source: TorrentResult; className?: string }) {
  const { label, sure, detail } = describeQuality(source);
  return (
    <span className={`source-quality${sure ? '' : ' source-quality--unsure'} ${className}`.trimEnd()} title={detail}>
      {label ? <>{label}{!sure && <span aria-label=", not certain">?</span>}</> : <span aria-label="Quality not stated">–</span>}
    </span>
  );
}
