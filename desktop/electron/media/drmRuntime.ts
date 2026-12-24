/**
 * Runtime Widevine CDM initialization for castLabs Electron for Content Security (ECS).
 *
 * Stock Electron exports no `components` object; ECS exports `components.whenReady()`
 * and `components.status()`, which trigger Google's Component Updater to fetch or
 * load the Widevine CDM on demand (explicitly required in ECS v46+).
 *
 * Purely optional at runtime: on stock Electron `ensureWidevineCdmReady()` resolves
 * immediately so non-DRM builds pay zero startup or runtime cost.
 */
import { describeError } from '../../src/utils/errors.ts';

export interface EcsComponentInfo {
  status?: string;
  version?: string;
  id?: string;
}

export interface EcsComponentsApi {
  whenReady?: () => Promise<unknown>;
  status?: () => Record<string, EcsComponentInfo> | EcsComponentInfo[];
}

export interface WidevineRuntimeStatus {
  ecsSupported: boolean;
  ready: boolean;
  version: string | null;
  error: string | null;
}

export class DrmRuntime {
  private readonly getApi: () => EcsComponentsApi | null;
  private readyPromise: Promise<boolean> | null = null;
  private isReady = false;
  private lastError: string | null = null;

  constructor(getApi: () => EcsComponentsApi | null) {
    this.getApi = getApi;
  }

  public ensureReady(timeoutMs = 15_000): Promise<boolean> {
    const api = this.getApi();
    if (!api || typeof api.whenReady !== 'function') {
      return Promise.resolve(false);
    }
    if (this.isReady) return Promise.resolve(true);
    if (this.readyPromise) return this.readyPromise;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Widevine CDM initialization timed out.')), timeoutMs);
    });

    this.readyPromise = Promise.race([api.whenReady(), deadline])
      .then(() => {
        this.isReady = true;
        this.lastError = null;
        return true;
      })
      .catch((error: unknown) => {
        // Clear `readyPromise` so an offline machine can retry once back online.
        this.readyPromise = null;
        this.lastError = describeError(error);
        return false;
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });

    return this.readyPromise;
  }

  public status(): WidevineRuntimeStatus {
    const api = this.getApi();
    if (!api || typeof api.whenReady !== 'function') {
      return { ecsSupported: false, ready: false, version: null, error: null };
    }
    let version: string | null = null;
    try {
      const raw = api.status?.();
      if (Array.isArray(raw)) {
        const wv = raw.find((item) => /widevine|evd/i.test(String(item?.id ?? '')));
        version = wv?.version && wv.version !== '0.0.0.0' ? wv.version : null;
      } else if (raw && typeof raw === 'object') {
        for (const [key, item] of Object.entries(raw)) {
          if (/widevine|oimompecagnajdejgnnjijobebaeigek/i.test(key) && item?.version && item.version !== '0.0.0.0') {
            version = item.version;
            break;
          }
        }
      }
    } catch {
      // Status inspection is diagnostic only.
    }
    return {
      ecsSupported: true,
      ready: this.isReady || version !== null,
      version,
      error: this.lastError,
    };
  }
}
