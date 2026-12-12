import { useCallback, useEffect, useState } from 'react';
import type {
  DependencyItemSnapshot,
  DependencyManagerSnapshot,
  DependencyState,
  OptionalDependencyId,
} from '../types/dependencies';

let cachedSnapshot: DependencyManagerSnapshot | null = null;
const subscribers = new Set<(snap: DependencyManagerSnapshot) => void>();
let ipcDisposer: (() => void) | null = null;

function publish(snap: DependencyManagerSnapshot) {
  cachedSnapshot = snap;
  for (const cb of subscribers) cb(snap);
}

function ensureSubscribed() {
  if (ipcDisposer || !window.cloudstream?.onDependenciesChanged) return;
  ipcDisposer = window.cloudstream.onDependenciesChanged((snap) => {
    publish(snap);
  });
  void window.cloudstream.getDependenciesSnapshot?.().then((snap) => {
    if (snap) publish(snap);
  });
}

export function isDependencyBusy(state: DependencyState): boolean {
  return (
    state === 'queued' ||
    state === 'downloading' ||
    state === 'installing' ||
    state === 'verifying' ||
    state === 'configuring'
  );
}

export function stateLabel(state: DependencyState): string {
  switch (state) {
    case 'not-installed':
      return 'Not installed';
    case 'queued':
      return 'Queued';
    case 'downloading':
      return 'Downloading';
    case 'paused':
      return 'Paused';
    case 'installing':
      return 'Installing';
    case 'verifying':
      return 'Verifying';
    case 'configuring':
      return 'Configuring';
    case 'ready':
      return 'Ready';
    case 'failed':
      return 'Failed';
    case 'update-available':
      return 'Update available';
  }
}

export function useDependencies() {
  const [snapshot, setSnapshot] = useState<DependencyManagerSnapshot | null>(cachedSnapshot);

  useEffect(() => {
    ensureSubscribed();
    const listener = (snap: DependencyManagerSnapshot) => setSnapshot(snap);
    subscribers.add(listener);
    if (cachedSnapshot) {
      setSnapshot(cachedSnapshot);
    } else {
      void window.cloudstream?.getDependenciesSnapshot?.().then((snap) => {
        if (snap) publish(snap);
      });
    }
    return () => {
      subscribers.delete(listener);
    };
  }, []);

  const refresh = useCallback(async () => {
    const snap = await window.cloudstream?.getDependenciesSnapshot?.();
    if (snap) publish(snap);
    return snap ?? null;
  }, []);

  const install = useCallback(async (ids: OptionalDependencyId[]) => {
    const snap = await window.cloudstream?.installDependencies?.(ids);
    if (snap) publish(snap);
    return snap ?? null;
  }, []);

  const pause = useCallback(async (id: OptionalDependencyId) => {
    const snap = await window.cloudstream?.pauseDependencyInstall?.(id);
    if (snap) publish(snap);
    return snap ?? null;
  }, []);

  const resume = useCallback(async (id: OptionalDependencyId) => {
    const snap = await window.cloudstream?.resumeDependencyInstall?.(id);
    if (snap) publish(snap);
    return snap ?? null;
  }, []);

  const cancel = useCallback(async (id: OptionalDependencyId) => {
    const snap = await window.cloudstream?.cancelDependencyInstall?.(id);
    if (snap) publish(snap);
    return snap ?? null;
  }, []);

  const retry = useCallback(async (id: OptionalDependencyId) => {
    const snap = await window.cloudstream?.retryDependencyInstall?.(id);
    if (snap) publish(snap);
    return snap ?? null;
  }, []);

  const byId = useCallback(
    (id: OptionalDependencyId): DependencyItemSnapshot | undefined =>
      snapshot?.items.find((item) => item.id === id),
    [snapshot]
  );

  return {
    snapshot,
    items: snapshot?.items ?? [],
    byId,
    refresh,
    install,
    pause,
    resume,
    cancel,
    retry,
  };
}
