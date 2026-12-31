import { useMemo, useRef, useState } from 'react';
import { ArrowDownAZ, Eye, EyeOff, Languages, LayoutList, ListChecks, MoreHorizontal, Pin, PinOff, Puzzle, Shapes } from 'lucide-react';
import {
  filterServices,
  isNarrowed,
  languageLabel,
  NO_FILTERS,
  recentlyOpened,
  sectionsOf,
  serviceFacet,
  typeLabel,
  type Service,
  type ServiceFilters,
  type ServiceGrouping,
  type ServiceOrder,
  type ServiceSection,
} from '../../utils/serviceList';
import { useListSelection } from '../../utils/listSelection';
import { FacetMenu } from '../FacetMenu';
import { Button, Chip, Dialog, Menu, SearchInput, SelectionToolbar, SelectMark } from '../ui';
import { AdultFlag } from './AdultFlag';
import './ServicesDialog.css';

/** What the window can do to the list; the caller saves it and hands the new list back. */
export interface ServiceActions {
  open: (service: Service) => void;
  setPinned: (ids: string[]) => Promise<boolean>;
  setHidden: (ids: string[], hidden: boolean) => Promise<boolean>;
  forgetOpened: () => Promise<boolean>;
  restoreDefaults: () => Promise<boolean>;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Every streaming service (issue #103). A click opens one; pinning and hiding
 * are on each row, and Select does them to many. Filters only change what is
 * shown here, and nothing about them is saved.
 */
export function ServicesDialog({ services, actions, onClose }: { services: Service[]; actions: ServiceActions; onClose: () => void }) {
  const [filters, setFilters] = useState<ServiceFilters>(NO_FILTERS);
  const [grouping, setGrouping] = useState<ServiceGrouping>('name');
  const [order, setOrder] = useState<ServiceOrder>('name');
  const [asking, setAsking] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const change = (more: Partial<ServiceFilters>) => {
    setFilters((now) => ({ ...now, ...more }));
    setStatus(null);
    // Another list: from its top.
    list.current?.scrollTo(0, 0);
  };

  const shown = useMemo(() => filterServices(services, filters), [services, filters]);
  const sections = useMemo(() => sectionsOf(shown, grouping, order), [shown, grouping, order]);
  const scope = useMemo(() => [...new Set(sections.flatMap((section) => section.services.map(({ id }) => id)))], [sections]);
  const selection = useListSelection(scope);
  const facets = useMemo(
    () => ({
      types: serviceFacet(services, (s) => (s.types ?? []).filter((type) => type !== 'NSFW').map(typeLabel)),
      langs: serviceFacet(services, (s) => (s.lang ? [s.lang] : [])),
      extensions: serviceFacet(services, (s) => (s.extension ? [s.extension] : [])),
    }),
    [services]
  );
  const hidden = services.filter((service) => service.hidden).length;
  const adult = services.filter((service) => service.adult).length;
  const narrowed = isNarrowed(filters);
  const pinned = services.filter((service) => service.pinned);

  /** Pinned and lately opened lead the plain list; any search, filter or order of its own replaces them. */
  const leading: ServiceSection[] =
    narrowed || grouping !== 'name' || order !== 'name' || selection.active
      ? []
      : [
          { heading: 'Pinned', services: pinned },
          { heading: 'Opened lately', services: recentlyOpened(services, 8) },
        ].filter((section) => section.services.length > 0);

  const save = async (work: Promise<boolean>, done: string | null) => setStatus((await work) ? done : 'That was not saved.');
  const togglePin = (service: Service) =>
    void save(actions.setPinned(service.pinned ? pinned.filter((p) => p.id !== service.id).map((p) => p.id) : [...pinned.map((p) => p.id), service.id]), null);
  const forSelected = async (work: (ids: string[]) => Promise<boolean>, done: string) => {
    const ids = [...selection.selected];
    await save(work(ids), `${done} ${count(ids.length, 'service')}.`);
    selection.selectNone();
  };

  const row = (service: Service, section: string) => {
    const about = [
      service.availability === 'missing' ? 'Not installed; its page offers the extension' : service.availability === 'disabled' ? 'Installed, but switched off' : null,
      service.lang && languageLabel(service.lang),
      [...new Set((service.types ?? []).filter((type) => type !== 'NSFW').map(typeLabel))].slice(0, 3).join(', '),
      service.extension !== service.name && service.extension,
    ]
      .filter(Boolean)
      .join(' · ');
    const selected = selection.isSelected(service.id);
    return (
      <div
        key={`${section} ${service.id}`}
        className={['services__row', service.availability === 'ready' ? '' : 'services__row--off', service.hidden ? 'services__row--hidden' : '', selection.active && selected ? 'services__row--selected' : '']
          .filter(Boolean)
          .join(' ')}
      >
        {selection.active && <SelectMark state={selected} onToggle={() => selection.toggle(service.id)} label={`Select ${service.name}`} />}
        <button
          type="button"
          className="services__open"
          tabIndex={selection.active ? -1 : undefined}
          title={about ? `${service.name}: ${about}` : service.name}
          onClick={(event) => {
            if (!selection.active) actions.open(service);
            else if (event.shiftKey) selection.extendTo(service.id);
            else selection.toggle(service.id);
          }}
        >
          <span className="services__mark" aria-hidden style={{ background: service.accent }}>
            {service.name.trim().charAt(0).toUpperCase()}
          </span>
          <span className="services__text">
            <span className="services__name">
              {service.name} {service.adult ? <AdultFlag /> : service.mixedAdult ? <AdultFlag partial /> : null}
              {service.hidden && <span className="services__note">Hidden</span>}
            </span>
            {about && <span className="services__about">{about}</span>}
          </span>
        </button>
        {!selection.active && (
          <>
            <Button
              variant="ambient"
              size="compact"
              iconOnly
              icon={service.hidden ? Eye : EyeOff}
              className="services__act"
              title={service.hidden ? `Show ${service.name} again` : `Hide ${service.name}. Its extension stays on.`}
              aria-label={service.hidden ? `Show ${service.name}` : `Hide ${service.name}`}
              onClick={() => void save(actions.setHidden([service.id], !service.hidden), service.hidden ? null : `${service.name} is hidden. “Hidden” above lists it.`)}
            />
            <Button
              variant="ambient"
              size="compact"
              iconOnly
              icon={service.pinned ? PinOff : Pin}
              className={`services__act${service.pinned ? ' services__act--on' : ''}`}
              title={service.pinned ? `Unpin ${service.name}` : `Pin ${service.name} to the sidebar`}
              aria-label={service.pinned ? `Unpin ${service.name}` : `Pin ${service.name}`}
              onClick={() => togglePin(service)}
            />
          </>
        )}
      </div>
    );
  };

  /** Up and down walk the rows, from the search box too, so a long list needs no Tab. */
  const walk = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('.services__row .services__open')];
    const at = rows.findIndex((each) => each.parentElement?.contains(document.activeElement));
    const inSearch = document.activeElement instanceof HTMLInputElement;
    if ((at < 0 && !inSearch) || rows.length === 0) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && at <= 0) event.currentTarget.querySelector<HTMLElement>('.services__search input')?.focus();
    else rows[Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1))]?.focus();
  };

  return (
    <Dialog title="Streaming services" size="lg" className="services" initialFocus=".services__search input" onClose={onClose} onEscape={selection.active ? selection.exit : undefined}>
      <div className="services__all" onKeyDown={walk}>
        <div className="services__head">
          <SearchInput
            className="services__search"
            label="Search services"
            placeholder="Search by name, language, type or extension"
            value={filters.query}
            onChange={(query) => change({ query })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && narrowed && !selection.active && sections[0]) actions.open(sections[0].services[0]);
            }}
          />
          <div className="services__filters">
            {facets.types.length > 1 && (
              <FacetMenu
                multiple
                label="Type"
                icon={<Shapes size={12} />}
                options={facets.types.map(({ value, count: n }) => ({ value, label: value, count: n }))}
                value={filters.types}
                onChange={(types) => change({ types })}
              />
            )}
            {facets.langs.length > 1 && (
              <FacetMenu
                multiple
                label="Language"
                icon={<Languages size={12} />}
                options={facets.langs.map(({ value, count: n }) => ({ value, label: languageLabel(value), count: n }))}
                value={filters.langs}
                onChange={(langs) => change({ langs })}
              />
            )}
            {facets.extensions.length > 1 && (
              <FacetMenu
                multiple
                label="Extension"
                icon={<Puzzle size={12} />}
                options={facets.extensions.map(({ value, count: n }) => ({ value, label: value, count: n }))}
                value={filters.extensions}
                onChange={(extensions) => change({ extensions })}
              />
            )}
            {adult > 0 && (
              <FacetMenu
                label="18+"
                allLabel="With 18+"
                options={[
                  { value: 'hide', label: 'Without 18+' },
                  { value: 'only', label: '18+ only', count: adult },
                ]}
                value={filters.adult}
                onChange={(value) => change({ adult: value as ServiceFilters['adult'] })}
              />
            )}
            {(hidden > 0 || filters.showHidden) && (
              <Chip size="compact" selected={filters.showHidden} count={hidden} onClick={() => change({ showHidden: !filters.showHidden })}>
                Hidden
              </Chip>
            )}
            {narrowed && (
              <Button size="compact" variant="ambient" onClick={() => change({ ...NO_FILTERS, showHidden: filters.showHidden })}>
                Clear filters
              </Button>
            )}
            <span className="services__gap" />
            <FacetMenu
              label="Group"
              allLabel="A to Z"
              icon={<LayoutList size={12} />}
              allValue="name"
              options={[
                { value: 'type', label: 'By type' },
                { value: 'language', label: 'By language' },
                { value: 'extension', label: 'By extension' },
              ]}
              value={grouping}
              onChange={(value) => setGrouping(value as ServiceGrouping)}
            />
            <FacetMenu
              label="Sort"
              allLabel="By name"
              icon={<ArrowDownAZ size={12} />}
              allValue="name"
              options={[{ value: 'recent', label: 'Last opened first' }]}
              value={order}
              onChange={(value) => setOrder(value as ServiceOrder)}
            />
            <Menu
              label="More"
              trigger={(props) => <Button size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label="More" title="More" {...props} />}
              items={[
                { label: 'Clear “Opened lately”', onSelect: () => void save(actions.forgetOpened(), null), disabled: !services.some((s) => s.recent !== undefined) },
                { label: 'Restore defaults…', description: 'Unpin everything and show every hidden service', onSelect: () => setAsking(true), disabled: pinned.length + hidden === 0 },
              ]}
            />
          </div>

          {asking ? (
            <div className="services__line" role="alertdialog" aria-label="Restore defaults">
              <span>
                Unpin {count(pinned.length, 'service')} and show {count(hidden, 'hidden one')}?
              </span>
              <span className="services__gap" />
              <Button size="compact" onClick={() => setAsking(false)}>
                Keep them
              </Button>
              <Button
                size="compact"
                variant="destructive"
                autoFocus
                onClick={() => {
                  setAsking(false);
                  void save(actions.restoreDefaults(), 'Nothing is pinned or hidden now.');
                }}
              >
                Restore defaults
              </Button>
            </div>
          ) : selection.active ? (
            <SelectionToolbar
              count={selection.count}
              total={selection.total}
              noun={['service', 'services']}
              onSelectAll={selection.selectAll}
              onInvert={selection.invert}
              onSelectNone={selection.selectNone}
              onDone={selection.exit}
              status={selection.elsewhere > 0 ? `${selection.elsewhere} more selected but not shown here; these buttons leave them alone.` : status}
            >
              <Button size="compact" icon={Pin} disabled={selection.count === 0} onClick={() => void forSelected((ids) => actions.setPinned([...pinned.map((p) => p.id), ...ids]), 'Pinned')}>
                Pin
              </Button>
              <Button size="compact" icon={PinOff} disabled={selection.count === 0} onClick={() => void forSelected((ids) => actions.setPinned(pinned.map((p) => p.id).filter((id) => !ids.includes(id))), 'Unpinned')}>
                Unpin
              </Button>
              <Button size="compact" icon={EyeOff} disabled={selection.count === 0} onClick={() => void forSelected((ids) => actions.setHidden(ids, true), 'Hid')}>
                Hide
              </Button>
              {hidden > 0 && (
                <Button size="compact" icon={Eye} disabled={selection.count === 0} onClick={() => void forSelected((ids) => actions.setHidden(ids, false), 'Showing')}>
                  Show
                </Button>
              )}
            </SelectionToolbar>
          ) : (
            <div className="services__line">
              <span aria-live="polite">
                {status ?? [narrowed ? `${shown.length} of ${count(services.length, 'service')}` : count(services.length, 'service'), pinned.length > 0 && `${pinned.length} pinned`, hidden > 0 && `${hidden} hidden`].filter(Boolean).join(' · ')}
              </span>
              <span className="services__gap" />
              <Button
                size="compact"
                variant="ambient"
                icon={ListChecks}
                onClick={() => {
                  setStatus(null);
                  selection.enter();
                }}
              >
                Select
              </Button>
            </div>
          )}
        </div>

        <div className="services__list" ref={list}>
          {scope.length === 0 && <p className="services__empty">Nothing matches these filters.</p>}
          {[...leading, ...sections].map((section) => (
            <section key={section.heading} className="services__section" aria-label={section.heading || 'Services'}>
              {section.heading && <h3 className="services__heading">{section.heading}</h3>}
              <div className="services__rows">{section.services.map((service) => row(service, section.heading))}</div>
            </section>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
