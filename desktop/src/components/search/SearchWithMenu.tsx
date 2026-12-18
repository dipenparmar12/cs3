import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Crosshair, Search, X } from 'lucide-react';
import { useDismissable } from '../../utils/useDismissable';
import { PopoverPortal } from '../ui/PopoverPortal';
import { Button } from '../ui';
import type { ProviderTreeRepository } from '../../types/plugin';
import {
  answeredProviders,
  describePick,
  pickChoices,
  type OutcomeLike,
} from './sessionSources';
import { useSessionPick } from './useSessionPick';

/** Rows drawn at once; typing narrows the rest. A list of 600 buttons is not a menu. */
const ROW_LIMIT = 150;

function enabledNames(repositories: ProviderTreeRepository[], adultAllowed: boolean): string[] {
  const names: string[] = [];
  for (const repository of repositories) {
    for (const extension of repository.extensions) {
      for (const provider of extension.providers) {
        if (provider.effectivelyEnabled === false || provider.enabled === false) continue;
        if (provider.adult && !adultAllowed) continue;
        names.push(provider.name);
      }
    }
  }
  return names;
}

interface SearchWithMenuProps {
  /** What the search on screen asked and heard back, for counts and ordering. */
  outcomes: readonly OutcomeLike[];
  adultAllowed: boolean;
  /** Runs the current query on these providers, kept for this session; null goes back to the saved sources. */
  onApply: (providers: string[] | null) => void;
}

/**
 * "Search with": the advanced, one-session provider pick.
 *
 * A chip among the result toolbar's other filters, because that is where the
 * per-source picture already is — the Source filter names who answered and
 * Hidden names who was put away — and because a viewer who never opens it sees
 * one more quiet chip and nothing else change. The navbar's source picker
 * stays the place for lasting choices; this never touches it.
 *
 * Choosing is one decision with one search at the end, not a search per tick.
 */
export const SearchWithMenu: React.FC<SearchWithMenuProps> = ({ outcomes, adultAllowed, onApply }) => {
  const pick = useSessionPick();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const wrapper = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);

  const close = useCallback((refocus = false) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  const dismiss = useCallback(() => close(false), [close]);
  useDismissable(open, wrapper, dismiss, [list]);

  useEffect(() => {
    if (!open) return;
    setDraft(new Set(pick ?? []));
    setQuery('');
    let live = true;
    setLoading(true);
    // Whatever is registered now; a full load can take minutes and the
    // providers that answered this search are already in `outcomes`.
    void window.cloudstream
      ?.getSearchScopeOptions?.(false)
      .then((response) => {
        if (live && response?.ok !== false) setEnabled(enabledNames(response?.repositories ?? [], adultAllowed));
      })
      .catch(() => undefined)
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [open, adultAllowed, pick]);

  const choices = useMemo(() => pickChoices(outcomes, enabled, draft), [outcomes, enabled, draft]);
  const answered = useMemo(() => answeredProviders(outcomes), [outcomes]);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = needle ? choices.filter((choice) => choice.name.toLowerCase().includes(needle)) : choices;
    return { rows: matching.slice(0, ROW_LIMIT), more: Math.max(0, matching.length - ROW_LIMIT) };
  }, [choices, query]);

  const toggle = (name: string) =>
    setDraft((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const apply = (providers: string[] | null) => {
    close(true);
    onApply(providers);
  };

  const active = Boolean(pick && pick.length > 0);
  const triggerText = active ? `Search with: ${describePick(pick ?? [])}` : 'Search with';

  return (
    <div className="facet search-with" ref={wrapper}>
      <button
        ref={trigger}
        type="button"
        className={`facet__trigger search-with__trigger${active ? ' facet__trigger--active' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={
          active
            ? `Searches until you restart CS3 ask only: ${(pick ?? []).join(', ')}`
            : 'Pick which sources to ask, for searches until you restart CS3'
        }
      >
        <span className="facet__icon"><Crosshair size={12} aria-hidden /></span>
        <span className="facet__value">{triggerText}</span>
        {active ? (
          <span
            className="facet__clear"
            role="button"
            tabIndex={-1}
            aria-label="Search all your sources again"
            title="Search all your sources again"
            onClick={(event) => {
              event.stopPropagation();
              onApply(null);
            }}
          >
            <X size={11} />
          </span>
        ) : (
          <ChevronDown size={12} />
        )}
      </button>
      {open && (
        <PopoverPortal
          anchor={trigger}
          align="end"
          className="facet__menu search-with__menu"
          role="dialog"
          aria-label="Search with these sources"
          ref={list}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close(true);
            }
          }}
        >
          <p className="search-with__note">
            Ask only these sources until you restart CS3. Your saved source settings stay as they are.
          </p>
          {answered.length > 0 && (
            <button
              type="button"
              className="search-with__quick"
              onClick={() => setDraft(new Set(answered))}
            >
              Pick the {answered.length} that found something
            </button>
          )}
          <div className="facet__search">
            <Search size={12} aria-hidden />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a source…"
              aria-label="Find a source"
              autoFocus
            />
          </div>
          <div className="search-with__list" role="group" aria-label="Sources">
            {loading && choices.length === 0 ? (
              <p className="facet__empty">Loading…</p>
            ) : shown.rows.length === 0 ? (
              <p className="facet__empty">{choices.length === 0 ? 'No sources are enabled.' : 'Nothing matches.'}</p>
            ) : (
              shown.rows.map((choice) => {
                const on = draft.has(choice.name);
                return (
                  <button
                    key={choice.name}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    className={`facet__option${on ? ' facet__option--on' : ''}`}
                    onClick={() => toggle(choice.name)}
                  >
                    <span className="facet__tick facet__tick--box">{on && <Check size={10} strokeWidth={3} />}</span>
                    <span className="facet__label">{choice.name}</span>
                    {choice.state === 'failed' ? (
                      <span className="facet__count search-with__failed">failed</span>
                    ) : choice.count !== undefined ? (
                      <span className="facet__count">{choice.count}</span>
                    ) : null}
                  </button>
                );
              })
            )}
            {shown.more > 0 && <p className="facet__empty">{shown.more} more — type to find them.</p>}
          </div>
          <div className="search-with__foot">
            {active ? (
              <Button size="compact" variant="ambient" onClick={() => apply(null)}>
                Use all my sources
              </Button>
            ) : draft.size > 0 ? (
              <Button size="compact" variant="ambient" onClick={() => setDraft(new Set())}>
                Clear
              </Button>
            ) : (
              <span />
            )}
            <Button
              size="compact"
              variant="prominent"
              disabled={draft.size === 0}
              onClick={() => apply([...draft])}
            >
              {draft.size === 0 ? 'Pick sources' : `Search ${draft.size} source${draft.size === 1 ? '' : 's'}`}
            </Button>
          </div>
        </PopoverPortal>
      )}
    </div>
  );
};
