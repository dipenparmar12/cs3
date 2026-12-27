import { useEffect, useRef, useState } from 'react';
import type { SegmentKind, SegmentQuery } from '../../utils/mediaSegments';
import type { SegmentMarks } from '../../utils/segmentMarks';

const NONE: SegmentMarks = {};

/** The skip times the viewer set for this video, and setting them. In Incognito they last until it closes. */
export function useSegmentMarks(work: SegmentQuery | null): [SegmentMarks, (kind: SegmentKind, mark: [number, number] | null | undefined) => void] {
  const key = work ? JSON.stringify(work) : '';
  const latest = useRef(work);
  latest.current = work;
  const [held, setHeld] = useState<{ key: string; marks: SegmentMarks } | null>(null);

  useEffect(() => {
    if (!key || !latest.current) return;
    let left = false;
    void window.cloudstream?.getSegmentMarks(latest.current).then((answer) => {
      if (!left && answer?.ok) setHeld({ key, marks: answer.marks });
    });
    return () => {
      left = true;
    };
  }, [key]);

  const marks = held?.key === key ? held.marks : NONE;
  return [
    marks,
    (kind, mark) => {
      if (!work) return;
      const { [kind]: _old, ...rest } = marks;
      const next = mark === undefined ? rest : { ...rest, [kind]: mark };
      setHeld({ key, marks: next });
      void window.cloudstream?.setSegmentMarks(work, next);
    },
  ];
}
