import type { MeasuredMedia } from '../../types/torrent.ts';

type Size = { width?: number; height?: number } | null | undefined;

/** The picture a source holds, from whoever is in a position to know. */
export function measuredMedia({ transport, converted, video, sizeBytes, ladder, element, native }: {
  transport?: string;
  /** What is on screen was made by the converter, at a size of its choosing. */
  converted: boolean;
  /** What the inspector read. For a playlist it fills in 1920×1080 when it could not. */
  video?: Size;
  sizeBytes?: number;
  /** The best step a playlist offers: the player may be showing a smaller one. */
  ladder?: Size;
  element?: Size;
  /** mpv, or the protected player. */
  native?: Size;
}): MeasuredMedia | null {
  const file = transport === 'progressive';
  const known = (size: Size) => (size && Number(size.width) > 0 && Number(size.height) > 0 ? size : null);
  const picture = file
    ? known(video) ?? known(native) ?? (converted ? null : known(element))
    : known(ladder) ?? known(native) ?? (converted ? null : known(element));
  if (!picture) return null;
  return {
    width: picture.width!,
    height: picture.height!,
    // Under a megabyte is an error page or a stub, not a film.
    ...(file && sizeBytes && sizeBytes > 1_000_000 ? { sizeBytes } : {}),
  };
}
