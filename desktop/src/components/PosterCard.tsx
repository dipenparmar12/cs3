import { attemptMark } from '../utils/attemptMark';
import React, { useRef, useState } from 'react';
import { Poster } from './Poster';
import {
  AlertTriangle,
  Check,
  CircleSlash,
  Download,
  DownloadCloud,
  Play,
  RefreshCw,
  RotateCcw,
  Target,
  XCircle,
  Zap,
} from 'lucide-react';
import type { SearchResponse } from '../types/api';
import type { MatchReason } from '../utils/matchReasons';
import type { TitleInteraction } from '../types/interactions';
import { CardBadge, badgeLabel, badgeTooltip, cardStateFor, primaryBadge } from '../utils/cardState';
import { ContentHoverCard } from './ContentHoverCard';
import { LibraryBucketSelector } from './LibraryBucketSelector';
import { resultSources } from '../utils/resultSources';
import type { VariantInfo } from '../utils/variantGroups';
import { VariantChip } from './search/VariantChip';
import { classifyAdultMedia } from '../utils/adultContent';
import { isAdultItemBlurred, useAdultState } from '../utils/useAdultMode';
import { Button } from './ui';
import { useQuickSources } from './search/QuickSources';

/** When this window loaded: a "sources found" mark is only for answers since. */
const LAUNCHED_AT = Date.now() - performance.now();

interface PosterCardProps {
  item: SearchResponse;
  onSelectMedia: (item: SearchResponse) => void;
  onPlayDirectly?: (item: SearchResponse) => void;
  progressPercent?: number;
  watchedText?: string | null;
  showBucketButton?: boolean;
  /**
   * Everything the app already knows about this title.
   *
   * One record rather than a flag per state, because the states are not
   * independent — a downloaded film that is half-watched and failed from a
   * different provider last week is three true things competing for one corner,
   * and that precedence is a decision, made once, in `cardState.ts`.
   *
   * Optional throughout: a surface that has not been wired to
   * `useTitleInteractions` draws exactly the card it drew before, which is what
   * makes this safe to adopt one screen at a time.
   */
  interaction?: TitleInteraction;
  /**
   * The old single-outcome prop, still honoured.
   *
   * Search passed this before the interaction record existed. Kept so the two
   * cannot disagree during the changeover — `interaction` wins where both are
   * present, since it is the one assembled from every store rather than from
   * one.
   */
  outcome?: { kind: 'played' | 'no-sources' | 'app-error'; reason?: string };
  /**
   * Other releases of this title from the same source (`variantGroups.ts`).
   * More than one turns on the variants chip; the card itself is `item`.
   */
  variants?: VariantInfo[];
  variantSummary?: string;
  variantsIdentical?: boolean;
  /** The caption to show instead of `item.name` — the title without file tags. */
  displayName?: string;
  /** Why a person's or company's search found this title ("Cast: John Cena"). */
  matchReason?: MatchReason;
}

/** The glyph for each state. Small, monochrome, and never a colour on its own. */
const BADGE_ICONS: Record<CardBadge, React.ReactNode> = {
  [CardBadge.Downloading]: <DownloadCloud size={11} aria-hidden />,
  [CardBadge.Downloaded]: <Download size={11} aria-hidden />,
  [CardBadge.Failed]: <AlertTriangle size={11} aria-hidden />,
  [CardBadge.NoSources]: <AlertTriangle size={11} aria-hidden />,
  [CardBadge.Continue]: <RotateCcw size={11} aria-hidden />,
  [CardBadge.Ready]: <Zap size={11} aria-hidden fill="currentColor" />,
  [CardBadge.Refresh]: <RefreshCw size={11} aria-hidden />,
  [CardBadge.Watched]: <Check size={11} aria-hidden />,
};

/**
 * The provider's answer beside its name, as a glyph rather than a coloured dot:
 * two dots that differed only in red and amber said nothing to anyone who
 * cannot tell those apart (PRD "Search Catalogue Reliability" §2).
 */
const ATTEMPT_ICONS: Record<'found' | 'empty' | 'wrong' | 'error', React.ReactNode> = {
  found: <Check size={11} aria-hidden />,
  empty: <CircleSlash size={11} aria-hidden />,
  wrong: <AlertTriangle size={11} aria-hidden />,
  error: <XCircle size={11} aria-hidden />,
};

/** Feature flag to control hover preview popups on cards. Set to true to enable. */
const ENABLE_HOVER_CARD_PREVIEW = false;

export const PosterCard: React.FC<PosterCardProps> = React.memo(({
  item,
  onSelectMedia,
  onPlayDirectly,
  progressPercent,
  watchedText,
  showBucketButton = true,
  interaction,
  outcome,
  variants,
  variantSummary,
  variantsIdentical = false,
  displayName,
  matchReason,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [hoverCardOpen, setHoverCardOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const hoverTimer = useRef<number | null>(null);
  const adult = useAdultState();
  const adultVerdict = classifyAdultMedia(item, adult.adultProviders);
  const isAdult = adultVerdict === 'adult';
  const isUncertainAdult = adultVerdict === 'uncertain';
  const isRedacted = isAdult && !adult.allowed;

  const handleMouseEnter = () => {
    if (!ENABLE_HOVER_CARD_PREVIEW || isRedacted) return;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      if (cardRef.current) {
        const rect = cardRef.current.getBoundingClientRect();
        setAlignRight(rect.right + 140 > window.innerWidth);
        setHoverCardOpen(true);
      }
    }, 600);
  };

  const handleMouseLeave = () => {
    if (hoverTimer.current) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHoverCardOpen(false);
  };

  const releaseCardFocus = (e: React.MouseEvent) => {
    handleMouseLeave();
    (e.currentTarget as HTMLElement)?.blur();
    (document.activeElement as HTMLElement)?.blur();
  };

  const handleCardClick = (e: React.MouseEvent) => {
    releaseCardFocus(e);
    if (isRedacted) return;
    onSelectMedia(item);
  };

  const handlePlayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    releaseCardFocus(e);
    if (isRedacted) return;
    if (onPlayDirectly) onPlayDirectly(item);
    else onSelectMedia(item);
  };

  /*
   * Some catalogue rows are posters only — the provider names the title on its
   * detail page, as on Android. Such a card shows the poster and no caption
   * rather than "Untitled" under every one; assistive tech still gets a label.
   */
  const hasName = Boolean(item?.name?.trim());
  const sources = item ? resultSources(item) : [];
  const grouped = (variants?.length ?? 0) > 1;
  const rawTitle = hasName
    ? (grouped && displayName ? displayName : (item?.name ?? ''))
    : item?.apiName
      ? `a title from ${item.apiName}`
      : 'this title';
  const titleText = isRedacted ? 'Sensitive content hidden' : rawTitle;

  /**
   * The old `outcome` prop folded in, so one code path draws both.
   *
   * During the changeover some screens pass `interaction` and some still pass
   * `outcome`; running two rendering paths would be how the same title comes to
   * look different on two screens, which is the whole thing this record exists
   * to stop.
   */
  const state = cardStateFor(
    interaction ??
      (outcome
        ? { url: item?.url ?? '', key: '', outcome: { ...outcome, at: Date.now() } }
        : null)
  );
  const badge = primaryBadge(state);
  // The bar is the caller's where one was given — Continue Watching rows know
  // their own position — and the record's otherwise.
  const bar = progressPercent ?? state.progressPercent;

  // What this card's provider answered last time; never a mark on the work.
  // "Found" says nothing the Ready mark does not already say, so it gives way.
  const answered = item?.apiName ? attemptMark(interaction?.attempt, item.apiName, LAUNCHED_AT) : null;
  const mark = answered?.kind === 'found' && badge === CardBadge.Ready ? null : answered;

  /** The Ready mark lists the sources in place, where the app can show them. */
  const openSources = useQuickSources();
  const readyOpens = badge === CardBadge.Ready && Boolean(openSources) && Boolean(item?.url) && !isRedacted;
  const handleReadyClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    releaseCardFocus(e);
    if (item) openSources?.(item);
  };

  return (
    <div
      ref={cardRef}
      data-url={item?.url}
      className={`poster-card${
        state.visited ? ' poster-card--visited' : ''
      }${ENABLE_HOVER_CARD_PREVIEW && hoverCardOpen ? ' poster-card--active-hover' : ''}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {/* A `div` with an `onClick` opened every title in the app and could not
          be reached from the keyboard at all — while `.poster-card:focus-visible`
          had been styled in `index.css` the whole time, which says someone meant
          this to be focusable. It is a link, not a command: it navigates. */}
      <div
        className="poster-container"
        onClick={handleCardClick}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleCardClick(event as unknown as React.MouseEvent);
          }
        }}
        role="link"
        tabIndex={0}
        aria-label={`Open ${titleText}`}
      >
        <Poster
          src={item?.posterUrl}
          title={titleText}
          className={item?.type === 'Live' ? 'poster--logo' : undefined}
          sensitive={isAdult}
          uncertainSensitive={isUncertainAdult}
          itemKey={item?.url || item?.name}
          showRevealControl={isAdult || isUncertainAdult}
        />
        {matchReason && (
          <span className="poster-reason" title={`${matchReason.label} (${matchReason.detail})`}>
            {matchReason.label}
          </span>
        )}
        {/*
          Best match is a quiet mark, not a label. On a screen where twenty
          rows are the title searched for, twenty blue "Best match" pills were
          the loudest thing on it and told nobody anything (dpn, Dec 19). The
          glyph keeps the fact, the tooltip and the accessible name say it.
        */}
        {item?.isExactMatch ? (
          <span
            className="poster-badge poster-badge--match"
            role="img"
            aria-label="Best match for your search"
            title="Best match for your search"
          >
            <Target size={12} aria-hidden />
          </span>
        ) : item?.isPossibleMatch ? (
          <span
            className="poster-badge"
            title="This source doesn't say which year, so it may be another title with this name."
          >
            Year not given
          </span>
        ) : (
          <span className="poster-badge">
            {isAdult
              ? isAdultItemBlurred(adult, item?.url || item?.name)
                ? '18+'
                : item?.type || 'Movie'
              : item?.type || 'Movie'}
          </span>
        )}

        {/*
          One badge, in one corner.

          States coexist — downloaded and half-watched and failed elsewhere last
          week are all true at once — and a card with three markers on it is a
          debug overlay rather than a poster. `primaryBadge` ranks them by what
          the viewer would do about each, and the tooltip carries the detail so
          nothing is lost to the shortening.
        */}
        {badge && readyOpens ? (
          <button
            type="button"
            className={`poster-state poster-state--${badge} poster-state--action`}
            title={badgeTooltip(badge, interaction)}
            aria-label={`${badgeTooltip(badge, interaction)} Show sources for ${titleText}.`}
            onClick={handleReadyClick}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {BADGE_ICONS[badge]}
            <span className="poster-state__label">{badgeLabel(badge)}</span>
          </button>
        ) : badge ? (
          <span
            className={`poster-state poster-state--${badge}`}
            title={badgeTooltip(badge, interaction)}
            role="img"
            aria-label={badgeTooltip(badge, interaction)}
          >
            {BADGE_ICONS[badge]}
            <span className="poster-state__label">{badgeLabel(badge)}</span>
          </span>
        ) : null}

        {/* Two intents on one card: the poster opens details, this opens the
            player. Without it, watching something meant four clicks through
            details and a source list, which is the friction this removes.
            The click must not bubble — the container behind it navigates. */}
        <div className="poster-overlay">
          <Button variant="ambient" iconOnly icon={Play} className="play-button-overlay" aria-label={`Play ${titleText}`} title="Play now" onClick={handlePlayClick} />
        </div>

        {bar != null && bar > 0 && (
          <div className="poster-progress">
            <div style={{ width: `${Math.min(100, bar)}%` }} />
          </div>
        )}
      </div>

      {/*
        Library buckets as a corner control on the poster, outside the poster
        frame so its menu is not clipped by the artwork's rounded crop. It was a
        full-width row under every card — the tallest part of the card for an
        action most viewers never take from a grid.
      */}
      {showBucketButton && item?.url && (
        <LibraryBucketSelector
          item={item}
          variant="poster"
          known={interaction ? (interaction.library ?? null) : undefined}
          deferFetch
        />
      )}

      <div className="poster-info">
        {hasName && (
          <h4 className="poster-title" title={titleText} onClick={handleCardClick}>
            {titleText}
          </h4>
        )}
        <div className="poster-meta">
          {item?.year ? <span>{item.year}</span> : <span />}
          {/*
            Where the title was found, as a quiet tag rather than a second
            caption: the title is what the card is about. A merged row says how
            many other providers had it too, which is otherwise invisible until
            the details page — the tooltip names them.
          */}
          {mark && (
            <span
              className={`poster-attempt poster-attempt--${mark.kind}`}
              role="img"
              aria-label={mark.label}
              title={mark.tooltip}
            >
              {ATTEMPT_ICONS[mark.kind]}
            </span>
          )}
          {sources.length > 0 && (
            <span
              className="poster-source"
              title={
                sources.length > 1
                  ? `Found on ${sources.length} sources: ${sources.join(', ')}. Open the title to compare them.`
                  : `Found on ${sources[0]}`
              }
            >
              <span className="poster-source__name">{sources[0]}</span>
              {sources.length > 1 && <span className="poster-source__more">+{sources.length - 1}</span>}
            </span>
          )}
        </div>

        {grouped && variants && (
          <VariantChip
            variants={variants}
            summary={variantSummary ?? ''}
            identical={variantsIdentical}
            onOpen={onSelectMedia}
            onPlay={onPlayDirectly}
          />
        )}

        {/* Where the viewer left off. Supplied by the library and continue-watching
            rows, which is the only place a resume point is meaningful. */}
        {watchedText && <p className="poster-watched">{watchedText}</p>}

      </div>

      {ENABLE_HOVER_CARD_PREVIEW && hoverCardOpen && (
        <ContentHoverCard
          item={item}
          alignRight={alignRight}
          onSelectMedia={onSelectMedia}
          onPlayDirectly={onPlayDirectly}
          onClose={() => setHoverCardOpen(false)}
        />
      )}
    </div>
  );
});

PosterCard.displayName = 'PosterCard';
