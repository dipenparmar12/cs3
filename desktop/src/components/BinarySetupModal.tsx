import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CheckSquare, Download, Loader2, Square, X } from 'lucide-react';
import { useIsDeveloper } from '../utils/ExperienceModeContext';
import { isDependencyBusy, stateLabel, useDependencies } from '../utils/useDependencies';
import type { OptionalDependencyId } from '../types/dependencies';

/**
 * Non-blocking optional tools selector.
 *
 * Lets the viewer pick individual or all missing optional dependencies and
 * start downloading them in the background. Pressing "Download in background"
 * queues the selected tools in the main-process DependencyManager and closes
 * this dialog immediately so the viewer can keep browsing or watching.
 */
interface BinarySetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const BinarySetupModal: React.FC<BinarySetupModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const isDeveloper = useIsDeveloper();
  const { items, install, refresh } = useDependencies();
  const [selected, setSelected] = useState<Set<OptionalDependencyId>>(new Set());
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusTo = useRef<Element | null>(null);

  // Refresh live disk status and pre-select missing installable tools when opened.
  useEffect(() => {
    if (!isOpen) return;
    void refresh().then((snap) => {
      const list = snap?.items ?? items;
      const missing = list
        .filter((item) => item.canInstallInApp && (item.state === 'not-installed' || item.state === 'failed'))
        .map((item) => item.id);
      setSelected(new Set(missing));
    });
  }, [isOpen, refresh]);

  useEffect(() => {
    if (!isOpen) return;
    returnFocusTo.current = document.activeElement;
    startRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      (returnFocusTo.current as HTMLElement | null)?.focus?.();
    };
  }, [isOpen, onClose]);

  const installableMissing = useMemo(
    () => items.filter((item) => item.canInstallInApp && item.state !== 'ready' && !isDependencyBusy(item.state)),
    [items]
  );

  const toggleItem = (id: OptionalDependencyId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === installableMissing.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(installableMissing.map((item) => item.id)));
    }
  };

  const handleStartBackgroundDownload = useCallback(async () => {
    const ids = Array.from(selected);
    if (ids.length > 0) {
      await install(ids);
      onSuccess();
    }
    onClose();
  }, [selected, install, onSuccess, onClose]);

  if (!isOpen) return null;

  const allReady = items.length > 0 && installableMissing.length === 0;

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal binary-setup"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="binary-setup-title"
      >
        <header className="modal__head">
          <h3 id="binary-setup-title">
            <Download size={17} /> Optional download &amp; playback tools
          </h3>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <p className="binary-setup__blurb">
          {allReady
            ? 'Every downloadable tool is already installed or being set up in the background.'
            : 'Choose which optional tools to download in the background. Everything else in CloudStream stays usable right away — no need to wait.'}
        </p>

        {installableMissing.length > 1 && (
          <div className="binary-setup__select-bar">
            <button type="button" className="component-list__select-all" onClick={toggleAll}>
              {selected.size === installableMissing.length ? <CheckSquare size={15} /> : <Square size={15} />}
              Select all ({selected.size}/{installableMissing.length})
            </button>
          </div>
        )}

        <ul className="binary-setup__list">
          {items.map((item) => {
            const busy = isDependencyBusy(item.state);
            const selectable = item.canInstallInApp && item.state !== 'ready' && !busy;
            const checked = selected.has(item.id);
            return (
              <li
                key={item.id}
                className={`binary-setup__item${!selectable ? ' binary-setup__item--settled' : ''}`}
              >
                <label className="binary-setup__item-label">
                  {selectable ? (
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(item.id)}
                    />
                  ) : item.state === 'ready' ? (
                    <CheckCircle2 size={15} className="binary-setup__item-ok" aria-hidden />
                  ) : busy ? (
                    <Loader2 size={15} className="spin" aria-hidden />
                  ) : null}
                  <span className="binary-setup__item-text">
                    <strong>
                      {item.title}
                      {isDeveloper ? ` (${item.technicalName})` : ''}
                    </strong>
                    <span className="binary-setup__item-desc">
                      {!item.canInstallInApp && item.state !== 'ready'
                        ? item.installHint || item.benefit
                        : item.benefit}
                    </span>
                  </span>
                  {item.state !== 'not-installed' && (
                    <span className="binary-setup__item-state">{stateLabel(item.state)}</span>
                  )}
                </label>
              </li>
            );
          })}
        </ul>

        <footer className="modal__foot">
          <button className="btn btn-secondary" onClick={onClose}>
            {allReady ? 'Close' : 'Not now'}
          </button>
          {!allReady && (
            <button
              className="btn btn-primary"
              onClick={() => void handleStartBackgroundDownload()}
              disabled={selected.size === 0}
              ref={startRef}
            >
              <Download size={16} />
              <span>Download in background</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
};
