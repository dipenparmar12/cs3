import type { Bookmark } from '../../electron/cs3/bookmarkStore';
import type { SavedPlayback } from '../types/library';
import type { ResumeTarget } from '../types/player';

/** Library and the player open exactly the saved release the viewer picked. */
export function savedPlaybackTarget(bookmark: Bookmark, playback: SavedPlayback): ResumeTarget {
  const provider = playback.source?.providerName ?? playback.source?.indexerName ?? bookmark.origin.provider;
  const pageOrigin = provider === bookmark.origin.provider ? bookmark.origin : undefined;
  return {
    title: bookmark.title,
    originalTitle: bookmark.originalTitle,
    year: bookmark.year,
    mediaUrl: bookmark.mediaUrl,
    posterUrl: bookmark.posterUrl,
    season: playback.season,
    episode: playback.episode,
    episodeTitle: playback.episodeTitle,
    resumeAt: playback.positionSeconds ?? 0,
    preferSource: playback.source,
    preferences: playback.preferences,
    provenance: {
      provider,
      extensionName: playback.source?.extension ?? pageOrigin?.extensionName,
      repositoryName: playback.source?.repository ?? pageOrigin?.repositoryName,
    },
  };
}

export function savedSourceName(playback: SavedPlayback): string {
  const source = playback.source;
  const episode = playback.episode !== undefined ? `S${playback.season ?? 1}·E${playback.episode} ` : '';
  const name = source?.providerName ?? source?.indexerName ?? source?.title ?? 'Saved source';
  const lang = playback.preferences?.audioLabel ?? playback.preferences?.audioLanguage;
  const res = source?.resolution ? `${source.resolution}p` : '';
  const extra = [res, lang].filter(Boolean).join(' · ');
  return `${episode}${name}${extra ? ` · ${extra}` : ''}`;
}
