/**
 * The Installed tab's default view: every extension in one flat, searchable
 * list, the repository shown as a small label instead of a level to open.
 *
 * With hundreds of providers, "open repository, open extension, read providers"
 * is the slow way to answer "is this one on?". Here a row is one extension, its
 * switch is on the row, and a tick selects it for a bulk action. The repository
 * tree is still one click away (the view switch) for the people who think in it.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Power, PowerOff, Trash2, X } from 'lucide-react';
import { Button, Checkbox } from '../ui';
import { Badge, Toggle } from './primitives';
import type { InventoryExtensionRow, InventoryRepositoryRow } from './inventoryView';
import { extensionTarget, sameTarget, type InspectorTarget } from './inspectorModel';

const PAGE = 150;

interface FlatEntry {
  key: string;
  row: InventoryRepositoryRow;
  entry: InventoryExtensionRow;
}

export const ExtensionList: React.FC<{
  rows: InventoryRepositoryRow[];
  emptyMessage?: string;
  selectedTarget: InspectorTarget | null;
  busy: string | null;
  onInspect(target: InspectorTarget): void;
  onToggleExtension(internalName: string, enabled: boolean): void;
  onSetEnabled(internalNames: string[], enabled: boolean): void;
  onUninstall(internalNames: string[]): void;
}> = ({
  rows,
  emptyMessage,
  selectedTarget,
  busy,
  onInspect,
  onToggleExtension,
  onSetEnabled,
  onUninstall,
}) => {
  const entries = useMemo<FlatEntry[]>(() => {
    const out: FlatEntry[] = [];
    for (const row of rows) {
      for (const entry of row.extensions) {
        out.push({ key: `${row.key}::${entry.extension.internalName}`, row, entry });
      }
    }
    return out.sort((a, b) =>
      a.entry.extension.name.localeCompare(b.entry.extension.name, undefined, { sensitivity: 'base' })
    );
  }, [rows]);

  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  // The selection only ever holds what is on screen: a filter that hides a row
  // must not leave it quietly selected for the next bulk action.
  useEffect(() => {
    setLimit(PAGE);
    setPicked((current) => {
      const present = new Set(entries.map((e) => e.entry.extension.internalName));
      const next = new Set([...current].filter((name) => present.has(name)));
      return next.size === current.size ? current : next;
    });
  }, [entries]);

  const shown = entries.slice(0, limit);
  const allNames = entries.map((e) => e.entry.extension.internalName);
  const allPicked = allNames.length > 0 && allNames.every((n) => picked.has(n));
  const pickedNames = allNames.filter((n) => picked.has(n));

  const toggle = (name: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(name);
      else next.delete(name);
      return next;
    });

  if (entries.length === 0) {
    return <p className="ext-empty">{emptyMessage ?? 'No installed extensions match.'}</p>;
  }

  return (
    <div className="ext-flat">
      <div className="ext-flat__bar" role="toolbar" aria-label="Select extensions">
        <Checkbox
          checked={allPicked}
          indeterminate={pickedNames.length > 0 && !allPicked}
          onChange={(on) => setPicked(on ? new Set(allNames) : new Set())}
          label={
            pickedNames.length > 0
              ? `${pickedNames.length} selected`
              : `Select all ${entries.length}`
          }
        />
        {pickedNames.length > 0 ? (
          <div className="ext-flat__actions">
            <Button size="compact" icon={Power} onClick={() => onSetEnabled(pickedNames, true)}>
              Turn on
            </Button>
            <Button size="compact" icon={PowerOff} onClick={() => onSetEnabled(pickedNames, false)}>
              Turn off
            </Button>
            <Button
              size="compact"
              variant="destructive"
              icon={Trash2}
              onClick={() => onUninstall(pickedNames)}
            >
              Uninstall
            </Button>
            <Button
              size="compact"
              variant="ambient"
              icon={X}
              iconOnly
              aria-label="Clear selection"
              onClick={() => setPicked(new Set())}
            />
          </div>
        ) : null}
      </div>

      <ul className="ext-flat__list">
        {shown.map(({ key, row, entry }) => {
          const { extension, providers } = entry;
          const name = extension.internalName;
          const target = extensionTarget(row.key, name);
          const repoEnabled = row.installedRepository?.enabled !== false;
          const on = extension.enabled !== false;
          const sourcesOn = providers.filter(
            (p) => p.enabled !== false && p.effectivelyEnabled !== false
          ).length;
          const blocked = on && repoEnabled && providers.length > 0 && sourcesOn === 0;
          return (
            <li
              key={key}
              className={`ext-flat__row${sameTarget(selectedTarget, target) ? ' ext-flat__row--open' : ''}${
                picked.has(name) ? ' ext-flat__row--picked' : ''
              }`}
            >
              <Checkbox
                checked={picked.has(name)}
                onChange={(next) => toggle(name, next)}
                label={<span className="ext-flat__sr">Select {extension.name}</span>}
              />
              <button type="button" className="ext-flat__main" onClick={() => onInspect(target)}>
                <span className="ext-flat__name">
                  {extension.name}
                  {extension.version ? <span className="ext-flat__version">v{extension.version}</span> : null}
                </span>
                <span className="ext-flat__meta">
                  <span>{row.name}</span>
                  {providers.length > 0 ? (
                    <span>
                      {sourcesOn} of {providers.length} source{providers.length === 1 ? '' : 's'} on
                    </span>
                  ) : (
                    <span className="ext-warn">{extension.unavailableReason ?? 'No providers registered'}</span>
                  )}
                </span>
              </button>
              {!repoEnabled ? <Badge tone="warning">Repository off</Badge> : null}
              {blocked ? <Badge tone="warning">Nothing on</Badge> : null}
              <Toggle
                on={on}
                suppressedReason={!repoEnabled ? `${row.name} is off` : undefined}
                label={`Turn ${extension.name} ${on ? 'off' : 'on'}`}
                disabled={busy === `ext:${name}`}
                onChange={(next) => onToggleExtension(name, next)}
              />
            </li>
          );
        })}
      </ul>

      {entries.length > limit ? (
        <div className="ext-flat__more">
          <Button size="compact" variant="ambient" onClick={() => setLimit((n) => n + PAGE)}>
            Show {Math.min(PAGE, entries.length - limit)} more
          </Button>
          <span>
            {limit} of {entries.length}. Search to narrow.
          </span>
        </div>
      ) : null}
    </div>
  );
};
