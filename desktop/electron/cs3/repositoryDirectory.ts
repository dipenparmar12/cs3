const INDEX = 'https://raw.githubusercontent.com/recloudstream/cs-repos/master/repos-db.json';
const REFRESH_MS = 6 * 60 * 60 * 1000;

export function directoryAddresses(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 500) throw new Error('Invalid repository directory.');
  const urls = new Set<string>();
  for (const item of value) {
    const address = typeof item === 'string' ? item : item?.url;
    if (typeof address !== 'string') continue;
    try {
      const url = new URL(address);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      url.hash = '';
      if (url.hostname === 'raw.githubusercontent.com') url.pathname = url.pathname.replace('/refs/heads/', '/');
      urls.add(url.href);
    } catch {
      // One malformed entry should not hide the rest of the directory.
    }
  }
  return [...urls];
}

export class RepositoryDirectory {
  private last?: { addresses: string[]; expires: number };
  private inFlight?: Promise<string[]>;

  public async read(fetchIndex: typeof fetch): Promise<{ addresses: string[]; stale: boolean }> {
    if (this.last && Date.now() < this.last.expires) return { addresses: this.last.addresses, stale: false };
    this.inFlight ??= this.refresh(fetchIndex).finally(() => { this.inFlight = undefined; });
    try {
      return { addresses: await this.inFlight, stale: false };
    } catch {
      return { addresses: this.last?.addresses ?? [], stale: true };
    }
  }

  private async refresh(fetchIndex: typeof fetch): Promise<string[]> {
    const response = await fetchIndex(INDEX, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (!response.ok) throw new Error('Could not read the CloudStream repository directory.');
    const addresses = directoryAddresses(await response.json());
    if (!addresses.length) throw new Error('The CloudStream repository directory was empty.');
    this.last = { addresses, expires: Date.now() + REFRESH_MS };
    return addresses;
  }
}
