import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Button, Dialog, DialogActions, SearchInput } from '../ui';
import { describeExclusions, type CatalogInstallPlan } from './catalogInstall';

/**
 * Compact review dialog for "Install all": all eligible extensions and unread
 * repositories start checked, and anything the user unchecks can be remembered
 * as excluded from future bulk installs.
 */
export const BulkInstallDialog: React.FC<{
  plan: CatalogInstallPlan;
  onCancel: () => void;
  onConfirm: (chosen: CatalogInstallPlan, excludedExtensionNames: string[]) => void;
}> = ({ plan, onCancel, onConfirm }) => {
  const [query, setQuery] = useState('');
  const [rememberExcluded, setRememberExcluded] = useState(true);
  const [selectedExts, setSelectedExts] = useState<Set<string>>(
    () => new Set(plan.items.map((item) => item.plugin.internalName))
  );
  const [selectedRepos, setSelectedRepos] = useState<Set<string>>(
    () => new Set(plan.unread.map((repo) => repo.url))
  );

  const needle = query.trim().toLowerCase();
  const visibleItems = useMemo(
    () =>
      needle
        ? plan.items.filter(
            (item) =>
              (item.plugin.name || item.plugin.internalName).toLowerCase().includes(needle) ||
              item.plugin.internalName.toLowerCase().includes(needle) ||
              item.repositoryName.toLowerCase().includes(needle)
          )
        : plan.items,
    [plan.items, needle]
  );
  const visibleUnread = useMemo(
    () =>
      needle
        ? plan.unread.filter(
            (repo) =>
              repo.name.toLowerCase().includes(needle) || repo.url.toLowerCase().includes(needle)
          )
        : plan.unread,
    [plan.unread, needle]
  );

  const totalSelected = selectedExts.size + selectedRepos.size;
  const exclusions = describeExclusions(plan.excluded);

  const toggleExt = (name: string) => {
    setSelectedExts((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleRepo = (url: string) => {
    setSelectedRepos((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedExts((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) next.add(item.plugin.internalName);
      return next;
    });
    setSelectedRepos((prev) => {
      const next = new Set(prev);
      for (const repo of visibleUnread) next.add(repo.url);
      return next;
    });
  };

  const deselectAllVisible = () => {
    setSelectedExts((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) next.delete(item.plugin.internalName);
      return next;
    });
    setSelectedRepos((prev) => {
      const next = new Set(prev);
      for (const repo of visibleUnread) next.delete(repo.url);
      return next;
    });
  };

  const invertVisible = () => {
    setSelectedExts((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) {
        const name = item.plugin.internalName;
        if (next.has(name)) next.delete(name);
        else next.add(name);
      }
      return next;
    });
    setSelectedRepos((prev) => {
      const next = new Set(prev);
      for (const repo of visibleUnread) {
        if (next.has(repo.url)) next.delete(repo.url);
        else next.add(repo.url);
      }
      return next;
    });
  };

  const confirm = () => {
    const items = plan.items.filter((item) => selectedExts.has(item.plugin.internalName));
    const unread = plan.unread.filter((repo) => selectedRepos.has(repo.url));
    const excludedNames = rememberExcluded
      ? plan.items
          .filter((item) => !selectedExts.has(item.plugin.internalName))
          .map((item) => item.plugin.internalName)
      : [];
    const repoCount = new Set([
      ...items.map((item) => item.repositoryUrl),
      ...unread.map((repo) => repo.url),
    ]).size;
    onConfirm(
      {
        items,
        unread,
        excluded: plan.excluded,
        repositories: repoCount,
      },
      excludedNames
    );
  };

  const uncheckedExtCount = plan.items.length - selectedExts.size;

  return (
    <Dialog
      size="md"
      icon={<Download size={18} />}
      title="Review bulk install"
      description="Choose which eligible extensions and repositories to install. They download in the background."
      onClose={onCancel}
      footer={
        <DialogActions>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="prominent" icon={Download} disabled={totalSelected === 0} onClick={confirm}>
            Install {totalSelected}
          </Button>
        </DialogActions>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 12rem' }}>
            <SearchInput
              value={query}
              onChange={setQuery}
              label="Filter extensions to install"
              placeholder="Filter extensions or repositories…"
            />
          </div>
          <Button size="compact" variant="ambient" onClick={selectAllVisible}>
            Select all
          </Button>
          <Button size="compact" variant="ambient" onClick={deselectAllVisible}>
            Deselect all
          </Button>
          <Button size="compact" variant="ambient" onClick={invertVisible}>
            Invert
          </Button>
        </div>

        <div
          style={{
            maxHeight: '18rem',
            overflowY: 'auto',
            border: '1px solid var(--border)',
            borderRadius: '0.5rem',
            padding: '0.35rem 0.5rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.25rem',
          }}
        >
          {visibleUnread.map((repo) => (
            <label
              key={`repo:${repo.url}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.3rem 0.25rem',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={selectedRepos.has(repo.url)}
                onChange={() => toggleRepo(repo.url)}
              />
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {repo.name}
              </span>
              <span className="ext-install-bar__meta">Repository (read on install)</span>
            </label>
          ))}
          {visibleItems.map((item) => {
            const name = item.plugin.internalName;
            return (
              <label
                key={`ext:${name}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.3rem 0.25rem',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={selectedExts.has(name)}
                  onChange={() => toggleExt(name)}
                />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.plugin.name || name}
                </span>
                <span className="ext-install-bar__meta">{item.repositoryName}</span>
              </label>
            );
          })}
          {visibleItems.length === 0 && visibleUnread.length === 0 && (
            <p className="ext-install-bar__meta" style={{ padding: '0.5rem 0.25rem', margin: 0 }}>
              Nothing matches “{query}”.
            </p>
          )}
        </div>

        {uncheckedExtCount > 0 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={rememberExcluded}
              onChange={(event) => setRememberExcluded(event.target.checked)}
            />
            <span>
              Remember {uncheckedExtCount} unchecked extension{uncheckedExtCount === 1 ? '' : 's'} as excluded from future bulk installs
            </span>
          </label>
        )}

        {exclusions ? <p className="ext-install-bar__meta" style={{ margin: 0 }}>Already skipped: {exclusions}.</p> : null}
      </div>
    </Dialog>
  );
};
