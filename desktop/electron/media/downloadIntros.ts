import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { DownloadState, type DownloadTask } from '../../src/types/download.ts';
import type { Segment } from '../../src/utils/mediaSegments.ts';
import { fingerprint, longestShared, RATE, type Fingerprint } from './soundMatch.ts';

/**
 * Intro and credits of a downloaded episode, from the sound it shares with
 * another downloaded episode of its season (issue #104). Reads two files on
 * this disk and asks nobody. An episode that is streamed is not done: the
 * other one would have to be fetched for it.
 */

/** An intro begins and ends in here; so do credits, counted from the end. */
const START_SECONDS = 600;
const END_SECONDS = 600;
/** Read on past this episode's end: the other one may be longer. */
const LONGER_SECONDS = 240;
/** Shorter is a channel's ident or a sting between scenes; longer is not a title song. */
const INTRO = { least: 15, most: 180 };
const CREDITS = { least: 20, most: 480 };
/** A season's first and last episode are often cut differently, so a second neighbour is tried. */
const NEIGHBOURS = 2;
const DECODE_MS = 90_000;
const PRINTS_KEPT = 12;

interface Prints {
  start: Fingerprint;
  end: Fingerprint;
  /** Where `end` begins in the file. */
  endsFrom: number;
}

type ReadSound = (file: string, from: number, seconds: number) => Promise<Int16Array>;

/** Sound only, small and mono, straight from ffmpeg's output. */
export function readSound(ffmpeg: string): ReadSound {
  return (file, from, seconds) =>
    new Promise((resolve, reject) => {
      const child = spawn(ffmpeg, [
        '-v', 'error', '-nostdin', '-ss', String(from), '-t', String(seconds), '-i', file,
        '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1',
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const timer = setTimeout(() => child.kill(), DECODE_MS);
      const chunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.on('error', reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(new Error(`The sound could not be read (${code}).`));
        const bytes = Buffer.concat(chunks);
        const samples = new Int16Array(Math.floor(bytes.length / 2));
        for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(i * 2);
        resolve(samples);
      });
    });
}

/** The nearest other episodes of this one's season that are on the disk. */
export function neighboursOf(task: DownloadTask, tasks: readonly DownloadTask[]): DownloadTask[] {
  if (task.episodeNumber === undefined) return [];
  const series = (entry: DownloadTask) => (entry.parentTitle ?? entry.title).toLowerCase();
  const away = (entry: DownloadTask) => Math.abs(entry.episodeNumber! - task.episodeNumber!);
  return tasks
    .filter((other) =>
      other.state === DownloadState.Completed && other.episodeNumber !== undefined && away(other) > 0 &&
      other.seasonNumber === task.seasonNumber && series(other) === series(task))
    .sort((a, b) => away(a) - away(b))
    .slice(0, NEIGHBOURS);
}

export class DownloadIntros {
  private readonly tasks: () => readonly DownloadTask[];
  private readonly read: () => ReadSound | null;
  /** By file and size; a season watched in one go compares each episode twice. */
  private readonly prints = new Map<string, Promise<Prints>>();
  private last: Promise<unknown> = Promise.resolve();

  constructor(tasks: () => readonly DownloadTask[], read: () => ReadSound | null) {
    this.tasks = tasks;
    this.read = read;
  }

  /** One at a time: it runs beside the film that is playing. */
  find(id: string, duration: number): Promise<Segment[]> {
    const next = this.last.then(() => this.search(id, duration));
    this.last = next.catch(() => undefined);
    return next;
  }

  private async search(id: string, duration: number): Promise<Segment[]> {
    const read = this.read();
    const tasks = this.tasks();
    const task = tasks.find((entry) => entry.id === id);
    if (!read || !task || !(duration > 120)) return [];
    const segments: Segment[] = [];
    for (const other of neighboursOf(task, tasks)) {
      const mine = await this.printsOf(read, task.targetFilePath, duration);
      const theirs = await this.printsOf(read, other.targetFilePath, duration).catch(() => null);
      if (!theirs) continue;
      if (!segments.some((part) => part.kind === 'intro')) {
        const intro = await longestShared(mine.start, theirs.start, INTRO.least);
        if (intro && intro.seconds <= INTRO.most) {
          segments.push({ kind: 'intro', start: intro.a, end: intro.a + intro.seconds, last: false, sure: true });
        }
      }
      if (!segments.some((part) => part.kind === 'credits')) {
        const credits = await longestShared(mine.end, theirs.end, CREDITS.least);
        if (credits && credits.seconds <= CREDITS.most) {
          const start = mine.endsFrom + credits.a;
          const end = Math.min(duration, start + credits.seconds);
          // The same song also opens some episodes; what is found twice is the intro.
          if (!segments.some((part) => start < part.end)) segments.push({ kind: 'credits', start, end, last: end >= duration - 10, sure: true });
        }
      }
      if (segments.length === 2) break;
    }
    return segments.sort((a, b) => a.start - b.start);
  }

  private printsOf(read: ReadSound, file: string, duration: number): Promise<Prints> {
    const key = `${file}|${fs.statSync(file).size}`;
    const kept = this.prints.get(key);
    if (kept) return kept;
    const made = (async (): Promise<Prints> => {
      // Half each at most, so that no sound is in both.
      const first = Math.min(START_SECONDS, duration / 2);
      const endsFrom = Math.max(first, duration - END_SECONDS);
      const start = await fingerprint(await read(file, 0, first));
      const end = await fingerprint(await read(file, endsFrom, END_SECONDS + LONGER_SECONDS));
      return { start, end, endsFrom };
    })();
    this.prints.set(key, made);
    made.catch(() => this.prints.delete(key));
    if (this.prints.size > PRINTS_KEPT) this.prints.delete(this.prints.keys().next().value!);
    return made;
  }
}
