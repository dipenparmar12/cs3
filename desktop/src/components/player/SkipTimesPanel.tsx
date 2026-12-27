import React, { useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { SEGMENT_NAMES, type Segment, type SegmentKind } from '../../utils/mediaSegments';
import { MARK_KINDS, setEdge, type HalfMark, type SegmentMarks } from '../../utils/segmentMarks';
import { formatTimecode } from '../../utils/format';
import { Button } from '../ui';

/**
 * Where the intro and the other parts are, set or corrected by the viewer: move
 * the video to the place, then press "Starts here" or "Ends here". The timeline
 * stays usable beside it.
 */
export const SkipTimesPanel: React.FC<{
  open: boolean;
  segments: readonly Segment[];
  marks: SegmentMarks;
  time: number;
  duration: number;
  isEpisode: boolean;
  /** `undefined` goes back to what the app found. */
  onMark: (kind: SegmentKind, mark: [number, number] | null | undefined) => void;
  onSeek: (time: number) => void;
  onClose: () => void;
}> = ({ open, segments, marks, time, duration, isEpisode, onMark, onSeek, onClose }) => {
  const [halves, setHalves] = useState<Partial<Record<SegmentKind, HalfMark>>>({});
  if (!open) return null;

  const forget = (kind: SegmentKind) => setHalves(({ [kind]: _gone, ...rest }) => rest);

  return (
    <aside className="player-panel skip-times" aria-label="Skip times">
      <header className="player-panel__head">
        <div>
          <h3>Skip times</h3>
          <p>Move the video to the place, then press a button. Only for this {isEpisode ? 'episode' : 'video'}, on this computer.</p>
        </div>
        <Button variant="ambient" iconOnly icon={X} onClick={onClose} title="Close" aria-label="Close skip times" />
      </header>
      <p className="skip-times__now">
        The video is at <strong>{formatTimecode(time)}</strong>
      </p>
      <ul>
        {MARK_KINDS.map((kind) => {
          const name = SEGMENT_NAMES[kind];
          const part = segments.find((segment) => segment.kind === kind);
          const half = halves[kind];
          const shown: HalfMark | undefined = half ?? part;
          const press = (edge: 'start' | 'end') => {
            const next = setEdge(shown ? { start: shown.start, end: shown.end } : {}, edge, time, kind, duration);
            if (next.start === undefined || next.end === undefined) return setHalves({ ...halves, [kind]: next });
            forget(kind);
            onMark(kind, [next.start, next.end]);
          };
          const edgeText = (at: number | undefined) =>
            at === undefined ? (
              <span className="skip-times__open">…</span>
            ) : (
              <button type="button" className="skip-times__time" onClick={() => onSeek(at)} title={`Go to ${formatTimecode(at)}`}>
                {formatTimecode(at)}
              </button>
            );
          return (
            <li key={kind} className="skip-times__row">
              <div className="skip-times__name">
                <strong>{name}</strong>
                <span>
                  {shown ? <>{edgeText(shown.start)} – {edgeText(shown.end)}</> : marks[kind] === null ? 'None here' : 'Not known'}
                  {!half && marks[kind] && <em>Set by you</em>}
                </span>
              </div>
              <div className="skip-times__actions">
                <Button size="compact" onClick={() => press('start')} aria-label={`${name} starts here`}>
                  Starts here
                </Button>
                <Button size="compact" onClick={() => press('end')} aria-label={`${name} ends here`}>
                  Ends here
                </Button>
                {half || marks[kind] !== undefined ? (
                  <Button
                    size="compact"
                    variant="ambient"
                    iconOnly
                    icon={RotateCcw}
                    title="Undo your change"
                    aria-label={`Undo your change to ${name}`}
                    onClick={() => (half ? forget(kind) : onMark(kind, undefined))}
                  />
                ) : (
                  <Button
                    size="compact"
                    variant="ambient"
                    iconOnly
                    icon={Trash2}
                    disabled={!part}
                    title={`There is no ${name.toLowerCase()} here`}
                    aria-label={`There is no ${name.toLowerCase()} here`}
                    onClick={() => onMark(kind, null)}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
};
