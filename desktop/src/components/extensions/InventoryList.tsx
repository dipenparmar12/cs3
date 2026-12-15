import React, { useState } from 'react';
import { ChevronRight, Info, Layers, Package, Radio, Server } from 'lucide-react';
import { Badge, Disclosure, Toggle } from './primitives';
import type { InventoryRepositoryRow } from './inventoryView';

/**
 * The All view: repositories first, installed children on request.
 *
 * Search opens only the paths a query names (`autoExpand`); a repository-name
 * hit stays collapsed so its whole catalogue is never expanded by accident.
 * The repository row opens the docked inspector instead of a modal.
 */
export const InventoryList: React.FC<{
  rows: InventoryRepositoryRow[];
  emptyMessage?: string;
  selectedKey: string | null;
  onOpen(row: InventoryRepositoryRow): void;
  onToggleRepository(row: InventoryRepositoryRow, enabled: boolean): void;
  busy: string | null;
}> = ({ rows, emptyMessage, selectedKey, onOpen, onToggleRepository, busy }) => {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (rows.length === 0) {
    return <p className="ext-empty">{emptyMessage ?? 'Nothing matches those filters.'}</p>;
  }

  return (
    <ul className="ext-inventory-list">
      {rows.map((row) => {
        const expanded = open[row.key] ?? row.autoExpand;
        const hasChildren = row.extensions.length > 0;
        const stateLabel = !row.installed
          ? 'Not installed'
          : row.installedRepository?.enabled === false
            ? 'Off'
            : row.providerCount === 0
              ? 'No providers'
              : row.enabledProviderCount < row.providerCount
                ? 'Mixed'
                : 'On';
        const stateTone =
          stateLabel === 'On'
            ? 'success'
            : stateLabel === 'Mixed' || stateLabel === 'No providers'
              ? 'warning'
              : 'neutral';

        return (
          <li
            key={row.key}
            className={`ext-inventory-repo${selectedKey === row.key ? ' ext-inventory-repo--open' : ''}`}
          >
            <div className="ext-row__head ext-inventory-repo__head">
              <Disclosure
                open={expanded}
                hidden={!hasChildren}
                label={expanded ? 'Collapse installed extensions' : 'Expand installed extensions'}
                onToggle={() => setOpen((current) => ({ ...current, [row.key]: !expanded }))}
              />
              {row.installed ? (
                <Package size={15} className="ext-node__icon" />
              ) : (
                <Server size={15} className="ext-node__icon" />
              )}
              <button
                type="button"
                className="ext-inventory-repo__name"
                onClick={() => onOpen(row)}
                aria-expanded={selectedKey === row.key}
              >
                <span className="ext-row__title">
                  {row.name}
                  {row.bundled ? <Badge>bundled</Badge> : null}
                  {row.userAdded ? <Badge>added by you</Badge> : null}
                  {row.verified ? <Badge tone="success">verified</Badge> : null}
                  {row.adult ? <Badge tone="warning">18+</Badge> : null}
                </span>
                <span className="ext-row__subtitle">
                  {row.language ? <span>{row.language}</span> : null}
                  {row.category ? <span>{row.category}</span> : null}
                  {row.installed ? (
                    <span>
                      {row.installedCount} installed
                      {row.listedCount === null ? ' · Not checked' : ` / ${row.listedCount} listed`}
                    </span>
                  ) : (
                    <span>
                      {row.listedCount === null ? 'Not checked' : `${row.listedCount} extensions`}
                    </span>
                  )}
                  {row.installed ? (
                    <span>
                      {row.enabledProviderCount} of {row.providerCount} providers on
                    </span>
                  ) : null}
                </span>
              </button>
              <Badge tone={stateTone}>{stateLabel}</Badge>
              <button
                type="button"
                className="icon-button"
                title={`Open ${row.name} details`}
                aria-label={`Open ${row.name} details`}
                onClick={() => onOpen(row)}
              >
                <Info size={14} />
              </button>
              {row.installed ? (
                <Toggle
                  on={row.installedRepository?.enabled !== false}
                  label={`Ask ${row.name} providers when searching`}
                  disabled={busy === `repo:${row.installedRepository?.id ?? row.installedRepository?.url}`}
                  onChange={(next) => onToggleRepository(row, next)}
                />
              ) : null}
            </div>

            {expanded && hasChildren ? (
              <ul className="ext-children ext-inventory-children">
                {row.extensions.map(({ extension, providers }) => (
                  <li key={extension.internalName} className="ext-node ext-node--extension">
                    <div className="ext-row__head">
                      <Layers size={14} className="ext-node__icon" />
                      <button
                        type="button"
                        className="ext-inventory-ext__name"
                        onClick={() => onOpen(row)}
                      >
                        <span className="ext-row__title">
                          {extension.name}
                          {extension.version ? <Badge>v{extension.version}</Badge> : null}
                          {extension.enabled === false ? <Badge>Off</Badge> : null}
                        </span>
                        <span className="ext-row__subtitle">
                          {providers.length > 0 ? (
                            providers.map((provider) => (
                              <span key={provider.name} className="ext-inventory-provider">
                                <Radio size={10} /> {provider.name}
                                {provider.enabled === false ? ' (off)' : ''}
                                {provider.enabled !== false && provider.effectivelyEnabled === false
                                  ? ' (blocked)'
                                  : ''}
                              </span>
                            ))
                          ) : (
                            <span className="ext-warn">
                              {extension.unavailableReason ?? 'No providers registered'}
                            </span>
                          )}
                        </span>
                      </button>
                    </div>
                  </li>
                ))}
                {row.listedCount !== null &&
                row.extensions.length < row.installedCount + row.listedCount ? (
                  <li className="ext-inventory-more">
                    <button type="button" className="ext-link" onClick={() => onOpen(row)}>
                      {row.listedCount === null
                        ? 'Open details'
                        : `${Math.max(0, row.listedCount - row.installedCount)} available in this repository`}
                      <ChevronRight size={11} />
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};
