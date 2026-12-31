import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PopoverPortal } from '../ui/PopoverPortal';
import { AlertTriangle, Check, ChevronDown, Layers, Loader2 } from 'lucide-react';

/**
 * Which catalogue the home screen is built from, changed from the home screen.
 *
 * The control existed and lived in Settings → General → Home. Everything about that is
 * defensible except where it is: the person who wants to change what the front
 * page shows is *looking at the front page*, and asking them to leave it,
 * find a tab, change a dropdown and come back is three navigations to answer a
 * question they are already staring at.
 *
 * PRD 43 files this as F-8, "a setting in the wrong room", and it is the
 * cheapest of the eight to close because nothing new is needed underneath —
 * `home:listProviders` and `home:selectProvider` have been there all along.
 *
 * ## It is moved, not duplicated
 *
 * Settings keeps the *configuration* that has no place on a home screen: the
 * TMDB key, the custom addon URL, the health re-check. What moves here is the
 * one question a browsing viewer actually asks — "where are these rows coming
 * from, and can I have different ones?" Two controls that both write
 * `home:selectProvider` would be two things to keep in step; this reads the
 * same state and shows the same list, so they cannot disagree.
 *
 * ## An unavailable catalogue stays listed
 *
 * `HomeProviderRegistry` reports health per provider and refuses to select one
 * that is not answering. That refusal is worth showing rather than hiding: a
 * service missing from the menu reads as "this app does not support it", and a
 * service listed with "not answering" reads as what it is. Same argument the
 * OTT platform table makes for keeping Sony LIV in the list.
 */

/** Mirrors `HomeProviderSummary`, which `home:listProviders` returns. */
interface ProviderSummary {
  id: string;
  name: string;
  description: string;
  requiresKey: boolean;
  selectable: boolean;
  active: boolean;
  accent?: string;
  category?: 'general' | 'streaming' | 'anime';
  health: {
    status: 'healthy' | 'degraded' | 'unavailable' | 'unchecked';
    reason?: string;
    needsKey?: boolean;
  } | null;
}

const CATEGORIES: Array<{ key: 'streaming' | 'general' | 'anime'; title: string }> = [
  { key: 'streaming', title: 'Streaming Platforms' },
  { key: 'general', title: 'General Catalogues' },
  { key: 'anime', title: 'Anime' },
];

export const CataloguePicker: React.FC<{
  /** Re-runs discovery once the catalogue has actually changed. */
  onChanged: () => void;
}> = ({ onChanged }) => {
  const [open, setOpen] = useState(false);
  const [providers, setProviders] = useState<ProviderSummary[] | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  /*
   * Loaded on mount rather than on open, so the button can show the current
   * catalogue's name straight away. The health probe is the expensive half and
   * is not forced here — `force` is what Settings' "Check all" is for.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await window.cloudstream?.listHomeProviders?.(false);
      if (cancelled || !result?.ok) return;
      setProviders((result.providers ?? []) as ProviderSummary[]);
      setSelected(String(result.selected ?? ''));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocument = (event: MouseEvent) => {
      const t = event.target as Node;
      if (!wrap.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocument);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocument);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = useCallback(
    async (id: string) => {
      if (id === selected) {
        setOpen(false);
        return;
      }
      setSwitching(id);
      setError(null);
      try {
        const result = await window.cloudstream?.selectHomeProvider?.(id);
        if (!result?.ok) {
          /*
           * The registry refuses a catalogue that is not answering, and the
           * reason it gives is the useful part. Reporting "could not switch"
           * without it would leave the viewer with a menu that silently does
           * nothing for one entry.
           */
          setError(result?.error ?? 'That catalogue could not be selected.');
          return;
        }
        setSelected(id);
        setOpen(false);
        onChanged();
      } finally {
        setSwitching(null);
      }
    },
    [selected, onChanged]
  );

  const current = providers?.find((provider) => provider.id === selected);

  return (
    <div className="cat-picker" ref={wrap}>
      <button
        type="button"
        className={`cat-picker__button${open ? ' cat-picker__button--open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Where the rows on this page come from"
      >
        {current?.accent && (
          <span
            className="cat-picker__button-dot"
            style={{ backgroundColor: current.accent }}
            aria-hidden
          />
        )}
        <Layers size={13} aria-hidden />
        <span className="cat-picker__label">{current?.name ?? 'Catalogue'}</span>
        <ChevronDown size={13} aria-hidden />
      </button>

      {open && (
        <PopoverPortal ref={menuRef} anchor={wrap} align="start" className="cat-picker__menu" role="menu">
          <p className="cat-picker__hint">
            Where these rows come from. The page rebuilds from whatever you pick.
          </p>

          {providers === null ? (
            <p className="cat-picker__loading">
              <Loader2 size={13} className="spin" aria-hidden /> Reading catalogues…
            </p>
          ) : (
            <div className="cat-picker__list-scroll">
              {CATEGORIES.map(({ key, title }) => {
                const group = providers.filter((p) => (p.category ?? 'general') === key);
                if (group.length === 0) return null;
                return (
                  <div key={key} className="cat-picker__group">
                    <div className="cat-picker__group-title">{title}</div>
                    <ul className="cat-picker__list">
                      {group.map((provider) => {
                        /*
                         * `selectable` is the registry's own answer and is the only
                         * thing worth reading here. An *unchecked* provider is
                         * selectable — the health probe is expensive and is not forced
                         * on open — so treating "no health record" as broken would grey
                         * out every entry on a cold start.
                         */
                        const blocked = !provider.selectable;
                        const reason =
                          provider.health?.reason ??
                          (provider.health?.status === 'unavailable'
                            ? 'Not answering right now'
                            : provider.requiresKey
                              ? 'Needs a key, set in Settings → General → Home'
                              : undefined);
                        return (
                          <li key={provider.id}>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={provider.id === selected}
                              className={`cat-picker__item${
                                provider.id === selected ? ' cat-picker__item--on' : ''
                              }${blocked ? ' cat-picker__item--blocked' : ''}`}
                              onClick={() => void choose(provider.id)}
                              disabled={switching !== null || blocked}
                            >
                              <span className="cat-picker__tick">
                                {switching === provider.id ? (
                                  <Loader2 size={12} className="spin" aria-hidden />
                                ) : provider.id === selected ? (
                                  <Check size={12} aria-hidden />
                                ) : null}
                              </span>
                              <span className="cat-picker__text">
                                <span className="cat-picker__title-row">
                                  {provider.accent && (
                                    <span
                                      className="cat-picker__badge-dot"
                                      style={{ backgroundColor: provider.accent }}
                                      aria-hidden
                                    />
                                  )}
                                  <strong>{provider.name}</strong>
                                </span>
                                {/* The reason, when there is one — an entry greyed out
                                    with no explanation reads as a broken menu. */}
                                {blocked && reason ? (
                                  <em className="cat-picker__why">{reason}</em>
                                ) : provider.description ? (
                                  <em>{provider.description}</em>
                                ) : null}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          {/*
            Anime used to be a checkbox here. It is a row now, switched on and
            off with the rest under "Rows" — it comes from AniList rather than
            from the catalogue chosen above, because "Animation" on an
            IMDb-derived catalogue returns Western film, not anime.
          */}

          {error && (
            <p className="cat-picker__error" role="status">
              <AlertTriangle size={12} aria-hidden /> {error}
            </p>
          )}
        </PopoverPortal>
      )}
    </div>
  );
};
