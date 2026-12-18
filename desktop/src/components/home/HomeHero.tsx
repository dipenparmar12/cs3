import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Shuffle, Sparkles, X } from 'lucide-react';
import type { SearchResponse } from '../../types/api';
import { HERO_INTERVAL_MS, stepIndex } from '../../utils/homeHero';
import { Button } from '../ui';

/**
 * The banner at the top of Home: the head of the first row, one title at a time.
 *
 * It moves on by itself every few seconds and stops while the pointer or the
 * keyboard is on it, while the window is in the background, and entirely when
 * the system asks for reduced motion; the arrows step it by hand in every case.
 * It starts at a random title, so two visits on the same day do not open on the
 * same film. The close button hides it until Settings turns it back on.
 */

interface HomeHeroProps {
  /** The titles to rotate through, already chosen by `heroCandidates`. */
  items: SearchResponse[];
  /** The row they come from, shown above the title ("Trending now"). */
  label: string;
  /** Whether a title's artwork must be withheld (adult content, blurred). */
  isBlurred: (item: SearchResponse) => boolean;
  onOpen: (item: SearchResponse) => void;
  /** Opens a random title; told which one is on screen so it can pick another. */
  onSurprise: (current: SearchResponse | undefined) => void;
  onDismiss: () => void;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

export const HomeHero: React.FC<HomeHeroProps> = ({
  items,
  label,
  isBlurred,
  onOpen,
  onSurprise,
  onDismiss,
}) => {
  const count = items.length;
  const [index, setIndex] = useState(() => (count > 0 ? Math.floor(Math.random() * count) : 0));
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [reducedMotion] = useState(prefersReducedMotion);
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');

  // A new catalogue or another type tab can shorten the list under the index.
  const current = count > 0 ? items[Math.min(index, count - 1)] : undefined;

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const paused = hovered || focused || !visible || reducedMotion || count < 2;

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => setIndex((i) => stepIndex(i, 1, count)), HERO_INTERVAL_MS);
    return () => window.clearTimeout(timer);
    // Re-armed on every step, so a manual step restarts the wait instead of
    // being followed a moment later by an automatic one.
  }, [paused, index, count]);

  const step = useCallback((delta: number) => setIndex((i) => stepIndex(i, delta, count)), [count]);

  if (!current) return null;
  const position = Math.min(index, count - 1) + 1;
  const art = current.posterUrl && !isBlurred(current) ? current.posterUrl : null;

  return (
    <section
      className="home-hero"
      aria-roledescription="carousel"
      aria-label={label}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      {/* Keyed by title so each change fades in rather than snapping. */}
      <div
        key={current.url}
        className="home-hero__art"
        aria-hidden
        style={art ? { backgroundImage: `url(${art})` } : undefined}
      />

      <Button
        iconOnly
        variant="ambient"
        size="compact"
        icon={X}
        className="home-hero__dismiss"
        aria-label="Hide this banner"
        title="Hide this banner. Turn it back on in Settings → General → Home screen."
        onClick={onDismiss}
      />

      <div
        className="home-hero__body"
        aria-roledescription="slide"
        aria-label={`${position} of ${count}`}
      >
        <span className="home-hero__eyebrow">
          <Sparkles size={13} aria-hidden /> {label}
        </span>
        <h2>{current.name}</h2>
        {current.year && <p className="home-hero__meta">{current.year}</p>}
        <div className="home-hero__actions">
          <Button variant="prominent" icon={Play} onClick={() => onOpen(current)}>
            <span>Watch now</span>
          </Button>
          <Button
            icon={Shuffle}
            className="home-hero__secondary"
            onClick={() => onSurprise(current)}
            title="Open a random title from Home"
          >
            Surprise me
          </Button>
        </div>
      </div>

      {count > 1 && (
        <div className="home-hero__nav">
          <Button
            iconOnly
            variant="ambient"
            size="compact"
            icon={ChevronLeft}
            className="home-hero__step"
            aria-label="Previous title"
            onClick={() => step(-1)}
          />
          <span className="home-hero__position" aria-hidden>
            {position} / {count}
          </span>
          <Button
            iconOnly
            variant="ambient"
            size="compact"
            icon={ChevronRight}
            className="home-hero__step"
            aria-label="Next title"
            onClick={() => step(1)}
          />
        </div>
      )}
    </section>
  );
};
