/**
 * Where a fragmented MP4 can start playing from, read from its `sidx` box.
 *
 * ## Why a trailer needs this
 *
 * A YouTube trailer is two DASH rungs muxed live by ffmpeg, and a seek restarts
 * ffmpeg with `-ss <t>` on both inputs. `-c:v copy` can only begin at a
 * keyframe, so the video starts at the keyframe *before* `t` — and
 * `-avoid_negative_ts make_zero` then puts that keyframe at the element's zero.
 * Measured on a fixture with a keyframe every 5 s, seeked to 13 s: the first
 * frame shown was the one from 10 s, and the audio began 3.06 s later. The
 * popup counted the playhead from 13, so the clock ran **3 s ahead of the
 * picture** for the rest of the trailer, and the end was declared 3 s early.
 * YouTube's rungs space keyframes about as widely, and every recovery from a
 * dropped stream is such a seek, which is how "the time and the video are not
 * synced" followed "it stopped a minute in".
 *
 * The fix is to seek *to* a keyframe, so the stream starts exactly where the
 * clock says. A DASH rung lists its keyframes in the segment index at the top of
 * the file: one small read, no decoding.
 *
 * Pure, with no I/O, so it can be tested on bytes.
 */

/** Seconds into the media at which each indexed subsegment's keyframe lies. */
export function keyframeTimes(bytes: Uint8Array): number[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.byteLength) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    let header = 8;
    if (size === 1) {
      if (at + 16 > bytes.byteLength) return null;
      const high = view.getUint32(at + 8);
      const low = view.getUint32(at + 12);
      size = high * 2 ** 32 + low;
      header = 16;
    } else if (size === 0) {
      size = bytes.byteLength - at;
    }
    if (size < header) return null;
    if (type === 'sidx') return parseSidx(view, at + header, Math.min(at + size, bytes.byteLength));
    // The media itself: no index ahead of it means there is none to find.
    if (type === 'moof' || type === 'mdat') return null;
    at += size;
  }
  return null;
}

function parseSidx(view: DataView, start: number, end: number): number[] | null {
  let at = start;
  const need = (n: number) => at + n <= end;
  if (!need(12)) return null;
  const version = view.getUint8(at);
  at += 4; // version + flags
  at += 4; // reference_ID
  const timescale = view.getUint32(at);
  at += 4;
  if (!timescale) return null;
  let earliest: number;
  if (version === 0) {
    if (!need(8)) return null;
    earliest = view.getUint32(at);
    at += 8; // earliest_presentation_time + first_offset
  } else {
    if (!need(16)) return null;
    earliest = view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
    at += 16;
  }
  if (!need(4)) return null;
  const count = view.getUint16(at + 2);
  at += 4; // reserved + reference_count

  const times: number[] = [];
  let elapsed = earliest;
  for (let i = 0; i < count; i++) {
    if (!need(12)) break;
    const reference = view.getUint32(at);
    const duration = view.getUint32(at + 4);
    const sap = view.getUint32(at + 8);
    at += 12;
    // A reference to another index (type 1) says nothing about keyframes here.
    const isMedia = (reference & 0x80000000) === 0;
    const startsWithSap = (sap & 0x80000000) !== 0;
    const sapDelta = sap & 0x0fffffff;
    if (isMedia && startsWithSap) times.push((elapsed + sapDelta) / timescale);
    elapsed += duration;
  }
  return times.length > 0 ? times : null;
}

/**
 * The keyframe a seek to `seconds` should start from: the last one at or before
 * it. A target before the first keyframe starts at the first.
 */
export function keyframeAtOrBefore(times: readonly number[], seconds: number): number {
  let chosen = times[0] ?? 0;
  for (const time of times) {
    // A hair of tolerance, so a target that *is* a keyframe is not sent back a
    // whole segment by floating-point noise.
    if (time <= seconds + 1e-3) chosen = time;
    else break;
  }
  return Math.max(0, chosen);
}
