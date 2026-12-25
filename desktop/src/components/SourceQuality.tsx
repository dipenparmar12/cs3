import type { TorrentResult } from '../types/torrent';
import { formatReleaseSize } from '../utils/format';
import { describeQuality } from '../utils/sourceQuality';

/**
 * A row's quality, the same in every source list.
 *
 * A question mark where the evidence disagrees, a dash where nothing says; the
 * tooltip has the reason. Never a guess in the look of a fact.
 */
export function SourceQuality({
  source,
  className = '',
  chip = false,
}: {
  source: TorrentResult;
  className?: string;
  chip?: boolean;
}) {
  const { label, sure, detail } = describeQuality(source);
  const classes = [
    'source-quality',
    chip && 'source-chip source-chip--quality',
    !sure && 'source-quality--unsure',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} title={detail}>
      {label ? (
        <>
          {label}
          {!sure && <span aria-label=", not certain">?</span>}
        </>
      ) : (
        <span aria-label="Quality not stated">–</span>
      )}
    </span>
  );
}

/** A row's file size as a compact green chip; omitted when size is unknown. */
export function SourceSize({
  bytes,
  className = '',
  title = 'File size',
}: {
  bytes: number | undefined;
  className?: string;
  title?: string;
}) {
  if (!bytes || bytes <= 0) return null;
  const classes = ['source-chip source-chip--size', className].filter(Boolean).join(' ');
  return (
    <span className={classes} title={title}>
      {formatReleaseSize(bytes)}
    </span>
  );
}
