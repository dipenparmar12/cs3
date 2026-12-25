/**
 * Plays a DASH manifest with Shaka Player — multi-DRM (Widevine, PlayReady,
 * ClearKey), multi-audio, TTML/IMSC1/CEA-608/708 captions, and LL-DASH included.
 *
 * Pure DRM and track-shaping logic lives in `shakaConfig.ts` so every key-system
 * rule and header filter is unit-tested under Node without a browser DOM.
 */
import shaka from 'shaka-player';
import {
  applyLicenseHeaders,
  buildShakaDrmPlan,
  summarizeShakaAudioTracks,
  summarizeShakaTextTracks,
  type ShakaAudioOption,
  type ShakaTextOption,
} from './shakaConfig';
import type { SourceCapabilityModel } from '../types/media';
import { formatResolutionLabel, pictureResolution } from './sourceQuality';

export interface ShakaAttachment {
  /** Renditions the manifest advertises, for the quality menu. */
  qualities: Array<{ level: number; label: string; detail?: string }>;
  /** Selects a rendition by its `level`, or `-1` for adaptive. */
  selectQuality(level: number): void;
  /** Distinct audio language/role renditions advertised by the DASH manifest. */
  getAudioTracks(): ShakaAudioOption[];
  /** Switches DASH audio rendition in place without reloading the stream. */
  selectAudioTrack(id: string): void;
  /** Embedded DASH text & closed-caption tracks (TTML/IMSC1, WebVTT, CEA-608/708). */
  getTextTracks(): ShakaTextOption[];
  /** Selects an embedded DASH text track, or `null` to hide embedded DASH text. */
  selectTextTrack(id: number | null): void;
  /** Subscribes to Shaka `trackschanged` / `adaptation` updates. */
  onTracksChanged(listener: () => void): () => void;
  isLive: boolean;
  /** The best picture the manifest offers. */
  top?: { width: number; height: number };
  /** What can be played now, for a live manifest. */
  seekRange(): { start: number; edge: number };
  destroy(): Promise<void>;
}

/**
 * Attaches Shaka to an element and loads the manifest.
 *
 * Rejects rather than resolving on a load failure, so the caller's failover
 * ladder sees it as this source not working — the same contract the element's
 * own `error` event has.
 */
export async function attachShaka(
  video: HTMLVideoElement,
  manifestUrl: string,
  capability: SourceCapabilityModel
): Promise<ShakaAttachment> {
  shaka.polyfill.installAll();

  const player = new shaka.Player();
  await player.attach(video);

  // Among renditions of the same film, those this computer decodes smoothly and
  // on its graphics chip. Low-latency streaming needs nothing: Shaka 5 has it on.
  player.configure({ preferredDecodingAttributes: ['smooth', 'powerEfficient'] });

  const drmPlan = buildShakaDrmPlan(capability.drm);
  if (drmPlan) {
    player.configure({ drm: drmPlan.drm });
    if (Object.keys(drmPlan.licenseHeaders).length > 0) {
      player.getNetworkingEngine()?.registerRequestFilter((type, request) => {
        applyLicenseHeaders(
          type === shaka.net.NetworkingEngine.RequestType.LICENSE,
          request.headers,
          drmPlan.licenseHeaders
        );
      });
    }
  }

  try {
    await player.load(manifestUrl);
  } catch (error) {
    await player.destroy().catch(() => {});
    throw error instanceof Error ? error : new Error(String(error));
  }

  // Deduplicate qualities by height+bandwidth so multi-audio manifests don't list "1080p" 4 times.
  const seenQualities = new Set<string>();
  const qualities = player
    .getVariantTracks()
    .slice()
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0))
    .filter((track) => {
      const key = `${track.height ?? 0}:${track.videoBandwidth ?? track.bandwidth ?? 0}`;
      if (seenQualities.has(key)) return false;
      seenQualities.add(key);
      return true;
    })
    .map((track) => ({
      level: track.id,
      label: track.height ? formatResolutionLabel(pictureResolution(track.width ?? 0, track.height)) : `Track ${track.id}`,
      detail: (track.videoBandwidth ?? track.bandwidth)
        ? `${Math.round((track.videoBandwidth ?? track.bandwidth) / 1000)} kbps`
        : undefined,
    }));

  const [best] = player.getVariantTracks().filter((track) => track.height && track.width)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  return {
    qualities,
    top: best && { width: best.width!, height: best.height! },
    isLive: player.isLive(),
    seekRange() {
      const { start, end } = player.seekRange();
      return { start, edge: end };
    },
    selectQuality(level: number) {
      if (level < 0) {
        player.configure({ abr: { enabled: true } });
        return;
      }
      const currentAudio = player.getVariantTracks().find((t) => t.active);
      const target =
        player
          .getVariantTracks()
          .find(
            (candidate) =>
              candidate.id === level ||
              (currentAudio &&
                candidate.height === player.getVariantTracks().find((c) => c.id === level)?.height &&
                candidate.language === currentAudio.language)
          ) ?? player.getVariantTracks().find((candidate) => candidate.id === level);
      if (!target) return;
      player.configure({ abr: { enabled: false } });
      player.selectVariantTrack(target, true);
    },
    getAudioTracks() {
      return summarizeShakaAudioTracks(player.getVariantTracks());
    },
    selectAudioTrack(id: string) {
      const [language = '', role = ''] = id.split('|');
      const variants = player.getVariantTracks();
      const active = variants.find((v) => v.active);
      const matching = variants.filter((v) => {
        const vLang = (v.language ?? '').trim().toLowerCase();
        const vRole = (v.audioRoles?.[0] ?? v.roles?.[0] ?? '').trim().toLowerCase();
        return vLang === language && (!role || vRole === role);
      });
      if (matching.length === 0) return;
      const best =
        matching.find((v) => active && v.height === active.height) ??
        matching.sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
      if (best) player.selectVariantTrack(best, true);
    },
    getTextTracks() {
      return summarizeShakaTextTracks(player.getTextTracks());
    },
    selectTextTrack(id: number | null) {
      if (id === null) {
        player.selectTextTrack(null);
        return;
      }
      const track = player.getTextTracks().find((candidate) => candidate.id === id);
      if (track) player.selectTextTrack(track);
    },
    onTracksChanged(listener: () => void) {
      player.addEventListener('trackschanged', listener);
      player.addEventListener('adaptation', listener);
      player.addEventListener('textchanged', listener);
      return () => {
        player.removeEventListener('trackschanged', listener);
        player.removeEventListener('adaptation', listener);
        player.removeEventListener('textchanged', listener);
      };
    },
    async destroy() {
      await player.destroy().catch(() => {});
    },
  };
}
