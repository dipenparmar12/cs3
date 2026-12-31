/**
 * Pure Shaka Player configuration & track normalization.
 *
 * Extracted from `shakaSession.ts` so multi-DRM key-system mapping (Widevine,
 * PlayReady SL2000/SL3000, ClearKey), license request header filtering, service
 * certificates, and DASH audio/caption track deduplication are unit-tested
 * without a browser DOM.
 */
import { clearKeysToHex, decodeCertificateBytes } from './clearKey.ts';
import type { DrmConfiguration } from '../types/media.ts';

export interface ShakaDrmPlan {
  drm: {
    clearKeys?: Record<string, string>;
    servers?: Record<string, string>;
    advanced?: Record<
      string,
      {
        videoRobustness?: string[];
        audioRobustness?: string[];
        serverCertificate?: Uint8Array;
      }
    >;
  };
  /** Custom headers to attach exclusively on `RequestType.LICENSE` requests. */
  licenseHeaders: Record<string, string>;
}

export interface ShakaAudioOption {
  id: string;
  language: string;
  role: string;
  label: string;
  channels?: number;
  active: boolean;
}

export interface ShakaTextOption {
  id: number;
  language: string;
  label: string;
  kind?: string;
  mimeType?: string;
  active: boolean;
}

export interface RawShakaVariant {
  id: number;
  active?: boolean;
  language?: string | null;
  roles?: string[] | null;
  audioRoles?: string[] | null;
  label?: string | null;
  channelsCount?: number | null;
  audioCodec?: string | null;
}

export interface RawShakaTextTrack {
  id: number;
  active?: boolean;
  language?: string | null;
  label?: string | null;
  kind?: string | null;
  mimeType?: string | null;
  roles?: string[] | null;
}

const KEY_SYSTEM_MAP: Record<string, readonly string[]> = {
  widevine: ['com.widevine.alpha'],
  // Both modern Windows 10/11 hardware-backed PlayReady and legacy PlayReady.
  playready: ['com.microsoft.playready.recommendation', 'com.microsoft.playready'],
};

/**
 * Builds Shaka's `drm` block and separate `LICENSE` request headers.
 *
 * Shaka ignores any `headers` key placed inside `drm.advanced[keySystem]`;
 * license headers must be applied through `networkingEngine.registerRequestFilter`
 * for `RequestType.LICENSE` only, never leaked to segment CDNs.
 */
export function buildShakaDrmPlan(drm: DrmConfiguration): ShakaDrmPlan | null {
  const licenseHeaders =
    drm.licenseHeaders && Object.keys(drm.licenseHeaders).length > 0
      ? { ...drm.licenseHeaders }
      : {};

  if (drm.type === 'clearkey') {
    const clearKeys = drm.clearKeys ? clearKeysToHex(drm.clearKeys) : {};
    if (Object.keys(clearKeys).length > 0) {
      return { drm: { clearKeys }, licenseHeaders };
    }
    if (drm.licenseUrl) {
      return {
        drm: { servers: { 'org.w3.clearkey': drm.licenseUrl } },
        licenseHeaders,
      };
    }
    return null;
  }

  const keySystems = KEY_SYSTEM_MAP[drm.type];
  if (!keySystems || !drm.licenseUrl) return null;

  const servers: Record<string, string> = {};
  const advanced: NonNullable<ShakaDrmPlan['drm']['advanced']> = {};
  const cert = decodeCertificateBytes(drm.serverCertificate);

  for (const ks of keySystems) {
    servers[ks] = drm.licenseUrl;
    if (ks === 'com.widevine.alpha') {
      advanced[ks] = {
        // Lists since Shaka 5: a bare string is "wrong type" and left out.
        videoRobustness: ['SW_SECURE_CRYPTO'],
        audioRobustness: ['SW_SECURE_CRYPTO'],
        ...(cert ? { serverCertificate: cert } : {}),
      };
    }
  }

  return {
    drm: {
      servers,
      ...(Object.keys(advanced).length > 0 ? { advanced } : {}),
    },
    licenseHeaders,
  };
}

/** Mutates `requestHeaders` in place when Shaka fetches a DRM license. */
export function applyLicenseHeaders(
  isLicenseRequest: boolean,
  requestHeaders: Record<string, string>,
  licenseHeaders: Record<string, string>
): void {
  if (!isLicenseRequest) return;
  for (const [name, value] of Object.entries(licenseHeaders)) {
    if (name && typeof value === 'string') {
      requestHeaders[name] = value;
    }
  }
}

/**
 * Deduplicates Shaka's variant tracks (which multiply every video resolution by
 * every audio rendition) down to distinct `(language, role)` audio choices.
 */
export function summarizeShakaAudioTracks(variants: readonly RawShakaVariant[]): ShakaAudioOption[] {
  const byKey = new Map<string, ShakaAudioOption>();

  for (const variant of variants) {
    const language = (variant.language ?? '').trim();
    const role = (variant.audioRoles?.[0] ?? variant.roles?.[0] ?? '').trim();
    const key = `${language.toLowerCase()}|${role.toLowerCase()}`;
    const existing = byKey.get(key);
    if (existing) {
      if (variant.active) existing.active = true;
      if (!existing.channels && variant.channelsCount) existing.channels = variant.channelsCount;
      continue;
    }
    const langUpper = language ? language.toUpperCase() : '';
    const chLabel =
      variant.channelsCount && variant.channelsCount >= 6
        ? variant.channelsCount >= 8
          ? ' 7.1'
          : ' 5.1'
        : '';
    const roleSuffix = role && role !== 'main' ? ` (${role})` : '';
    const baseLabel =
      (variant.label ?? '').trim() ||
      (langUpper ? `Audio (${langUpper})` : `Track ${byKey.size + 1}`);

    byKey.set(key, {
      id: key,
      language,
      role,
      label: `${baseLabel}${chLabel}${roleSuffix}`,
      ...(variant.channelsCount ? { channels: variant.channelsCount } : {}),
      active: Boolean(variant.active),
    });
  }

  const list = [...byKey.values()];
  if (list.length > 0 && !list.some((item) => item.active)) {
    list[0].active = true;
  }
  return list;
}

/** Normalizes Shaka text & closed-caption tracks (TTML/IMSC1, WebVTT, CEA-608/708). */
export function summarizeShakaTextTracks(tracks: readonly RawShakaTextTrack[]): ShakaTextOption[] {
  return tracks.map((track, idx) => {
    const language = (track.language ?? '').trim();
    const langUpper = language ? language.toUpperCase() : '';
    const isCaption = track.kind === 'captions' || /cea-?[67]08/i.test(track.mimeType ?? '');
    const suffix = isCaption ? ' [CC]' : '';
    const baseLabel =
      (track.label ?? '').trim() ||
      (langUpper ? `Subtitles (${langUpper})` : `Subtitle ${idx + 1}`);
    return {
      id: track.id,
      language,
      label: `${baseLabel}${suffix}`,
      ...(track.kind ? { kind: track.kind } : {}),
      ...(track.mimeType ? { mimeType: track.mimeType } : {}),
      active: Boolean(track.active),
    };
  });
}
