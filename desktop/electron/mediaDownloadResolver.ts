import path from 'path';
import os from 'os';
import type { DownloadTask } from '../src/types/download';
import { Aria2Engine } from './aria2Engine';
import { downloadName } from '../src/utils/downloadNaming.ts';
import { videoContainerOf } from '../src/utils/mediaContainers.ts';
import { appStorage } from './storage/appStorage.ts';

export class MediaDownloadResolver {
  private aria2: Aria2Engine;

  constructor(aria2: Aria2Engine) {
    this.aria2 = aria2;
  }

  /**
   * Asked per download rather than fixed at construction: it is a setting, and
   * `appStorage` answers with the viewer's choice or the platform's Downloads.
   * The home-directory guess is only the unconfigured (test) fallback.
   */
  public getDefaultDirectory(): string {
    return appStorage().downloadsDir() || path.join(os.homedir(), 'Downloads', 'CloudStream');
  }

  /**
   * Picks the container extension from the source URL.
   *
   * Hard-coding `.mp4` mislabels every MKV the app downloads, which then fails
   * to open in players that trust the extension. Segmented sources are the one
   * genuine exception: yt-dlp remuxes them, and the result really is an MP4.
   */
  private extensionFor(task: Partial<DownloadTask>): string {
    const url = task.link?.url ?? '';
    const clean = url.split(/[?#]/)[0].toLowerCase();
    if (
      task.link?.isM3u8 ||
      task.link?.isDash ||
      clean.endsWith('.m3u8') ||
      clean.endsWith('.m3u') ||
      clean.endsWith('.mpd') ||
      /\/(getm3u8|m3u8|hls|dash|mpd)\b/i.test(clean) ||
      /[?&]format=(m3u8|hls|dash)/i.test(url)
    ) {
      return '.mp4';
    }

    // A torrent's real filename is only known once metadata arrives; the engine
    // overwrites this path at that point.
    if (url.startsWith('magnet:') || /^[a-f0-9]{40}$/i.test(url)) return '.mp4';

    const container = videoContainerOf(clean);
    return container ? `.${container}` : '.mp4';
  }

  /**
   * Where a download writes: the title's folder, and a name that says which
   * copy it is (`downloadNaming.ts`). Two copies can still come out the same,
   * and `DownloadService.claimTargetPath` is what keeps them off each other's
   * bytes. `sameName` is for a series whose name another series already uses.
   */
  public generateTargetFilePath(task: Partial<DownloadTask>, sameName = false): string {
    const name = downloadName(task);
    return path.join(this.getDefaultDirectory(), sameName ? name.folderWithYear : name.folder, name.stem + this.extensionFor(task));
  }

  public async dispatchDownload(task: DownloadTask): Promise<string> {
    const targetPath = task.targetFilePath || this.generateTargetFilePath(task);
    const outputDir = path.dirname(targetPath);
    const fileName = path.basename(targetPath);

    // Route progressive / magnet links to aria2
    return await this.aria2.addUri(
      task.link.url,
      outputDir,
      fileName,
      task.headers
    );
  }
}
