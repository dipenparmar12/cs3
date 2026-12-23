import type { ExtensionJob, ExtensionJobQueue, ExtensionJobRequest } from '../extensionJobs.ts';

/** Extensions a restore still has to install, kept until each has had its turn. */
export const RESTORED_EXTENSIONS_KEY = 'cs3_restore_extensions';

/** Launches in a row that got nowhere, then it is dropped: a repository that is gone is not asked for ever. */
const MAX_LAUNCHES = 5;

/** What is needed to find an extension again; its address is read afresh from its repository. */
export interface RestoredExtension {
  internalName: string;
  name: string;
  repositoryUrl: string;
  version?: number;
}

interface Pending {
  launches: number;
  extensions: RestoredExtension[];
}

interface Options {
  store: { getObject<T>(key: string, fallback?: T | null): T | null; setObject<T>(key: string, value: T): void };
  queue: Pick<ExtensionJobQueue, 'enqueue' | 'whenSettled'>;
}

/**
 * Carries the extensions of a restore over a restart.
 *
 * A restore queues them as background installs and then recommends restarting
 * the app, whose queue lives in memory: pressing "Restart now" right away kept
 * 1 extension of 65 (packaged build, 2026-12-23). So what is waiting is stored
 * before it is queued, and the next launch goes on with it.
 */
export class RestoredExtensions {
  private readonly options: Options;
  /** Handed to the queue in this launch and not finished yet. */
  private readonly queued = new Set<string>();
  private resuming = false;
  private closing = false;

  constructor(options: Options) {
    this.options = options;
  }

  /** Queues a restore's installs and updates, and remembers the installs. */
  queue(requests: ExtensionJobRequest[]): void {
    const rows = requests.flatMap((request): RestoredExtension[] =>
      request.kind === 'install'
        ? [{
            internalName: request.plugin.internalName,
            name: request.plugin.name,
            repositoryUrl: request.repositoryUrl,
            version: request.plugin.version,
          }]
        : []
    );
    const pending = this.read();
    const added = new Set(rows.map((row) => row.internalName));
    for (const name of added) this.queued.add(name);
    this.write({
      launches: this.resuming ? pending.launches : 0,
      extensions: [...pending.extensions.filter((row) => !added.has(row.internalName)), ...rows],
    });

    const { ids, refused } = this.options.queue.enqueue(requests);
    this.forget(refused.map((request) => request.target));
    for (const id of new Set(ids)) {
      void this.options.queue.whenSettled([id]).then((jobs: ExtensionJob[]) => {
        // Installed, failed with its reason on the screen, or stopped by the viewer.
        if (!this.closing) this.forget(jobs.map((job) => job.target));
      });
    }
  }

  /**
   * Goes on with what the last launch did not get to. `install` queues what it
   * can through `queue` above and answers with the extensions whose repository
   * did not answer; those wait for another launch.
   */
  async resume(install: (rows: RestoredExtension[]) => Promise<readonly RestoredExtension[]>): Promise<void> {
    const { launches, extensions } = this.read();
    if (extensions.length === 0) return;
    if (launches >= MAX_LAUNCHES) {
      this.options.store.setObject(RESTORED_EXTENSIONS_KEY, null);
      return;
    }
    this.write({ launches: launches + 1, extensions });
    this.resuming = true;
    let unanswered: Set<string>;
    try {
      unanswered = new Set((await install(extensions)).map((row) => row.internalName));
    } finally {
      this.resuming = false;
    }
    if (this.closing) return;
    // What is neither waiting in the queue nor for its repository is installed, or cannot be had any more.
    const pending = this.read();
    this.write({
      ...pending,
      extensions: pending.extensions.filter((row) => this.queued.has(row.internalName) || unanswered.has(row.internalName)),
    });
  }

  /** The app is closing: what it cancels now is not finished. */
  hold(): void {
    this.closing = true;
  }

  private forget(targets: readonly string[]): void {
    const gone = new Set(targets);
    for (const name of [...this.queued]) if (gone.has(`ext:${name}`)) this.queued.delete(name);
    const pending = this.read();
    const extensions = pending.extensions.filter((row) => !gone.has(`ext:${row.internalName}`));
    // Getting somewhere, so a long list may take as many launches as it needs.
    if (extensions.length !== pending.extensions.length) this.write({ launches: 0, extensions });
  }

  private read(): Pending {
    const saved = this.options.store.getObject<Partial<Pending>>(RESTORED_EXTENSIONS_KEY);
    const extensions = Array.isArray(saved?.extensions) ? saved.extensions : [];
    return {
      launches: Number.isSafeInteger(saved?.launches) ? saved!.launches! : 0,
      extensions: extensions.filter((row) =>
        typeof row?.internalName === 'string' && typeof row.repositoryUrl === 'string' && row.repositoryUrl !== ''),
    };
  }

  private write(pending: Pending): void {
    this.options.store.setObject(RESTORED_EXTENSIONS_KEY, pending.extensions.length > 0 ? pending : null);
  }
}
