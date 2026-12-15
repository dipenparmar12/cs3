import React, { useEffect, useState } from 'react';
import { Check, Download, Plus, Trash2, X } from 'lucide-react';
import { Badge, ExternalLink } from './primitives';
import { Button } from '../ui';
import { ExtensionCatalog } from './ExtensionCatalog';
import type { InventoryRepositoryRow } from './inventoryView';
import type { ExtensionJob } from './useExtensionJobs';
import type { SitePlugin } from '../../types/plugin';

const CATALOG_FILTERS = {
  query: '',
  tags: new Set<string>(),
  languages: new Set<string>(),
  categories: new Set<string>(),
  status: 'all' as const,
};

/**
 * The relationship inspector docked beside the inventory.
 *
 * Nonmodal on purpose: the list stays usable, clicking another row changes the
 * subject, and closing returns focus to the row that opened it. Technical facts
 * stay folded under About.
 */
export const RepositoryInspector: React.FC<{
  row: InventoryRepositoryRow;
  plugins: SitePlugin[];
  loading: boolean;
  error: string | null;
  warnings: string[];
  installedNames: ReadonlySet<string>;
  busy: string | null;
  jobFor(target: string): ExtensionJob | null;
  onClose(): void;
  onAdd(): void;
  onInstall(plugins: SitePlugin[], repositoryUrl: string): void;
  onUninstall(names: string[]): void;
  onCancelJob(id: string): void;
  onRetryJob(id: string): void;
  onRemoveRepository(): void;
}> = ({
  row,
  plugins,
  loading,
  error,
  warnings,
  installedNames,
  busy,
  jobFor,
  onClose,
  onAdd,
  onInstall,
  onUninstall,
  onCancelJob,
  onRetryJob,
  onRemoveRepository,
}) => {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setAboutOpen(false);
    setSearch('');
  }, [row.key]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const missing = plugins.filter((plugin) => !installedNames.has(plugin.internalName)).length;
  const addJob = jobFor(`repo-add:${row.fetchUrl}`);
  const installJob = jobFor(`repo:${row.fetchUrl}`);
  const working = (job: ExtensionJob | null) =>
    job !== null && (job.state === 'queued' || job.state === 'running');
  const repository = { name: row.name, url: row.fetchUrl };

  return (
    <aside
      className="ext-inspector"
      aria-label={`${row.name} details`}
      tabIndex={-1}
    >
      <header className="ext-inspector__head">
        <div className="ext-inspector__title">
          <strong>{row.name}</strong>
          <span className="ext-drawer__badges">
            {row.official ? (
              <Badge tone={row.verified ? 'success' : 'warning'}>
                {row.verified ? 'verified' : 'unverified'}
              </Badge>
            ) : (
              <Badge>added by you</Badge>
            )}
            {row.adult ? <Badge tone="warning">18+</Badge> : null}
          </span>
        </div>
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={X}
          aria-label="Close details"
          title="Close details (Esc)"
          onClick={onClose}
        />
      </header>

      <p className="ext-inspector__origin">
        Repository
        {row.category ? ` · ${row.category}` : ''}
        {row.language ? ` · ${row.language}` : ''}
      </p>

      <div className="ext-inspector__status">
        {row.installed ? (
          row.listedCount === null ? (
            <span>
              {row.installedCount} installed · listing not checked
            </span>
          ) : (
            <span>
              {row.installedCount} of {row.listedCount} extensions installed
            </span>
          )
        ) : (
          <span>{row.listedCount === null ? 'Not in your list · listing not checked' : `Not in your list · ${row.listedCount} extensions`}</span>
        )}
      </div>

      <div className="ext-inspector__actions">
        {!row.installed ? (
          <Button
            size="compact"
            variant="prominent"
            icon={Plus}
            loading={working(addJob)}
            onClick={onAdd}
          >
            Add repository
          </Button>
        ) : null}
        {missing > 0 ? (
          <Button
            size="compact"
            variant={row.installed ? 'prominent' : 'ambient'}
            icon={Download}
            loading={working(installJob)}
            disabled={loading}
            onClick={() => onInstall(plugins.filter((plugin) => !installedNames.has(plugin.internalName)), row.fetchUrl)}
          >
            Install {missing}
          </Button>
        ) : plugins.length > 0 && row.installed ? (
          <span className="ext-drawer__ok">
            <Check size={13} /> All {plugins.length} extensions installed
          </span>
        ) : null}
        {row.installed ? (
          <Button
            size="compact"
            variant="ambient"
            icon={Trash2}
            disabled={busy === `remove:${row.installedRepository?.url ?? row.fetchUrl}`}
            title="Remove the repository and uninstall the extensions it installed"
            onClick={onRemoveRepository}
          >
            Remove
          </Button>
        ) : null}
      </div>

      {row.description ? <p className="ext-inspector__description">{row.description}</p> : null}

      {plugins.length > 6 ? (
        <input
          className="ui-input ui-input--compact ext-inspector__search"
          type="search"
          aria-label="Search this repository"
          placeholder="Search this repository…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}

      <div className="ext-inspector__body">
        {row.installed || plugins.length > 0 ? (
          <ExtensionCatalog
            repository={repository}
            plugins={
              search.trim()
                ? plugins.filter((plugin) =>
                    [plugin.name, plugin.internalName, plugin.description]
                      .filter(Boolean)
                      .some((text) => String(text).toLowerCase().includes(search.trim().toLowerCase()))
                  )
                : plugins
            }
            warnings={warnings}
            installedNames={new Set(installedNames)}
            filters={CATALOG_FILTERS}
            loading={loading}
            error={error}
            busy={busy}
            jobFor={(internalName) => jobFor(`ext:${internalName}`)}
            embedded
            onInstall={(chosen) => onInstall(chosen, row.fetchUrl)}
            onUninstall={onUninstall}
            onCancelJob={onCancelJob}
            onRetryJob={onRetryJob}
          />
        ) : (
          <>
            {error ? <p className="ext-error">{error}</p> : null}
            <p className="ext-empty">
              {loading
                ? 'Reading the list…'
                : error
                  ? 'The list could not be read.'
                  : 'This repository has no stored listing yet.'}
            </p>
          </>
        )}

        {row.installed && row.extensions.length > 0 && plugins.length === 0 && !loading ? (
          <div className="ext-inspector__installed">
            <h4>Installed here</h4>
            <ul>
              {row.extensions.map(({ extension, providers }) => (
                <li key={extension.internalName}>
                  <strong>{extension.name}</strong>
                  <span>
                    {providers.length === 0
                      ? extension.unavailableReason ?? 'No providers registered'
                      : providers.map((provider) => provider.name).join(', ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <section className="ext-inspector__about">
        <button
          type="button"
          className="ext-section-toggle"
          aria-expanded={aboutOpen}
          onClick={() => setAboutOpen((value) => !value)}
        >
          About this repository
        </button>
        {aboutOpen ? (
          <dl className="ext-drawer__facts">
            <dt>Address</dt>
            <dd>
              <code>{row.fetchUrl}</code>
            </dd>
            {row.url !== row.fetchUrl ? (
              <>
                <dt>Project</dt>
                <dd>
                  <ExternalLink url={row.url} />
                </dd>
              </>
            ) : null}
            <dt>Installed</dt>
            <dd>{row.installedCount}</dd>
            <dt>Providers</dt>
            <dd>
              {row.enabledProviderCount} of {row.providerCount} on
            </dd>
            <dt>Listing</dt>
            <dd>{row.listedCount === null ? 'Not checked' : `${row.listedCount} extensions`}</dd>
            {row.installed ? (
              <>
                <dt>Bundled</dt>
                <dd>{row.bundled ? 'Yes, installed on first launch' : 'No'}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
      </section>
    </aside>
  );
};
