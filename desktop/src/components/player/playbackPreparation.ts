import type { PlaybackStreamRequest, PlaybackStreamResponse } from '../../types/media.ts';

type PreparationApi = {
  preparePlaybackStream(request: PlaybackStreamRequest, id?: string): Promise<PlaybackStreamResponse>;
  cancelMediaPreparation(id: string): Promise<unknown>;
  closePlaybackStream(id: string): Promise<unknown>;
};

/** A single player owns its current preparation, including manual track
 * changes and decoder retries. Other players have independent subscriptions. */
export class PlaybackPreparation {
  private pending?: { api: PreparationApi; id: string };

  cancel(): void {
    const current = this.pending;
    this.pending = undefined;
    if (current) void current.api.cancelMediaPreparation(current.id).catch(() => undefined);
  }

  async start(api: PreparationApi | undefined, request: PlaybackStreamRequest) {
    this.cancel();
    if (!api) return;
    const current = { api, id: crypto.randomUUID() };
    this.pending = current;
    try {
      const response = await api.preparePlaybackStream(request, current.id);
      if (this.pending === current) return response;
      // Main may have finished opening a conversion just before the cancel
      // message arrived. Never attach that session or leave it running.
      if (response.sessionId) void api.closePlaybackStream(response.sessionId).catch(() => undefined);
    } finally {
      if (this.pending === current) this.pending = undefined;
    }
  }
}
