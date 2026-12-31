import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../ui';
import { clock, halfHours, LAST_STEP, placeOf, type GuideWindow } from './programmes';

/** The hours over the programme guide, and the way to later ones. It stays in view while the channels scroll. */
export const GuideTimes: React.FC<{ title: string; window: GuideWindow; now: number; step: number; onStep: (step: number) => void }> = ({ title, window, now, step, onStep }) => {
  const day = new Date(window.from).toDateString() === new Date(now).toDateString() ? 'Today' : 'Tomorrow';
  return (
    <div className="guide-times">
      <h3 className="channel-shelf__title">{title}</h3>
      <div className="guide-times__move" role="group" aria-label="Time shown">
        <Button iconOnly size="compact" variant="ambient" icon={ChevronLeft} disabled={step === 0} onClick={() => onStep(step - 1)} aria-label="Earlier" title="Earlier" />
        <Button size="compact" variant="ambient" disabled={step === 0} onClick={() => onStep(0)}>Now</Button>
        <Button iconOnly size="compact" variant="ambient" icon={ChevronRight} disabled={step >= LAST_STEP} onClick={() => onStep(step + 1)} aria-label="Later" title="Later" />
        <span className="guide-times__day" role="status">{day}<span className="sr-only">, {clock(window.from)} to {clock(window.to)}</span></span>
      </div>
      <div className="guide-times__hours" aria-hidden>
        {halfHours(window).map((at) => (
          <span key={at} style={{ left: `${placeOf(at, window)}%` }}>{clock(at)}</span>
        ))}
      </div>
    </div>
  );
};
