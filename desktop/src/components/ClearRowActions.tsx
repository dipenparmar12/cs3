import React, { useState } from 'react';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import { Button, Menu } from './ui';

/**
 * Clearing a row the viewer filled by watching, behind two deliberate steps.
 *
 * "Clear all" used to sit where every other row has "Show all", one slip of
 * the pointer from emptying the row. Now it lives in the row's ⋯ menu, and
 * choosing it asks once, inline, saying what is kept. The confirmation is a
 * sentence rather than a modal: the action is cheap to recover from (nothing
 * behind the row is deleted), so a modal would be a heavier interruption than
 * it deserves.
 */
export const ClearRowActions: React.FC<{
  /** The row's heading, for the names of the menu and the question. */
  row: string;
  /** What clearing leaves alone, in the menu. */
  kept: string;
  question: string;
  onClear: () => Promise<void> | void;
}> = ({ row, kept, question, onClear }) => {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <Menu
        label={`${row} actions`}
        align="start"
        trigger={(props) => (
          <Button
            {...props}
            size="compact"
            variant="ambient"
            iconOnly
            icon={MoreHorizontal}
            className="home-row__menu"
            aria-label={`More ${row} actions`}
            title="More actions"
          />
        )}
        items={[
          {
            label: 'Clear the row…',
            description: kept,
            icon: Trash2,
            tone: 'danger',
            onSelect: () => setConfirming(true),
          },
        ]}
      />
      {confirming && (
        <span className="home-row__confirm" role="group" aria-label={`Clear ${row}`}>
          <span>{question}</span>
          <Button
            size="compact"
            variant="destructive"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onClear();
                setConfirming(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Clear
          </Button>
          <Button size="compact" variant="ambient" onClick={() => setConfirming(false)} data-autofocus="">
            Keep
          </Button>
        </span>
      )}
    </>
  );
};
