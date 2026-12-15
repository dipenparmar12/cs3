import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  List,
  Plus,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { Badge, ExternalLink, Toggle } from './primitives';
import { Button } from '../ui';
import { ExtensionCatalog } from './ExtensionCatalog';
import {
  extensionTarget,
  providerTarget,
  repositoryState,
  repositoryTarget,
  sameTarget,
  targetKey,
  type InspectorResolution,
  type InspectorTarget,
} from './inspectorModel';
import type { InventoryRepositoryRow } from './inventoryView';
import type { ExtensionJob } from './useExtensionJobs';
import type { SitePlugin } from '../../types/plugin';
import { languageLabel, tagLabel } from './useExtensionFilters';

const CATALOG_FILTERS = {
  query: '',
  tags: new Set<string>(),
  languages: new Set<string>(),
  categories: new Set<string>(),
  status: 'all' as const,
};

const working = (job: ExtensionJob | null) =>
  job !== null && (job.state === 'queued' || job.state === 'running');

function extensionState(
  resolution: InspectorResolution,
  row: InventoryRepositoryRow
): { label: string; tone: 'success' | 'warning' | 'neutral' } {
  const extension = resolution.extension;
  if (!extension || !extension.extension) return { label: 'Not installed', tone: 'neutral' };
  const treeExtension = extension.extension;
  if (treeExtension.enabled === false) return { label: 'Off', tone: 'neutral' };
  if (row.installedRepository?.enabled === false) {
    return { label: 'Off (repository off)', tone: 'warning' };
  }
  if (treeExtension.effectivelyEnabled === false) return { label: 'Blocked', tone: 'warning' };
  if (extension.providers.length === 0) return { label: 'No providers', tone: 'warning' };
  const enabled = extension.providers.filter(
    (provider) => provider.enabled !== false && provider.effectivelyEnabled !== false
  ).length;
  if (enabled < extension.providers.length) return { label: 'Mixed', tone: 'warning' };
  return { label: 'On', tone: 'success' };
}

function providerState(
  resolution: InspectorResolution,
  row: InventoryRepositoryRow
): { label: string; tone: 'success' | 'warning' | 'neutral' } {
  const provider = resolution.provider;
  const treeExtension = resolution.extension?.extension;
  if (!provider) return { label: 'Missing', tone: 'warning' };
  if (provider.enabled === false) return { label: 'Off', tone: 'neutral' };
  const blocked =
    row.installedRepository?.enabled === false ||
    treeExtension?.enabled === false ||
    provider.effectivelyEnabled === false;
  return blocked ? { label: 'Blocked', tone: 'warning' } : { label: 'On', tone: 'success' };
}

/**
 * The relationship inspector docked beside the inventory.
 *
 * It is a navigator, not a details drawer: the trail and parent links move
 * between repository, extension and provider by stable identity, Back and
 * Forward keep context, and the inventory stays interactive behind it.
 */
export const EntityInspector: React.FC<{
  resolution: InspectorResolution;
  plugins: SitePlugin[];
  loading: boolean;
  error: string | null;
  warnings: string[];
  installedNames: ReadonlySet<string>;
  busy: string | null;
  jobFor(target: string): ExtensionJob | null;
  canBack: boolean;
  canForward: boolean;
  onBack(): void;
  onForward(): void;
  onNavigate(target: InspectorTarget): void;
  onShowInInventory(target: InspectorTarget): void;
  onClose(): void;
  onAdd(row: InventoryRepositoryRow): void;
  onInstall(plugins: SitePlugin[], repositoryUrl: string): void;
  onUninstall(names: string[]): void;
  onCancelJob(id: string): void;
  onRetryJob(id: string): void;
  onRemoveRepository(row: InventoryRepositoryRow): void;
  onToggleRepository(row: InventoryRepositoryRow, enabled: boolean): void;
  onToggleExtension(internalName: string, enabled: boolean): void;
  onToggleProvider(name: string, enabled: boolean): void;
}> = ({
  resolution,
  plugins,
  loading,
  error,
  warnings,
  installedNames,
  busy,
  jobFor,
  canBack,
  canForward,
  onBack,
  onForward,
  onNavigate,
  onShowInInventory,
  onClose,
  onAdd,
  onInstall,
  onUninstall,
  onCancelJob,
  onRetryJob,
  onRemoveRepository,
  onToggleRepository,
  onToggleExtension,
  onToggleProvider,
}) => {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [repoTab, setRepoTab] = useState<'all' | 'installed' | 'available'>('all');
  const { repository: row, extension, provider } = resolution;
  const target = resolution.target;

  useEffect(() => {
    setAboutOpen(false);
    setSearch('');
    setRepoTab('all');
  }, [targetKey(target)]);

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

  const kindLabel = provider ? 'Provider' : extension ? 'Extension' : 'Repository';
  const title = provider
    ? provider.name
    : extension
      ? extension.name
      : target.kind === 'repository'
        ? row.name
        : 'Item not found';
  const state = provider
    ? providerState(resolution, row)
    : extension
      ? extensionState(resolution, row)
      : repositoryState(row);

  const repoOff = row.installedRepository?.enabled === false;
  const treeExtension = extension?.extension;
  const installJob = jobFor(`repo:${row.fetchUrl}`);
  const addJob = jobFor(`repo-add:${row.fetchUrl}`);
  const extensionJob = extension ? jobFor(`ext:${extension.internalName}`) : null;
  const missing = plugins.filter((plugin) => !installedNames.has(plugin.internalName)).length;
  const catalogRepository = { name: row.name, url: row.fetchUrl };

  const showTarget: InspectorTarget =
    extension && !treeExtension
      ? repositoryTarget(row.key)
      : provider
        ? providerTarget(row.key, extension!.internalName, provider.name)
        : extension
          ? extensionTarget(row.key, extension.internalName)
          : repositoryTarget(row.key);

  const renderRepository = () => (
    <>
      <div className="ext-inspector__bar">
        <span className="ext-inspector__status-text">
          {row.installed ? (
            row.listedCount === null ? (
              `${row.installedCount} installed · unchecked`
            ) : (
              `${row.installedCount} / ${row.listedCount} installed`
            )
          ) : row.listedCount === null ? (
            'Not added · unchecked'
          ) : (
            `Not added · ${row.listedCount} extensions`
          )}
        </span>
        <div className="ext-inspector__actions">
          {!row.installed ? (
            <Button
              size="compact"
              variant="prominent"
              icon={Plus}
              loading={working(addJob)}
              onClick={() => onAdd(row)}
            >
              Add
            </Button>
          ) : null}
          {missing > 0 ? (
            <Button
              size="compact"
              variant={row.installed ? 'prominent' : 'ambient'}
              icon={Download}
              loading={working(installJob)}
              disabled={loading}
              onClick={() =>
                onInstall(
                  plugins.filter((plugin) => !installedNames.has(plugin.internalName)),
                  row.fetchUrl
                )
              }
            >
              Install {missing}
            </Button>
          ) : plugins.length > 0 && row.installed ? (
            <span className="ext-drawer__ok">
              <Check size={13} /> All installed
            </span>
          ) : null}
          {row.installed ? (
            <>
              <Button
                size="compact"
                variant="ambient"
                icon={Trash2}
                disabled={busy === `remove:${row.installedRepository?.url ?? row.fetchUrl}`}
                title="Remove the repository and uninstall the extensions it installed"
                onClick={() => onRemoveRepository(row)}
              >
                Remove
              </Button>
              <Toggle
                on={row.installedRepository?.enabled !== false}
                label={`Ask ${row.name} providers when searching`}
                disabled={busy === `repo:${row.installedRepository?.id ?? row.installedRepository?.url}`}
                onChange={(next) => onToggleRepository(row, next)}
              />
            </>
          ) : null}
        </div>
      </div>

      {row.description ? <p className="ext-inspector__description">{row.description}</p> : null}

      {plugins.length > 0 ? (
        <div className="ext-inspector__filter-bar">
          <div className="ext-inspector__tabs" role="tablist" aria-label="Filter repository extensions">
            {(
              [
                { id: 'all', label: 'All', count: plugins.length },
                { id: 'installed', label: 'Installed', count: plugins.length - missing },
                { id: 'available', label: 'Available', count: missing },
              ] as const
            ).map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={repoTab === entry.id}
                className={`ext-inspector__tab${repoTab === entry.id ? ' ext-inspector__tab--on' : ''}`}
                onClick={() => setRepoTab(entry.id)}
              >
                {entry.label}
                <span className="ext-inspector__tab-count">{entry.count}</span>
              </button>
            ))}
          </div>
          {plugins.length > 6 ? (
            <input
              className="ui-input ui-input--compact ext-inspector__search"
              type="search"
              aria-label="Search this repository"
              placeholder="Search…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          ) : null}
        </div>
      ) : null}

      <div className="ext-inspector__body">
        {row.installed || plugins.length > 0 ? (
          <ExtensionCatalog
            repository={catalogRepository}
            plugins={plugins.filter((plugin) => {
              const isInstalled = installedNames.has(plugin.internalName);
              if (repoTab === 'installed' && !isInstalled) return false;
              if (repoTab === 'available' && isInstalled) return false;
              if (!search.trim()) return true;
              return [plugin.name, plugin.internalName, plugin.description]
                .filter(Boolean)
                .some((text) =>
                  String(text).toLowerCase().includes(search.trim().toLowerCase())
                );
            })}
            warnings={warnings}
            installedNames={new Set(installedNames)}
            filters={CATALOG_FILTERS}
            loading={loading}
            error={error}
            busy={busy}
            jobFor={(internalName) => jobFor(`ext:${internalName}`)}
            embedded
            onInspectPlugin={(plugin) => onNavigate(extensionTarget(row.key, plugin.internalName))}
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
              {row.extensions.map(({ extension: installedExtension, providers }) => (
                <li key={installedExtension.internalName}>
                  <button
                    type="button"
                    className="ext-inspector__entity-link"
                    onClick={() => onNavigate(extensionTarget(row.key, installedExtension.internalName))}
                  >
                    <strong>{installedExtension.name}</strong>
                    <span>
                      {providers.length === 0
                        ? installedExtension.unavailableReason ?? 'No providers registered'
                        : providers.map((entry) => entry.name).join(', ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </>
  );

  const renderExtension = () => {
    if (!extension) return null;
    const description = treeExtension?.description ?? extension.plugin?.description;
    const version = treeExtension?.version ?? extension.plugin?.version;
    const authors = treeExtension?.authors ?? extension.plugin?.authors;
    const language = treeExtension?.language ?? extension.plugin?.language;
    const tags =
      extension.providers.flatMap((entry) => entry.supportedTypes ?? []).length > 0
        ? [...new Set(extension.providers.flatMap((entry) => entry.supportedTypes ?? []))]
        : extension.plugin?.tvTypes ?? treeExtension?.tvTypes ?? [];
    const blockedReason = repoOff
      ? `Repository ${row.name} is off`
      : treeExtension?.enabled === false
        ? `Extension ${extension.name} is off`
        : undefined;

    return (
      <>
        <div className="ext-inspector__status">
          <span>
            {treeExtension
              ? `${extension.providers.length} registered ${
                  extension.providers.length === 1 ? 'provider' : 'providers'
                }`
              : 'Known from the repository listing · not installed'}
          </span>
        </div>

        <div className="ext-inspector__origin-row">
          <span>Repository</span>
          <button
            type="button"
            className="ext-link"
            onClick={() => onNavigate(repositoryTarget(row.key))}
          >
            {row.name}
          </button>
        </div>

        <div className="ext-inspector__actions">
          {!treeExtension && extension.plugin ? (
            <Button
              size="compact"
              variant="prominent"
              icon={Download}
              loading={working(extensionJob)}
              onClick={() => onInstall([extension.plugin!], row.fetchUrl)}
            >
              Install
            </Button>
          ) : null}
          {treeExtension ? (
            <Toggle
              on={treeExtension.enabled !== false}
              label={`Enable ${extension.name}`}
              suppressedReason={blockedReason}
              disabled={busy === `ext:${extension.internalName}`}
              onChange={(next) => onToggleExtension(extension.internalName, next)}
            />
          ) : null}
          {treeExtension ? (
            <Button
              size="compact"
              variant="ambient"
              icon={Trash2}
              disabled={
                busy === `uninstall:${extension.internalName}` || working(extensionJob)
              }
              title="Uninstall this extension"
              onClick={() => onUninstall([extension.internalName])}
            >
              Uninstall
            </Button>
          ) : null}
        </div>

        {description ? <p className="ext-inspector__description">{description}</p> : null}

        {version || authors?.length || language || tags.length > 0 ? (
          <p className="ext-inspector__meta">
            {[
              version ? `v${version}` : null,
              language ? languageLabel(language) : null,
              tags.length > 0 ? tags.map((tag) => tagLabel(String(tag))).join(', ') : null,
              authors?.length ? authors.join(', ') : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}

        {treeExtension?.unavailableReason ? (
          <p className="ext-inspector__warn">{treeExtension.unavailableReason}</p>
        ) : null}

        {treeExtension ? (
          <section className="ext-inspector__section">
            <h4 className="ext-inspector__section-title">Providers</h4>
            {extension.providers.length > 0 ? (
              <ul className="ext-inspector__providers">
                {extension.providers.map((entry) => {
                  const own = entry.enabled !== false;
                  const blocked = repoOff || treeExtension.enabled === false || entry.effectivelyEnabled === false;
                  const label = !own ? 'Off' : blocked ? 'Blocked' : 'On';
                  return (
                    <li key={entry.name}>
                      <button
                        type="button"
                        className="ext-inspector__entity-link"
                        onClick={() =>
                          onNavigate(providerTarget(row.key, extension.internalName, entry.name))
                        }
                      >
                        <strong>
                          <Radio size={11} /> {entry.name}
                        </strong>
                        <span>
                          {label}
                          {entry.lang ? ` · ${languageLabel(entry.lang)}` : ''}
                          {entry.supportedTypes?.length
                            ? ` · ${entry.supportedTypes.map((tag) => tagLabel(String(tag))).join(', ')}`
                            : ''}
                        </span>
                      </button>
                      <Toggle
                        on={own}
                        label={`Enable ${entry.name}`}
                        suppressedReason={blockedReason}
                        disabled={busy === `provider:${entry.name}`}
                        onChange={(next) => onToggleProvider(entry.name, next)}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="ext-inspector__warn">
                {treeExtension.unavailableReason ?? 'No providers registered'}
              </p>
            )}
          </section>
        ) : null}
      </>
    );
  };

  const renderProvider = () => {
    if (!provider || !extension) return null;
    const own = provider.enabled !== false;
    const suppressedReason = repoOff
      ? `Repository ${row.name} is off`
      : treeExtension?.enabled === false
        ? `Extension ${extension.name} is off`
        : undefined;
    const blocked = own && (Boolean(suppressedReason) || provider.effectivelyEnabled === false);

    return (
      <>
        <div className="ext-inspector__status">
          <span>
            {!own
              ? 'Its own switch is off.'
              : blocked
                ? 'Off because a parent source is off.'
                : 'Eligible to answer searches when the active profile allows it.'}
          </span>
        </div>

        <div className="ext-inspector__origin-row">
          <span>Extension</span>
          <button
            type="button"
            className="ext-link"
            onClick={() => onNavigate(extensionTarget(row.key, extension.internalName))}
          >
            {extension.name}
          </button>
        </div>
        <div className="ext-inspector__origin-row">
          <span>Repository</span>
          <button
            type="button"
            className="ext-link"
            onClick={() => onNavigate(repositoryTarget(row.key))}
          >
            {row.name}
          </button>
        </div>

        <div className="ext-inspector__actions">
          <Toggle
            on={own}
            label={`Enable ${provider.name}`}
            suppressedReason={suppressedReason}
            disabled={busy === `provider:${provider.name}`}
            onChange={(next) => onToggleProvider(provider.name, next)}
          />
        </div>

        {blocked ? (
          <p className="ext-inspector__blocked">
            Turn on the parent source first, or open it above to review what else it restores.
          </p>
        ) : null}

        <p className="ext-inspector__meta">
          {[
            provider.lang ? languageLabel(provider.lang) : null,
            provider.supportedTypes?.length
              ? provider.supportedTypes.map((tag) => tagLabel(String(tag))).join(', ')
              : null,
            provider.adult ? '18+' : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>

        {extension.providers.length > 1 ? (
          <section className="ext-inspector__section">
            <h4 className="ext-inspector__section-title">
              Other providers in {extension.name}
            </h4>
            <ul className="ext-inspector__providers">
              {extension.providers
                .filter((entry) => entry.name !== provider.name)
                .map((entry) => (
                  <li key={entry.name}>
                    <button
                      type="button"
                      className="ext-inspector__entity-link"
                      onClick={() =>
                        onNavigate(providerTarget(row.key, extension.internalName, entry.name))
                      }
                    >
                      <strong>
                        <Radio size={11} /> {entry.name}
                      </strong>
                      <span>
                        {entry.enabled === false || repoOff || treeExtension?.enabled === false
                          ? 'Off'
                          : 'On'}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ) : null}
      </>
    );
  };

  const renderFacts = () => {
    if (provider && extension) {
      return (
        <dl className="ext-drawer__facts">
          <dt>Provider</dt>
          <dd>{provider.name}</dd>
          {provider.id ? (
            <>
              <dt>Runtime ID</dt>
              <dd>
                <code>{provider.id}</code>
              </dd>
            </>
          ) : null}
          <dt>Extension</dt>
          <dd>{extension.name}</dd>
          <dt>Repository</dt>
          <dd>{row.name}</dd>
          <dt>Own switch</dt>
          <dd>{provider.enabled !== false ? 'On' : 'Off'}</dd>
          <dt>Effective</dt>
          <dd>{state.label}</dd>
        </dl>
      );
    }
    if (extension) {
      return (
        <dl className="ext-drawer__facts">
          <dt>Internal name</dt>
          <dd>
            <code>{extension.internalName}</code>
          </dd>
          <dt>Installed</dt>
          <dd>{extension.installed ? 'Yes' : 'No'}</dd>
          {extension.extension?.version !== undefined || extension.plugin?.version !== undefined ? (
            <>
              <dt>Version</dt>
              <dd>{extension.extension?.version ?? extension.plugin?.version}</dd>
            </>
          ) : null}
          <dt>Repository</dt>
          <dd>{row.name}</dd>
          <dt>Registered providers</dt>
          <dd>{extension.installed ? extension.providers.length : 'Known after install'}</dd>
        </dl>
      );
    }
    return (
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
    );
  };

  return (
    <aside
      className="ext-inspector"
      aria-label={`${title} details`}
      tabIndex={-1}
    >
      <div className="ext-inspector__nav">
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={ArrowLeft}
          aria-label="Back in inspector"
          title="Back"
          disabled={!canBack}
          onClick={onBack}
        />
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={ArrowRight}
          aria-label="Forward in inspector"
          title="Forward"
          disabled={!canForward}
          onClick={onForward}
        />
        <span className="ext-inspector__spacer" />
        <Button
          size="compact"
          variant="ambient"
          icon={List}
          title="Reveal this item in the inventory list"
          onClick={() => onShowInInventory(showTarget)}
        >
          Show in inventory
        </Button>
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={X}
          aria-label="Close details"
          title="Close details (Esc)"
          onClick={onClose}
        />
      </div>

      {resolution.trail.length > 1 ? (
        <nav className="ext-inspector__trail" aria-label="Inspector trail">
          {resolution.trail.map((step, index) => {
            const isCurrent = sameTarget(step.target, target);
            return (
              <React.Fragment key={targetKey(step.target)}>
                {index > 0 ? (
                  <span className="ext-inspector__sep" aria-hidden>
                    /
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-current={isCurrent ? 'page' : undefined}
                  disabled={isCurrent}
                  onClick={() => onNavigate(step.target)}
                >
                  {step.label}
                </button>
              </React.Fragment>
            );
          })}
        </nav>
      ) : null}

      <header className="ext-inspector__head">
        <div className="ext-inspector__title">
          <strong>{title}</strong>
          <Badge tone={state.tone}>{state.label}</Badge>
          {!extension && !provider ? (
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
          ) : null}
        </div>
      </header>

      <p className="ext-inspector__origin">
        {kindLabel}
        {row.category && !extension && !provider ? ` · ${row.category}` : ''}
        {row.language && !extension && !provider ? ` · ${row.language}` : ''}
      </p>

      {resolution.missing ? (
        <div className="ext-inspector__body">
          <p className="ext-inspector__warn">
            {resolution.missing === 'extension'
              ? 'This extension is no longer in the installed list or the stored repository listing.'
              : 'This provider is no longer registered by this extension.'}
          </p>
          <div className="ext-inspector__actions">
            <Button
              size="compact"
              variant="ambient"
              onClick={() => onNavigate(repositoryTarget(row.key))}
            >
              Open repository
            </Button>
          </div>
        </div>
      ) : provider ? (
        renderProvider()
      ) : extension ? (
        renderExtension()
      ) : (
        renderRepository()
      )}

      {!resolution.missing ? (
        <section className="ext-inspector__about">
          <button
            type="button"
            className="ext-section-toggle"
            aria-expanded={aboutOpen}
            onClick={() => setAboutOpen((value) => !value)}
          >
            About this {kindLabel.toLowerCase()}
          </button>
          {aboutOpen ? renderFacts() : null}
        </section>
      ) : null}
    </aside>
  );
};
