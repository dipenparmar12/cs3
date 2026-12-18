import fs from 'node:fs';

import type { FormatSupportReport, MediaToolName, RendererCapabilities } from '../../src/types/media.ts';
import {
  buildFormatReport,
  emptyInventory,
  probeTool,
  rememberedFor,
  toStore,
  type StoredInventories,
  type ToolInventory,
  type ToolRunner,
} from './formatInventory.ts';
import { fingerprintOf } from './toolCapabilities.ts';

export interface FormatSupportDeps {
  resolveFfmpeg: () => string | null;
  resolveMpv: () => string | null;
  rendererCapabilities: () => RendererCapabilities | null;
  /** Where the inventory is remembered between launches. */
  cacheFile: string;
  /** Must not block the main thread: `runToolOffThread` in the app. */
  run: ToolRunner;
}

/**
 * Settings → Help & repair → Media compatibility, behind `media:getFormatSupport`.
 *
 * Asked only when someone opens that panel, never at launch: eleven short
 * processes are cheap off the main thread but not free, and nothing in
 * playback reads this yet. The answer is remembered per binary (path, size,
 * mtime), so the second open, and every launch after, reads a file. `refresh`
 * asks again regardless, for after a driver or codec-pack change the
 * fingerprint cannot see.
 */
export class FormatSupportService {
  private inFlight: Promise<FormatSupportReport> | null = null;
  private readonly deps: FormatSupportDeps;

  constructor(deps: FormatSupportDeps) {
    this.deps = deps;
  }

  public getReport(options: { refresh?: boolean } = {}): Promise<FormatSupportReport> {
    // Two panels opening at once share one round of questions.
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.build(Boolean(options.refresh)).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async build(refresh: boolean): Promise<FormatSupportReport> {
    const stored = refresh ? null : this.read();
    const binaries: Array<[MediaToolName, string | null]> = [
      ['ffmpeg', this.deps.resolveFfmpeg()],
      ['mpv', this.deps.resolveMpv()],
    ];

    let cached = true;
    const inventories: ToolInventory[] = await Promise.all(
      binaries.map(async ([tool, binary]) => {
        const fingerprint = binary ? fingerprintOf(binary) : null;
        // Absent is absent: nothing to ask, and nothing that makes the rest stale.
        if (!binary || !fingerprint) return emptyInventory(tool, null);
        const remembered = rememberedFor(stored, tool, fingerprint);
        if (remembered) return remembered;
        cached = false;
        return probeTool(tool, binary, fingerprint, this.deps.run);
      })
    );

    if (!cached) this.write(toStore(inventories));
    return buildFormatReport(inventories, this.deps.rendererCapabilities(), { cached });
  }

  private read(): StoredInventories | null {
    try {
      return JSON.parse(fs.readFileSync(this.deps.cacheFile, 'utf8')) as StoredInventories;
    } catch {
      return null;
    }
  }

  private write(stored: StoredInventories): void {
    try {
      fs.writeFileSync(this.deps.cacheFile, JSON.stringify(stored), 'utf8');
    } catch {
      // Asked again next time; only the saving is lost.
    }
  }
}
