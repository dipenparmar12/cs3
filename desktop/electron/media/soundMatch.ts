/**
 * Finds the stretch of sound two episodes share: the title song, the end credits.
 *
 * A fingerprint is 32 bits for every 62 ms, saying in which of 33 bands between
 * 300 and 2000 Hz the energy rises against its neighbour and against a moment
 * ago (Haitsma and Kalker, 2002). Encoding, loudness and quality change few of
 * those bits; other sound agrees in half of them by chance. The bundled ffmpeg
 * has no fingerprinter of its own (no chromaprint, checked 2026-12-27).
 *
 * Pure. Long work gives way to the rest of the process every few milliseconds.
 */
export const RATE = 5512;
const FRAME = 2048;
const HOP = 344;
const BANDS = 33;
/** Compared with the frame this many before it: neighbours overlap too much to differ. */
const LAG = 2;
/** Agreement is judged over this many frames, two and a half seconds. */
const WINDOW = 40;
/** Of the bits in a window. Measured: one song as AAC and as quieter Opus 0.13 to 0.23, other music never under 0.43. */
const MOST_WRONG = 0.35;
const FRAMES_PER_SECOND = RATE / HOP;

export interface Fingerprint {
  bits: Uint32Array;
  /** 1 where something is heard and it changes: not silence, not a steady hum. */
  active: Uint8Array;
}
/** Of 32767; quieter is the noise of a silent scene. */
const QUIET = 60;
/** How much of a frame's energy is new or gone since `LAG` frames ago. */
const CHANGE = 0.1;
export interface Shared {
  /** Seconds into the first and the second sound. */
  a: number;
  b: number;
  seconds: number;
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

const WINDOWING = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
const COS = Float64Array.from({ length: FRAME / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FRAME));
const SIN = Float64Array.from({ length: FRAME / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / FRAME));
const EDGES = Array.from({ length: BANDS + 1 }, (_, i) => Math.round((300 * (2000 / 300) ** (i / BANDS) * FRAME) / RATE));

/** In place, radix two. */
function transform(re: Float64Array, im: Float64Array): void {
  for (let i = 1, j = 0; i < FRAME; i++) {
    let bit = FRAME >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= FRAME; size <<= 1) {
    const half = size >> 1;
    const step = FRAME / size;
    for (let start = 0; start < FRAME; start += size) {
      for (let k = 0; k < half; k++) {
        const p = start + k;
        const q = p + half;
        const c = COS[k * step]!;
        const s = SIN[k * step]!;
        const x = re[q]! * c + im[q]! * s;
        const y = im[q]! * c - re[q]! * s;
        re[q] = re[p]! - x;
        im[q] = im[p]! - y;
        re[p] = re[p]! + x;
        im[p] = im[p]! + y;
      }
    }
  }
}

/** Of mono samples at `RATE`. */
export async function fingerprint(samples: Int16Array): Promise<Fingerprint> {
  const count = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const print = new Uint32Array(count);
  const active = new Uint8Array(count);
  const energies = Array.from({ length: LAG + 1 }, () => new Float64Array(BANDS));
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let n = 0; n < count; n++) {
    if (n % 128 === 0) await breathe();
    let power = 0;
    for (let i = 0; i < FRAME; i++) {
      const sample = samples[n * HOP + i]!;
      power += sample * sample;
      re[i] = sample * WINDOWING[i]!;
    }
    im.fill(0);
    transform(re, im);
    const energy = energies[n % (LAG + 1)]!;
    for (let band = 0; band < BANDS; band++) {
      let sum = 0;
      for (let bin = EDGES[band]!; bin < EDGES[band + 1]!; bin++) sum += re[bin]! ** 2 + im[bin]! ** 2;
      energy[band] = sum;
    }
    const before = energies[(n + 1) % (LAG + 1)]!;
    let bits = 0;
    let total = 0;
    let changed = 0;
    for (let band = 0; band < BANDS; band++) {
      total += energy[band]! + before[band]!;
      changed += Math.abs(energy[band]! - before[band]!);
    }
    active[n] = power > QUIET * QUIET * FRAME && changed > CHANGE * total ? 1 : 0;
    for (let band = 0; band < BANDS - 1; band++) {
      if (energy[band]! - energy[band + 1]! - (before[band]! - before[band + 1]!) > 0) bits |= 1 << band;
    }
    print[n] = bits;
  }
  return { bits: print, active };
}

function ones(value: number): number {
  let v = value - ((value >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** Silence and a steady hum are alike in everything; neither is a title song. */
function hasContent({ active }: Fingerprint, from: number, to: number): boolean {
  return active.subarray(from, to).reduce((sum, value) => sum + value, 0) > (to - from) / 3;
}

/** The longest stretch both have, however far apart in the two; null when none is `least` seconds long. */
export async function longestShared(first: Fingerprint, second: Fingerprint, least: number): Promise<Shared | null> {
  const a = first.bits;
  const b = second.bits;
  const wanted = Math.round(least * FRAMES_PER_SECOND);
  let best: { from: number; length: number; shift: number } | null = null;
  let since = 0;
  for (let shift = -(a.length - wanted); shift <= b.length - wanted; shift++) {
    const start = Math.max(0, -shift);
    const end = Math.min(a.length, b.length - shift);
    since += end - start;
    if (since > 400_000) {
      since = 0;
      await breathe();
    }
    let wrong = 0;
    let run = -1;
    for (let i = start; i < end; i++) {
      wrong += ones(a[i]! ^ b[i + shift]!);
      if (i - start >= WINDOW) wrong -= ones(a[i - WINDOW]! ^ b[i - WINDOW + shift]!);
      if (i - start < WINDOW - 1) continue;
      const at = i - WINDOW + 1;
      const alike = wrong <= MOST_WRONG * 32 * WINDOW;
      if (alike && run < 0) run = at;
      if (run >= 0 && (!alike || i === end - 1)) {
        // A window counts once half of it is the shared sound, so the edges are half a window in,
        // except where the sound itself begins or ends.
        const from = run === start ? run : run + WINDOW / 2;
        const to = alike ? end : at + WINDOW / 2;
        if (to - from >= wanted && to - from > (best?.length ?? 0) && hasContent(first, from, to)) best = { from, length: to - from, shift };
        run = -1;
      }
    }
  }
  if (!best) return null;
  const time = (frame: number) => (frame + FRAME / HOP / 2) / FRAMES_PER_SECOND;
  return { a: time(best.from), b: time(best.from + best.shift), seconds: best.length / FRAMES_PER_SECOND };
}
