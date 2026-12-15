import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Download,
  Info,
  Layers,
  MoreHorizontal,
  Package,
  Plus,
  Power,
  Radio,
  Server,
  Trash2,
} from 'lucide-react';
import { Button, Menu, type MenuItem } from '../ui';
import { Badge, Disclosure, Toggle } from './primitives';
import type { InventoryExtensionRow, InventoryRepositoryRow } from './inventoryView';
import {
  extensionTarget,
  providerTarget,
  repositoryState,
  repositoryTarget,
  sameTarget,
  targetKey,
  type InspectorTarget,
} from './inspectorModel';

const REPO_ROW_HEIGHT = 64;
const EXT_ROW_HEIGHT = 56;
const MORE_ROW_HEIGHT = 34;
const ROW_GAP = 6;
const OVERSCAN = 10;

type FlatItem =
  | {
      kind: 'repo';
      key: string;
      row: InventoryRepositoryRow;
      expanded: boolean;
      hasChildren: boolean;
      missingCount: number;
      height: number;
    }
  | {
      kind: 'ext';
      key: string;
      row: InventoryRepositoryRow;
      entry: InventoryExtensionRow;
      repoEnabled: boolean;
      height: number;
    }
  | {
      kind: 'more';
      key: string;
      row: InventoryRepositoryRow;
      missingCount: number;
      height: number;
    };

function findStartIndex(offsets: number[], scrollTop: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= scrollTop) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const RepoRow = memo<{
  row: InventoryRepositoryRow;
  expanded: boolean;
  hasChildren: boolean;
  missingCount: number;
  selectedTarget: InspectorTarget | null;
  busy: string | null;
  top: number;
  height: number;
  onToggleExpand(key: string, next: boolean): void;
  onInspect(target: InspectorTarget): void;
  onToggleRepository(row: InventoryRepositoryRow, enabled: boolean): void;
  onAddRepository(row: InventoryRepositoryRow): void;
  onInstallMissing(row: InventoryRepositoryRow): void;
  onRemoveRepository(row: InventoryRepositoryRow): void;
}>(
  ({
    row,
    expanded,
    hasChildren,
    missingCount,
    selectedTarget,
    busy,
    top,
    height,
    onToggleExpand,
    onInspect,
    onToggleRepository,
    onAddRepository,
    onInstallMissing,
    onRemoveRepository,
  }) => {
    const stateInfo = repositoryState(row);
    const rowTarget = repositoryTarget(row.key);
    const rowSelected = selectedTarget?.repoKey === row.key;
    const repoEnabled = row.installedRepository?.enabled !== false;

    const menuItems: MenuItem[] = useMemo(() => {
      const items: MenuItem[] = [
        {
          label: 'Details',
          icon: Info,
          onSelect: () => onInspect(rowTarget),
        },
      ];
      if (!row.installed) {
        items.push({
          label: 'Add repository',
          icon: Plus,
          trailing: 'I',
          onSelect: () => onAddRepository(row),
        });
      } else {
        if (missingCount > 0) {
          items.push({
            label: `Install missing (${missingCount})`,
            icon: Download,
            trailing: 'I',
            onSelect: () => onInstallMissing(row),
          });
        }
        items.push({
          label: repoEnabled ? 'Turn off repository' : 'Turn on repository',
          icon: Power,
          trailing: 'Space',
          onSelect: () => onToggleRepository(row, !repoEnabled),
        });
        items.push({
          label: 'Remove repository',
          icon: Trash2,
          tone: 'danger',
          trailing: 'Del',
          separatorBefore: true,
          onSelect: () => onRemoveRepository(row),
        });
      }
      return items;
    }, [
      row,
      rowTarget,
      missingCount,
      repoEnabled,
      onInspect,
      onAddRepository,
      onInstallMissing,
      onToggleRepository,
      onRemoveRepository,
    ]);

    return (
      <div
        role="listitem"
        data-inv-key={targetKey(rowTarget)}
        data-inv-nav="true"
        data-inv-kind="repo"
        data-inv-repo={row.key}
        tabIndex={0}
        style={{
          position: 'absolute',
          top,
          left: 0,
          right: 0,
          height: height - ROW_GAP,
        }}
        className={`ext-inventory-repo ext-inventory-vrow${
          rowSelected ? ' ext-inventory-repo--open' : ''
        }`}
      >
        <div className="ext-row__head ext-inventory-repo__head">
          <Disclosure
            open={expanded}
            hidden={!hasChildren}
            label={expanded ? 'Collapse installed extensions' : 'Expand installed extensions'}
            onToggle={() => onToggleExpand(row.key, !expanded)}
          />
          {row.installed ? (
            <Package size={15} className="ext-node__icon" />
          ) : (
            <Server size={15} className="ext-node__icon" />
          )}
          <button
            type="button"
            className="ext-inventory-repo__name"
            onClick={() => {
              if (hasChildren) onToggleExpand(row.key, !expanded);
              onInspect(rowTarget);
            }}
            aria-expanded={hasChildren ? expanded : undefined}
            aria-current={sameTarget(selectedTarget, rowTarget) ? 'true' : undefined}
          >
            <span className="ext-row__title">
              <span className="ext-truncate">{row.name}</span>
              {row.adult ? <Badge tone="warning">18+</Badge> : null}
            </span>
            <span className="ext-row__subtitle ext-truncate">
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
                  {row.enabledProviderCount} / {row.providerCount} sources on
                </span>
              ) : null}
            </span>
          </button>
          <div className="ext-inventory-repo__actions">
            <Badge tone={stateInfo.tone}>{stateInfo.label}</Badge>
            {row.installed && missingCount > 0 ? (
              <Button
                size="compact"
                variant="ambient"
                onClick={() => onInstallMissing(row)}
                title={`Install ${missingCount} available extension${missingCount === 1 ? '' : 's'} from ${row.name} (I)`}
              >
                Install {missingCount}
              </Button>
            ) : null}
            {row.installed ? (
              <Toggle
                on={repoEnabled}
                label={`Ask ${row.name} providers when searching`}
                disabled={busy === `repo:${row.installedRepository?.id ?? row.installedRepository?.url}`}
                onChange={(next) => onToggleRepository(row, next)}
              />
            ) : (
              <Button
                size="compact"
                variant="ambient"
                icon={Plus}
                onClick={() => onAddRepository(row)}
                title={`Add ${row.name} (Enter / I)`}
              >
                Add
              </Button>
            )}
            <Menu
              label={`Actions for ${row.name}`}
              items={menuItems}
              trigger={(triggerProps) => (
                <Button
                  {...triggerProps}
                  size="compact"
                  variant="ambient"
                  icon={MoreHorizontal}
                  iconOnly
                  aria-label={`More actions for ${row.name}`}
                />
              )}
            />
          </div>
        </div>
      </div>
    );
  }
);

const ExtRow = memo<{
  row: InventoryRepositoryRow;
  entry: InventoryExtensionRow;
  repoEnabled: boolean;
  selectedTarget: InspectorTarget | null;
  busy: string | null;
  top: number;
  height: number;
  onInspect(target: InspectorTarget): void;
  onToggleExtension(internalName: string, enabled: boolean): void;
}>(({ row, entry, repoEnabled, selectedTarget, busy, top, height, onInspect, onToggleExtension }) => {
  const { extension, providers } = entry;
  const extTarget = extensionTarget(row.key, extension.internalName);
  const active = sameTarget(selectedTarget, extTarget);
  const visibleProviders = providers.slice(0, 4);
  const extraProviders = providers.length - visibleProviders.length;

  return (
    <div
      role="listitem"
      data-inv-key={targetKey(extTarget)}
      data-inv-nav="true"
      data-inv-kind="ext"
      data-inv-repo={row.key}
      data-inv-ext={extension.internalName}
      tabIndex={0}
      style={{
        position: 'absolute',
        top,
        left: 0,
        right: 0,
        height: height - ROW_GAP,
      }}
      className={`ext-node ext-node--extension ext-inventory-vrow ext-inventory-vrow--child${
        active ? ' ext-inventory-ext--active' : ''
      }`}
    >
      <div className="ext-row__head">
        <Layers size={14} className="ext-node__icon" />
        <div className="ext-inventory-ext__body">
          <button
            type="button"
            className="ext-inventory-ext__name"
            onClick={() => onInspect(extTarget)}
            aria-current={active ? 'true' : undefined}
          >
            <span className="ext-row__title">
              <span className="ext-truncate">{extension.name}</span>
              {extension.version ? <Badge>v{extension.version}</Badge> : null}
            </span>
          </button>
          <span className="ext-row__subtitle ext-truncate">
            {visibleProviders.length > 0 ? (
              <>
                {visibleProviders.map((provider) => {
                  const provTarget = providerTarget(row.key, extension.internalName, provider.name);
                  return (
                    <button
                      key={provider.name}
                      type="button"
                      data-inv-key={targetKey(provTarget)}
                      className={`ext-inventory-provider${
                        sameTarget(selectedTarget, provTarget)
                          ? ' ext-inventory-provider--active'
                          : ''
                      }`}
                      title={`Inspect ${provider.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onInspect(provTarget);
                      }}
                    >
                      <Radio size={10} /> {provider.name}
                      {provider.enabled === false ? ' (off)' : ''}
                      {provider.enabled !== false && provider.effectivelyEnabled === false
                        ? ' (blocked)'
                        : ''}
                    </button>
                  );
                })}
                {extraProviders > 0 ? <span>+{extraProviders} more</span> : null}
              </>
            ) : (
              <span className="ext-warn">
                {extension.unavailableReason ?? 'No providers registered'}
              </span>
            )}
          </span>
        </div>
        <Toggle
          on={extension.enabled !== false}
          suppressedReason={!repoEnabled ? `${row.name} is off` : undefined}
          label={`Turn ${extension.name} ${extension.enabled !== false ? 'off' : 'on'}`}
          disabled={busy === `ext:${extension.internalName}`}
          onChange={(next) => onToggleExtension(extension.internalName, next)}
        />
      </div>
    </div>
  );
});

/**
 * Virtualized All view: repositories first, installed children on request.
 *
 * Only mounts rows inside the visible viewport (+ overscan), keeping scroll,
 * search, expand-all and keyboard navigation smooth even with 1,500+ items.
 */
export const InventoryList: React.FC<{
  rows: InventoryRepositoryRow[];
  expandCommand?: { open: boolean; token: number } | null;
  emptyMessage?: string;
  selectedTarget: InspectorTarget | null;
  reveal: { target: InspectorTarget; token: number } | null;
  onInspect(target: InspectorTarget): void;
  onToggleRepository(row: InventoryRepositoryRow, enabled: boolean): void;
  onToggleExtension(internalName: string, enabled: boolean): void;
  onAddRepository(row: InventoryRepositoryRow): void;
  onInstallMissing(row: InventoryRepositoryRow): void;
  onRemoveRepository(row: InventoryRepositoryRow): void;
  onUninstallExtension(internalName: string): void;
  busy: string | null;
}> = ({
  rows,
  expandCommand,
  emptyMessage,
  selectedTarget,
  reveal,
  onInspect,
  onToggleRepository,
  onToggleExtension,
  onAddRepository,
  onInstallMissing,
  onRemoveRepository,
  onUninstallExtension,
  busy,
}) => {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const scrollRaf = useRef(0);

  const onToggleExpand = useCallback((key: string, next: boolean) => {
    setOpen((current) => (current[key] === next ? current : { ...current, [key]: next }));
  }, []);

  useEffect(() => {
    if (!expandCommand) return;
    const next: Record<string, boolean> = {};
    for (const row of rows) {
      if (row.extensions.length > 0) next[row.key] = expandCommand.open;
    }
    setOpen(next);
  }, [expandCommand?.token]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 600);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 0) setViewportHeight(h);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [rows.length > 0]);

  const handleScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const top = event.currentTarget.scrollTop;
    if (scrollRaf.current) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = 0;
      setScrollTop(top);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRaf.current) cancelAnimationFrame(scrollRaf.current);
    };
  }, []);

  const { flatItems, offsets, totalHeight, indexByKey } = useMemo(() => {
    const items: FlatItem[] = [];
    const offs: number[] = [];
    const keyMap = new Map<string, number>();
    let y = 0;

    for (const row of rows) {
      const expanded = open[row.key] ?? row.autoExpand;
      const hasChildren = row.extensions.length > 0;
      const missingCount =
        row.installed && row.listedCount !== null
          ? Math.max(0, row.listedCount - row.installedCount)
          : 0;
      const repoKeyStr = targetKey(repositoryTarget(row.key));
      keyMap.set(repoKeyStr, items.length);
      offs.push(y);
      items.push({
        kind: 'repo',
        key: repoKeyStr,
        row,
        expanded,
        hasChildren,
        missingCount,
        height: REPO_ROW_HEIGHT,
      });
      y += REPO_ROW_HEIGHT;

      if (expanded && hasChildren) {
        const repoEnabled = row.installedRepository?.enabled !== false;
        for (const entry of row.extensions) {
          const extKeyStr = targetKey(extensionTarget(row.key, entry.extension.internalName));
          keyMap.set(extKeyStr, items.length);
          offs.push(y);
          items.push({
            kind: 'ext',
            key: extKeyStr,
            row,
            entry,
            repoEnabled,
            height: EXT_ROW_HEIGHT,
          });
          y += EXT_ROW_HEIGHT;
        }
        if (missingCount > 0) {
          offs.push(y);
          items.push({
            kind: 'more',
            key: `more:${row.key}`,
            row,
            missingCount,
            height: MORE_ROW_HEIGHT,
          });
          y += MORE_ROW_HEIGHT;
        }
      }
    }

    return { flatItems: items, offsets: offs, totalHeight: y, indexByKey: keyMap };
  }, [rows, open]);

  const scrollToAndFocus = useCallback(
    (index: number, itemKey?: string) => {
      const el = viewportRef.current;
      if (!el || index < 0 || index >= flatItems.length) return;
      const itemTop = offsets[index];
      const itemBottom = itemTop + flatItems[index].height;
      if (itemTop < el.scrollTop) {
        el.scrollTop = itemTop;
        setScrollTop(itemTop);
      } else if (itemBottom > el.scrollTop + el.clientHeight) {
        const nextTop = Math.max(0, itemBottom - el.clientHeight);
        el.scrollTop = nextTop;
        setScrollTop(nextTop);
      }
      const key = itemKey ?? flatItems[index].key;
      requestAnimationFrame(() => {
        const node = Array.from(el.querySelectorAll<HTMLElement>('[data-inv-key]')).find(
          (candidate) => candidate.dataset.invKey === key
        );
        node?.focus({ preventScroll: true });
      });
    },
    [flatItems, offsets]
  );

  useEffect(() => {
    if (!reveal) return;
    setOpen((current) => ({ ...current, [reveal.target.repoKey]: true }));
    const desiredKey =
      reveal.target.kind === 'provider'
        ? targetKey(extensionTarget(reveal.target.repoKey, reveal.target.extensionInternalName))
        : targetKey(reveal.target);
    const frame = requestAnimationFrame(() => {
      const idx = indexByKey.get(desiredKey);
      if (idx !== undefined) {
        scrollToAndFocus(idx, targetKey(reveal.target));
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal, indexByKey, scrollToAndFocus]);

  const handleListKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest('[role="menu"]') ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      ) {
        return;
      }

      const currentRow = target.closest<HTMLElement>('[data-inv-nav="true"]');
      if (!currentRow) return;

      const currentKey = currentRow.dataset.invKey ?? '';
      const index = indexByKey.get(currentKey);
      if (index === undefined) return;
      const item = flatItems[index];

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        for (let i = index + 1; i < flatItems.length; i++) {
          if (flatItems[i].kind !== 'more') {
            scrollToAndFocus(i);
            return;
          }
        }
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        for (let i = index - 1; i >= 0; i--) {
          if (flatItems[i].kind !== 'more') {
            scrollToAndFocus(i);
            return;
          }
        }
        return;
      }

      if (event.key === 'ArrowRight' && item.kind === 'repo') {
        if (!item.hasChildren) return;
        event.preventDefault();
        if (!item.expanded) {
          onToggleExpand(item.row.key, true);
        } else if (index + 1 < flatItems.length && flatItems[index + 1].kind === 'ext') {
          scrollToAndFocus(index + 1);
        }
        return;
      }

      if (event.key === 'ArrowLeft') {
        if (item.kind === 'repo' && item.expanded && item.hasChildren) {
          event.preventDefault();
          onToggleExpand(item.row.key, false);
        } else if (item.kind === 'ext') {
          event.preventDefault();
          const parentIdx = indexByKey.get(targetKey(repositoryTarget(item.row.key)));
          if (parentIdx !== undefined) scrollToAndFocus(parentIdx);
        }
        return;
      }

      // Row-level shortcuts only fire when focus is on the row itself, not a nested button.
      if (target !== currentRow) return;

      if (event.key === 'Enter') {
        event.preventDefault();
        if (item.kind === 'repo') {
          if (!item.row.installed) {
            onAddRepository(item.row);
          } else {
            if (item.hasChildren) onToggleExpand(item.row.key, !item.expanded);
            onInspect(repositoryTarget(item.row.key));
          }
        } else if (item.kind === 'ext') {
          onInspect(extensionTarget(item.row.key, item.entry.extension.internalName));
        }
        return;
      }

      if (event.key === ' ') {
        event.preventDefault();
        if (item.kind === 'repo' && item.row.installed) {
          onToggleRepository(item.row, item.row.installedRepository?.enabled === false);
        } else if (item.kind === 'ext') {
          onToggleExtension(item.entry.extension.internalName, item.entry.extension.enabled === false);
        }
        return;
      }

      if ((event.key === 'i' || event.key === 'I') && item.kind === 'repo') {
        event.preventDefault();
        if (!item.row.installed) {
          onAddRepository(item.row);
        } else if (item.missingCount > 0) {
          onInstallMissing(item.row);
        }
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (item.kind === 'repo' && item.row.installed) {
          event.preventDefault();
          onRemoveRepository(item.row);
        } else if (item.kind === 'ext') {
          event.preventDefault();
          onUninstallExtension(item.entry.extension.internalName);
        }
      }
    },
    [
      flatItems,
      indexByKey,
      scrollToAndFocus,
      onToggleExpand,
      onAddRepository,
      onInspect,
      onInstallMissing,
      onRemoveRepository,
      onToggleExtension,
      onToggleRepository,
      onUninstallExtension,
    ]
  );

  if (rows.length === 0) {
    return <p className="ext-empty">{emptyMessage ?? 'Nothing matches those filters.'}</p>;
  }

  const startIdx = Math.max(0, findStartIndex(offsets, scrollTop) - OVERSCAN);
  const bottomEdge = scrollTop + viewportHeight;
  let endIdx = startIdx;
  while (endIdx < flatItems.length && offsets[endIdx] < bottomEdge) {
    endIdx++;
  }
  endIdx = Math.min(flatItems.length, endIdx + OVERSCAN);

  return (
    <div
      ref={viewportRef}
      role="list"
      aria-label="Repositories inventory"
      className="ext-inventory-viewport"
      onScroll={handleScroll}
      onKeyDown={handleListKeyDown}
    >
      <div className="ext-inventory-canvas" style={{ height: totalHeight }}>
        {flatItems.slice(startIdx, endIdx).map((item, localIdx) => {
          const idx = startIdx + localIdx;
          const top = offsets[idx];
          if (item.kind === 'repo') {
            return (
              <RepoRow
                key={item.key}
                row={item.row}
                expanded={item.expanded}
                hasChildren={item.hasChildren}
                missingCount={item.missingCount}
                selectedTarget={selectedTarget}
                busy={busy}
                top={top}
                height={item.height}
                onToggleExpand={onToggleExpand}
                onInspect={onInspect}
                onToggleRepository={onToggleRepository}
                onAddRepository={onAddRepository}
                onInstallMissing={onInstallMissing}
                onRemoveRepository={onRemoveRepository}
              />
            );
          }
          if (item.kind === 'ext') {
            return (
              <ExtRow
                key={item.key}
                row={item.row}
                entry={item.entry}
                repoEnabled={item.repoEnabled}
                selectedTarget={selectedTarget}
                busy={busy}
                top={top}
                height={item.height}
                onInspect={onInspect}
                onToggleExtension={onToggleExtension}
              />
            );
          }
          return (
            <div
              key={item.key}
              role="listitem"
              style={{
                position: 'absolute',
                top,
                left: 0,
                right: 0,
                height: item.height - ROW_GAP,
              }}
              className="ext-inventory-more ext-inventory-vrow--child"
            >
              <button
                type="button"
                className="ext-link"
                onClick={() => onInspect(repositoryTarget(item.row.key))}
              >
                {`${item.missingCount} available in this repository`}
                <ChevronRight size={11} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
