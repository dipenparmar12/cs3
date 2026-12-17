import React, { useEffect, useMemo, useState } from 'react';
import { Eraser, Film, Loader2, Play, Search } from 'lucide-react';
import { DetailSection, SectionAction } from './DetailSection';
import { CollectionDialog } from './CollectionDialog';
import { HorizontalRailControls, useHorizontalRail } from '../ui/HorizontalRail';

import { Poster } from '../Poster';
import type { TitleVideo } from '../../types/metadata';
import {
  formatVideoDate,
  formatVideoDuration,
  groupVideos,
  videoSectionState,
} from '../../utils/videoGallery';

/**
 * Trailers and promotional videos, on the detail page.
 *
 * ## What this replaces
 *
 * Nothing — and that is the finding worth recording. `ExtendedMetadata.videos`
 * has been assembled by `enrichmentService` since extended metadata was built,
 * carried across the IPC boundary, cached, and **rendered by no component at
 * all**. It is the fourth instance of the failure this repository keeps
 * cataloguing: a channel invoked and never registered, a channel registered and
 * never invoked, a component built and never mounted, and now a *field*
 * populated and never read. `componentReachability.test.mts` catches the third;
 * none of the tests catch this one, because the data flowed correctly the whole
 * way and simply stopped.
 *
 * ## Three rules
 *
 * **Nothing settled renders empty.** Same rule and same four-way shape as
 * `metadataSection.ts`, and the same reason: a "Trailers" heading over a blank
 * space reads as a lookup that failed, and for a title no catalogue has a
 * trailer for that impression would be permanent and wrong. PRD-45 §10 asks for
 * both "hide the section" and "show a no-trailers state"; those cannot both be
 * right, and the third bullet — do not leave empty space — is what both are
 * protecting. So: hidden when settled and empty, one line while looking.
 *
 * **A card says what the video is, not what the film is.** The publisher's
 * title routinely begins with the film's name, which is already at the top of
 * the page; `videoTitles.ts` strips it. What is left — "Official Trailer 3",
 * "First Look" — is the thing being chosen between.
 *
 * **A card opens the popup, it does not start a wait.** Pressing a trailer
 * spawns yt-dlp and takes one to three seconds, and a card that does nothing
 * for three seconds is a broken card. `TrailerPopup` opens immediately and
 * shows the resolve as its own state, so the wait is inside the window that
 * caused it rather than on a card the viewer has already looked away from.
 */

interface TrailerGalleryProps {
  videos: TitleVideo[] | undefined;
  /** The metadata lookup is still running; videos arrive with it. */
  pending?: boolean;
  /** Opens the trailer popup on this video. Resolution happens in there. */
  onPlay: (video: TitleVideo) => void;
  /** Allows finding more public trailers on demand. */
  onSearchMore?: () => void;
  searchingMore?: boolean;
  /** Forgets the trailers "Find more" added; offered only when it added some. */
  onClearFound?: () => void;
}

const VideoCard: React.FC<{
  video: TitleVideo;
  onPlay: (video: TitleVideo) => void;
}> = ({ video, onPlay }) => {
  const duration = formatVideoDuration(video.durationSeconds);
  const year = formatVideoDate(video.publishedAt);

  /**
   * The caption's second line, assembled from whatever is known.
   *
   * Every part is conditional and the row is dropped entirely when none exists
   * — the same rule the About table follows. Measured: nothing keyless
   * publishes a duration or a date, so on a freshly opened page this is usually
   * the publisher alone, and after a trailer has been played once it gains the
   * rest from yt-dlp's reply.
   */
  const facts = [video.publisher, duration, year].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      className="video-card"
      onClick={() => onPlay(video)}
      // The full publisher title, which the chip deliberately shortens.
      title={video.title}
      aria-label={`Play ${video.label}`}
    >
      <span className="video-card__frame">
        <Poster
          src={video.thumbnailUrl}
          title={video.label}
          decorative
          className="video-card__image"
          fallback={
            <span className="video-card__placeholder" aria-hidden>
              <Film size={20} />
            </span>
          }
        />
        <span className="video-card__play" aria-hidden>
          <Play size={18} fill="currentColor" />
        </span>
        {duration && <span className="video-card__duration">{duration}</span>}
      </span>

      <span className="video-card__caption">
        <span className="video-card__label">{video.label}</span>
        {facts && <span className="video-card__facts">{facts}</span>}
      </span>
    </button>
  );
};

const VideoRailGroup: React.FC<{
  heading?: string;
  label: string;
  videos: TitleVideo[];
  onPlay: (video: TitleVideo) => void;
}> = ({ heading, label, videos, onPlay }) => {
  const { trackRef, overflow, scrollPrev, scrollNext, measure } = useHorizontalRail();
  useEffect(() => {
    measure();
  }, [videos.length, measure]);
  return (
    <div className="video-group">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
        {heading ? <h3 className="video-group__heading">{heading}</h3> : <span />}
        <HorizontalRailControls
          label={label}
          overflow={overflow}
          onPrev={scrollPrev}
          onNext={scrollNext}
        />
      </div>
      <div className="video-rail h-rail__track" ref={trackRef}>
        {videos.map((video) => (
          <VideoCard key={video.id} video={video} onPlay={onPlay} />
        ))}
      </div>
    </div>
  );
};

export const TrailerGallery: React.FC<TrailerGalleryProps> = ({
  videos,
  pending,
  onPlay,
  onSearchMore,
  searchingMore,
  onClearFound,
}) => {
  const grouped = useMemo(() => groupVideos(videos ?? []), [videos]);
  const state = videoSectionState({ videos, pending });

  /**
   * Related videos are collapsed behind a count, and trailers never are.
   *
   * A rail of featurettes below the trailers is a second thing competing with
   * the first; the count is on the button, so nothing is hidden without saying
   * how much.
   */
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [viewAll, setViewAll] = useState(false);

  if (state === 'nothing' && !searchingMore) return null;

  const actions = (
    <>
      {onSearchMore && (
        <SectionAction
          icon={searchingMore ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
          label="Find more"
          title="Search public sites for more trailers"
          onClick={onSearchMore}
          disabled={searchingMore}
        />
      )}
      {onClearFound && (
        <SectionAction
          icon={<Eraser size={13} />}
          label="Clear found"
          title="Remove the trailers found with Find more"
          onClick={onClearFound}
        />
      )}
    </>
  );

  if (state === 'looking') {
    return (
      <DetailSection id="trailers" title="Trailers & videos" icon={<Film size={16} />} actions={actions}>
        <p className="metadata-status" role="status">
          <Loader2 size={13} className="spin" />
          <span>Looking for trailers…</span>
        </p>
      </DetailSection>
    );
  }

  const everything = [...grouped.trailerGroups.flatMap((group) => group.videos), ...grouped.related];

  return (
    <DetailSection
      id="trailers"
      title="Trailers & videos"
      icon={<Film size={16} />}
      count={grouped.total}
      actions={actions}
      onViewAll={grouped.total > 3 ? () => setViewAll(true) : undefined}
    >
      {grouped.trailerGroups.map((group) => (
        <VideoRailGroup
          key={group.heading ?? 'all'}
          heading={group.heading ?? undefined}
          label={group.heading ?? 'Trailers & videos'}
          videos={group.videos}
          onPlay={onPlay}
        />
      ))}

      {grouped.related.length > 0 && (
        <div className="video-group">
          <button
            type="button"
            className="video-group__toggle"
            onClick={() => setRelatedOpen((open) => !open)}
            aria-expanded={relatedOpen}
          >
            {relatedOpen ? 'Hide' : 'Show'} related videos
            <span className="detail-facts__count">{grouped.related.length}</span>
          </button>
          {relatedOpen && (
            <div className="video-rail">
              {grouped.related.map((video) => (
                <VideoCard key={video.id} video={video} onPlay={onPlay} />
              ))}
            </div>
          )}
        </div>
      )}

      {viewAll && (
        <CollectionDialog
          title="Trailers & videos"
          count={everything.length}
          icon={<Film size={18} />}
          layout="wide"
          onClose={() => setViewAll(false)}
        >
          {everything.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              onPlay={(chosen) => {
                setViewAll(false);
                onPlay(chosen);
              }}
            />
          ))}
        </CollectionDialog>
      )}
    </DetailSection>
  );
};
