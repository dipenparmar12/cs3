import type { PlaybackSnapshot, SourceExpansion } from '../../electron/playbackSession';
import { ListPlus, MoreHorizontal, Pause, Play, RefreshCw, RotateCcw } from 'lucide-react';
import { PROVIDER_BATCH_OPTIONS } from '../types/api';
import { searchPause } from '../utils/searchPause';
import { Button, Menu, Select, type MenuItem } from './ui';

export interface SourceExpansionProps {
  canWiden?: boolean;
  walk?: PlaybackSnapshot['walk'];
  /** While searching: the links found of the number it pauses at. */
  goal?: PlaybackSnapshot['goal'];
  onWiden?: (count?: SourceExpansion) => void;
}

export function providerCoverage(walk: PlaybackSnapshot['walk']): string | undefined {
  if (!walk?.total || walk.checked === undefined) return;
  return walk.remaining
    ? `${walk.checked} of ${walk.total} providers checked · ${walk.remaining} remaining`
    : `${walk.checked} of ${walk.total} providers checked`;
}

/** A search that paused with providers left to ask: where it got to, and the one way on. */
export function SearchPaused({ pause, onWiden }: { pause: ReturnType<typeof searchPause>; onWiden?: SourceExpansionProps['onWiden'] }) {
  if (!pause || !onWiden) return null;
  return (
    <div className="search-paused" role="status">
      <Pause size={14} aria-hidden />
      <div className="search-paused__text">
        <strong>{pause.title}</strong>
        <span>{pause.detail}</span>
      </div>
      <Button
        size="compact"
        icon={Play}
        onClick={() => onWiden('more')}
        title="Ask the providers that have not been asked yet. The list stays."
      >
        Resume
      </Button>
    </div>
  );
}

const batches = (walk: SourceExpansionProps['walk']) => PROVIDER_BATCH_OPTIONS.filter((count) => !walk || count < walk.remaining);

/** Every way to go on searching, behind one button: the player's panel has room for one. */
export function SourceSearchMenu({ canWiden, walk, onWiden, onRefresh }: SourceExpansionProps & { onRefresh?: () => void }) {
  const items: MenuItem[] = [];
  if (onRefresh) items.push({ label: 'Refresh links', description: 'Asks the same providers again. The list stays.', icon: RefreshCw, onSelect: onRefresh });
  if (onWiden && canWiden) {
    items.push(
      { label: 'Search automatically', description: 'Stops by itself when there are enough', icon: ListPlus, separatorBefore: items.length > 0, onSelect: () => onWiden() },
      ...batches(walk).map((count) => ({ label: `Next ${count} providers`, onSelect: () => onWiden(count) })),
      { label: 'All remaining providers', onSelect: () => onWiden('all') },
    );
  }
  if (onWiden && walk?.retryable) {
    items.push({ label: 'Retry failed providers', icon: RotateCcw, separatorBefore: items.length > 0, onSelect: () => onWiden('retry') });
  }
  if (!items.length) return null;
  return (
    <Menu
      label="Find more sources"
      items={items}
      trigger={(props) => (
        <Button {...props} variant="ambient" size="compact" iconOnly icon={MoreHorizontal} aria-label="Find more sources" title="Find more sources" />
      )}
    />
  );
}

/** A native menu stays visible even in the small, scrollable source panel. */
export function SourceExpansionMenu({ canWiden, walk, onWiden }: SourceExpansionProps) {
  if (!onWiden) return null;
  if (!canWiden) {
    return walk?.retryable
      ? <Button size="compact" onClick={() => onWiden('retry')}>Retry failed providers</Button>
      : null;
  }
  const sizes = batches(walk);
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
