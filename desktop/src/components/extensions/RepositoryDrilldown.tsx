/**
 * What a repository row's counts open: its extensions or its sources, in the
 * same tables as the Installed tab, narrowed to that one repository.
 *
 * A dialog rather than a page, so the list it was opened from keeps its
 * scroll, search and filters underneath. The two counts become the two sides
 * of one switch, each repeating the number that was clicked, so moving from
 * "3 of 12 installed" to "8 of 10 sources on" is one press, not a close and a
 * second click. A row's ⓘ opens its details beside the table, inside the
 * dialog; Escape closes those first, then the dialog.
 */
import React, { useEffect, useState } from 'react';
import { isMarkedDown } from '../../../electron/cs3/extensionCopies';
import { Boxes, Download, Plus } from 'lucide-react';
import { Button, Dialog } from '../ui';
import { Badge, Toggle } from './primitives';
import { ExtensionsTable, ProvidersTable, useTableActions } from './InstalledTables';
import { drilldownCounts, type DrilldownView } from './drilldownModel';
import type { InventoryRepositoryRow } from './inventoryView';
import type { SitePlugin } from '../../types/plugin';
import { isAdultOnlyPlugin } from './catalogInstall';
import { extensionHeldOff } from '../../utils/defaultOff';

/**
 * The repository's stored list, read without fetching (`peekRepository`) when
 * the catalogue's listings do not hold it: a repository added by its address
 * is not in the catalogue, and its list is still on disk from when it was added.
 */
function usePeekedListing(row: InventoryRepositoryRow, known: SitePlugin[] | null | undefined): SitePlugin[] | null | undefined {
  const address = row.fetchUrl || row.url;
  const [peeked, setPeeked] = useState<{ address: string; plugins: SitePlugin[] | null } | null>(null);
  const needed = known === undefined;
  useEffect(() => {
    if (!needed || !address) return;
    let live = true;
    void (async () => {
      try {
        const response = await window.cloudstream?.peekRepository?.(address);
        const plugins = response?.ok ? response.repository?.plugins : undefined;
        if (live) setPeeked({ address, plugins: Array.isArray(plugins) ? plugins : null });
      } catch {
        if (live) setPeeked({ address, plugins: null });
      }
    })();
    return () => {
      live = false;
    };
  }, [address, needed]);
  if (!needed) return known;
  return peeked?.address === address ? peeked.plugins : undefined;
}

export const RepositoryDrilldown: React.FC<{
  row: InventoryRepositoryRow;
  view: DrilldownView;
  onViewChange(view: DrilldownView): void;
  onClose(): void;
  /** The details pane, drawn beside the table while a row is inspected. */
  details?: React.ReactNode;
  onCloseDetails?(): void;
}> = ({ row, view, onViewChange, onClose, details, onCloseDetails }) => {
  const actions = useTableActions();
  const listing = usePeekedListing(row, actions.listingFor(row));
  const counts = drilldownCounts(row, listing);
  // What "Install the rest" would fetch: listed, not installed, not left out, not a video platform
  // off by default (the main process skips all of those too).
  const missing = !row.installed
    ? 0
    : listing
      ? listing.filter(
          (plugin) =>
            !actions.installedNames.has(plugin.internalName) &&
            !actions.leftOut.has(plugin.internalName) &&
            !actions.uninstalled.has(plugin.internalName) &&
            !actions.failures.has(plugin.internalName) &&
            !isMarkedDown(plugin) &&
            !extensionHeldOff(plugin, actions.defaultOffAllowed) &&
            (actions.adultAllowed || !isAdultOnlyPlugin(plugin))
        ).length
      : counts.listed !== null
        ? Math.max(0, counts.listed - counts.installed)
        : 0;
  const installJob = actions.jobFor(`repo:${row.fetchUrl}`);
  const addJob = actions.jobFor(`repo-add:${row.fetchUrl}`);
  const working = (job: typeof installJob) => job !== null && (job.state === 'queued' || job.state === 'running');

  const extensionsCount =
    counts.listed === null ? `${counts.installed}` : `${counts.installed} of ${counts.listed}`;
  const sourcesCount = `${counts.sourcesOn} of ${counts.sources}`;

  return (
    <Dialog
      size="xl"
      className="ext-drill"
      icon={<Boxes size={18} />}
      title={
        <span className="ext-drill__title">
          {row.name}
          {row.adult ? <Badge tone="warning">18+</Badge> : null}
          {!row.installed ? <Badge>Not in your list</Badge> : null}
        </span>
      }
      onClose={onClose}
      onEscape={details && onCloseDetails ? onCloseDetails : undefined}
    >
      <div className="ext-drill__bar">
        <span className="ext-view-switch" role="group" aria-label="Show">
          <button
            type="button"
            aria-pressed={view === 'extensions'}
            onClick={() => onViewChange('extensions')}
            title={`${row.name}'s extensions: installed${counts.listed === null ? '' : ', and the rest it offers'}`}
          >
            Extensions <span className="ext-drill__count">{extensionsCount}</span>
          </button>
          <button
            type="button"
            aria-pressed={view === 'sources'}
            onClick={() => onViewChange('sources')}
            disabled={counts.sources === 0}
            title={counts.sources === 0 ? 'Nothing installed from here registers a source yet' : 'The sources a search asks, and which are on'}
          >
            Sources <span className="ext-drill__count">{sourcesCount}</span>
          </button>
        </span>
        <span className="ext-installed-bar__spacer" />
        {!row.installed ? (
          <Button size="compact" variant="prominent" icon={Plus} loading={working(addJob)} onClick={() => actions.addRepository(row)}>
            Add to your list
          </Button>
        ) : (
          <>
            {missing > 0 ? (
              <Button
                size="compact"
                variant="ambient"
                icon={Download}
                loading={working(installJob)}
                title="Installs what this repository lists and you do not have. What you left out or uninstalled, and video platforms off by default, stay out."
                onClick={() => actions.installRepository(row)}
              >
                Install {missing} more
              </Button>
            ) : null}
            <span className="ext-drill__switch">
              <Toggle
                on={row.installedRepository?.enabled !== false}
                label={`Ask ${row.name} providers when searching`}
                disabled={actions.busy === `repo:${row.installedRepository?.id ?? row.installedRepository?.url}`}
                onChange={(next) => actions.toggleRepository(row, next)}
              />
            </span>
          </>
        )}
      </div>

      <div className={`ext-drill__main${details ? ' ext-drill__main--details' : ''}`}>
        <div className="ext-drill__table">
          {view === 'extensions' ? (
            <ExtensionsTable
              key={`ext:${row.key}`}
              rows={[row]}
              listing={listing}
              name="repository-extensions"
              scoped
              emptyMessage={
                listing === undefined
                  ? 'Reading what this repository offers…'
                  : `Nothing from ${row.name} is installed, and it lists nothing to install.`
              }
            />
          ) : (
            <ProvidersTable
              key={`src:${row.key}`}
              rows={[row]}
              name="repository-sources"
              scoped
              emptyMessage={`Nothing installed from ${row.name} registers a source.`}
            />
          )}
        </div>
        {details ? <div className="ext-drill__details">{details}</div> : null}
      </div>
    </Dialog>
  );
};
