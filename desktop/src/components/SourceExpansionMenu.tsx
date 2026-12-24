import type { PlaybackSnapshot, SourceExpansion } from '../../electron/playbackSession';
import { PROVIDER_BATCH_OPTIONS } from '../types/api';
import { Button, Select } from './ui';

export interface SourceExpansionProps {
  canWiden?: boolean;
  walk?: PlaybackSnapshot['walk'];
  onWiden?: (count?: SourceExpansion) => void;
}

export function providerCoverage(walk: PlaybackSnapshot['walk']): string | undefined {
  if (!walk?.total || walk.checked === undefined) return;
  return walk.remaining
    ? `${walk.checked} of ${walk.total} providers checked · ${walk.remaining} remaining`
    : `${walk.checked} of ${walk.total} providers checked`;
}

/** A native menu stays visible even in the small, scrollable source panel. */
export function SourceExpansionMenu({ canWiden, walk, onWiden }: SourceExpansionProps) {
  if (!onWiden) return null;
  if (!canWiden) {
    return walk?.retryable
      ? <Button size="compact" onClick={() => onWiden('retry')}>Retry failed providers</Button>
      : null;
  }
  const sizes = PROVIDER_BATCH_OPTIONS.filter((count) => !walk || count < walk.remaining);
  return (
    <Select
      size="compact"
      aria-label="Find more sources"
      value=""
      onChange={({ currentTarget }) => {
        const value = currentTarget.value;
        if (value === 'all' || value === 'retry') onWiden(value);
        else onWiden(sizes.find((count) => String(count) === value));
      }}
    >
      <option value="" disabled hidden>Find more sources</option>
      <option value="auto">Search automatically</option>
      {sizes.map((count) => <option key={count} value={count}>Next {count} providers</option>)}
      <option value="all">All remaining providers</option>
      {!!walk?.retryable && <option value="retry">Retry failed providers</option>}
    </Select>
  );
}
