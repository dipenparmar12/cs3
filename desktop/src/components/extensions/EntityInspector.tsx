import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  List,
  Plus,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { Badge, ExternalLink, Toggle } from './primitives';
import { Button, SearchInput } from '../ui';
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
import type { ProviderTreeExtension, SitePlugin } from '../../types/plugin';
import { languageLabel, tagLabel } from './extensionFacets';
import { categoryIcon, contentIcon, languageIcon } from './facetIcons';
import { SiteSection } from './SiteSection';
import { ViewerRatingBadge, ViewerRatingSection } from './viewerRating';
import { useViewerStandings } from '../feedback/viewerStandings';

const working = (job: ExtensionJob | null) =>
  job !== null && (job.state === 'queued' || job.state === 'running');

/** What to say in place of an extension's providers when it has none to list. */
const noProvidersText = (extension: ProviderTreeExtension) =>
  extension.notLoaded ? 'Not loaded yet' : (extension.unavailableReason ?? 'No providers registered');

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
  if (treeExtension.notLoaded) return { label: 'Getting ready', tone: 'neutral' };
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
  /**
   * Where it is drawn. `panel` (default): beside the table, closed by its own
   * button or Escape. `pane`: beside a table inside a dialog, whose Escape
   * closes it. `dialog`: the whole of a dialog, whose heading and close button
   * stand in for its own.
   */
  placement?: 'panel' | 'pane' | 'dialog';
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
  placement = 'panel',
}) => {
  const [aboutOpen, setAboutOpen] = useState(true);
  const [search, setSearch] = useState('');
  const [repoTab, setRepoTab] = useState<'all' | 'installed' | 'available'>('all');
  const standings = useViewerStandings();
  const { repository: row, extension, provider } = resolution;
  const target = resolution.target;

  useEffect(() => {
    setAboutOpen(true);
    setSearch('');
    setRepoTab('all');
  }, [targetKey(target)]);

  useEffect(() => {
    // Inside a dialog, the dialog owns Escape (it closes this pane first, then itself).
    if (placement !== 'panel') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, placement]);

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
      {/* What it is (description, languages, category), then where you stand
          with it: a count and bar, the one action that state calls for, and
          the switch. Remove is a quiet icon at the end; it is rarely wanted. */}
      {row.description ? <p className="ext-inspector__description">{row.description}</p> : null}
      {row.category || row.language ? (
        <div className="ext-inspector__chips">
          {row.language ? (
            <span className="ext-chip ext-chip--icon">{languageIcon(row.language, 14)}{row.language}</span>
          ) : null}
          {row.category ? <span className="ext-chip ext-chip--icon">{categoryIcon(row.category)}{row.category}</span> : null}
        </div>
      ) : null}
      <div className="ext-drawer__status ext-inspector__status">
        <span className={`ext-drawer__state${row.installed && missing === 0 && plugins.length > 0 ? ' ext-drawer__ok' : ''}`}>
          {row.installed && missing === 0 && plugins.length > 0 ? (
            <>
              <Check size={13} aria-hidden /> All {plugins.length} installed
            </>
          ) : (
            <>
              <span>
                {row.installed
                  ? row.listedCount === null
                    ? `${row.installedCount} installed`
                    : `${row.installedCount} of ${row.listedCount} installed`
                  : row.listedCount === null
                    ? 'Not in your list'
                    : `Not in your list · ${row.listedCount} extensions`}
              </span>
              {row.installed && row.listedCount ? (
                <span className="ext-drawer__meter" aria-hidden>
                  <span style={{ width: `${(row.installedCount / Math.max(1, row.listedCount)) * 100}%` }} />
                </span>
              ) : null}
            </>
          )}
        </span>
        {!row.installed ? (
          <Button size="compact" variant="prominent" icon={Plus} loading={working(addJob)} onClick={() => onAdd(row)}>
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
        ) : null}
        {row.installed ? (
          <>
            <Toggle
              on={row.installedRepository?.enabled !== false}
              label={`Ask ${row.name} providers when searching`}
              disabled={busy === `repo:${row.installedRepository?.id ?? row.installedRepository?.url}`}
              onChange={(next) => onToggleRepository(row, next)}
            />
            <Button
              size="compact"
              variant="ambient"
              iconOnly
              icon={Trash2}
              aria-label={`Remove ${row.name}`}
              disabled={busy === `remove:${row.installedRepository?.url ?? row.fetchUrl}`}
              title="Remove the repository and uninstall the extensions it installed"
              onClick={() => onRemoveRepository(row)}
            />
          </>
        ) : null}
      </div>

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
            // The design system's search field, scoped to this repository's list.
            <SearchInput
              className="ext-inspector__search"
              variant="compact"
              label="Search this repository"
              placeholder="Search this repository"
              value={search}
              onChange={setSearch}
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
                        ? noProvidersText(installedExtension)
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
        <div className="ext-inspector__chips">
          <button
            type="button"
            className="ext-chip ext-chip--link"
            title="Open the repository"
            onClick={() => onNavigate(repositoryTarget(row.key))}
          >
            {row.name}
          </button>
          {version ? <span className="ext-chip">v{version}</span> : null}
          {language ? <span className="ext-chip ext-chip--icon">{languageIcon(language, 14)}{languageLabel(language)}</span> : null}
          {tags.map((tag) => (
            <span key={String(tag)} className="ext-chip ext-chip--icon">
              {contentIcon(String(tag))}
              {tagLabel(String(tag))}
            </span>
          ))}
          <span className="ext-chip ext-chip--quiet">
            {treeExtension
              ? `${extension.providers.length} ${extension.providers.length === 1 ? 'provider' : 'providers'}`
              : 'Not installed'}
          </span>
        </div>

        <div className="ext-inspector__actions">
          {extension.plugin && (!treeExtension || treeExtension.unavailableReason) ? (
            <Button
              size="compact"
              variant="prominent"
              icon={Download}
              loading={working(extensionJob)}
              onClick={() => onInstall([extension.plugin!], row.fetchUrl)}
            >
              {treeExtension ? 'Reinstall' : 'Install'}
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

        {authors?.length ? (
          <p className="ext-inspector__meta">By {authors.join(', ')}</p>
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
                          <ViewerRatingBadge providers={[entry.name]} standings={standings} />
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
              <p className={treeExtension.notLoaded ? 'ext-inspector__meta' : 'ext-inspector__warn'}>
                {noProvidersText(treeExtension)}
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
        <div className="ext-inspector__chips">
          <button
            type="button"
            className="ext-chip ext-chip--link"
            title="Open the extension"
            onClick={() => onNavigate(extensionTarget(row.key, extension.internalName))}
          >
            {extension.name}
          </button>
          <button
            type="button"
            className="ext-chip ext-chip--link"
            title="Open the repository"
            onClick={() => onNavigate(repositoryTarget(row.key))}
          >
            {row.name}
          </button>
          {provider.lang ? <span className="ext-chip ext-chip--icon">{languageIcon(provider.lang, 14)}{languageLabel(provider.lang)}</span> : null}
          {(provider.supportedTypes ?? []).map((tag) => (
            <span key={String(tag)} className="ext-chip ext-chip--icon">
              {contentIcon(String(tag))}
              {tagLabel(String(tag))}
            </span>
          ))}
          {provider.adult ? <span className="ext-chip ext-chip--warn">18+</span> : null}
          <span className="ext-chip ext-chip--quiet">
            {!own ? 'Its own switch is off' : blocked ? 'Off via a parent' : 'Eligible for searches'}
          </span>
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

        <SiteSection provider={provider.name} />
        <ViewerRatingSection provider={provider.name} />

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
        {row.official?.communityUrl ? (
          <>
            <dt>Community</dt>
            <dd>
              <ExternalLink url={row.official.communityUrl} />
            </dd>
          </>
        ) : null}
        {row.official?.shortcode ? (
          <>
            <dt>Shortcode</dt>
            <dd>
              <code>{row.official.shortcode}</code>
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
      className={`ext-inspector${placement === 'panel' ? '' : ` ext-inspector--${placement}`}`}
      aria-label={`${title} details`}
      tabIndex={-1}
    >
      <div className="ext-inspector__nav">
        {canBack || canForward ? (
        <>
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
        </>
        ) : null}
        <span className="ext-inspector__eyebrow">{kindLabel}</span>
        <span className="ext-inspector__spacer" />
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={List}
          aria-label="Show in the list"
          title="Show this in the list"
          onClick={() => onShowInInventory(showTarget)}
        />
        {placement === 'dialog' ? null : (
          <Button
            size="compact"
            variant="ambient"
            iconOnly
            icon={X}
            aria-label="Close details"
            title="Close details (Esc)"
            onClick={onClose}
          />
        )}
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
          {!extension && !provider && row.official ? (
            row.verified ? (
              <ShieldCheck size={15} className="facet-glyph facet-glyph--ok" aria-label="Verified" />
            ) : (
              <ShieldAlert size={15} className="facet-glyph facet-glyph--warn" aria-label="Unverified" />
            )
          ) : null}
          <strong>{title}</strong>
          {/* The switch already says on or off; a word appears only when something needs a look. */}
          {state.tone === 'warning' ? <Badge tone={state.tone}>{state.label}</Badge> : null}
          {!extension && !provider ? (
            <span className="ext-drawer__badges">
              {!row.official ? <Badge>added by you</Badge> : null}
              {row.adult ? <Badge tone="warning">18+</Badge> : null}
            </span>
          ) : null}
        </div>
      </header>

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
            {aboutOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
            About this {kindLabel.toLowerCase()}
          </button>
          {aboutOpen ? renderFacts() : null}
        </section>
      ) : null}
    </aside>
  );
};
