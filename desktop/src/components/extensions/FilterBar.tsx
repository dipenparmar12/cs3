import React, { useState } from 'react';
import { Globe, X, SlidersHorizontal } from 'lucide-react';
import { Chip } from './primitives';
import { isAdultTag, type FacetOption, type StatusFilter } from './useExtensionFilters';
import { SearchInput, Select } from '../ui';
import { FlagIcon } from '../FlagIcon';
import { getLanguageFlag } from '../../utils/languageFlag';

/**
 * Search, status, and the multi-select tag filter.
 *
 * Content tags are the primary control and sit on their own row, unabbreviated,
 * because they are what people filter by. Language and category are secondary
 * and stay collapsed until asked for — the corpus spans thirty-odd languages,
 * and a row of thirty chips would bury the four tags that matter.
 */

interface Props {
  query: string;
  onQuery: (value: string) => void;
  status: StatusFilter;
  onStatus: (value: StatusFilter) => void;
  tags: Set<string>;
  onToggleTag: (value: string) => void;
  languages: Set<string>;
  onToggleLanguage: (value: string) => void;
  categories: Set<string>;
  onToggleCategory: (value: string) => void;
  facets: { tags: FacetOption[]; languages: FacetOption[]; categories: FacetOption[] };
  activeCount: number;
  onReset: () => void;
  /** Category only means something in the catalogue view. */
  showCategories?: boolean;
  /** Which tab is asking, so the status list offers only what it can apply. */
  scope: 'all' | 'sources' | 'repositories' | 'extensions';
}

/**
 * Status options per tab.
 *
 * Offering all six everywhere would let the user pick one that silently does
 * nothing — "Active only" has no meaning in a catalogue of things that are not
 * installed, and "Not installed" has none in a tree of things that are. A filter
 * that appears to apply and does not is worse than one that is absent.
 */
const STATUS_OPTIONS: Record<Props['scope'], Array<{ value: StatusFilter; label: string }>> = {
  all: [
    { value: 'all', label: 'Everything' },
    { value: 'installed', label: 'Installed' },
    { value: 'available', label: 'Not installed' },
    { value: 'problems', label: 'Needs attention' },
  ],
  sources: [
    { value: 'all', label: 'Everything' },
    { value: 'enabled', label: 'Answering searches' },
    { value: 'disabled', label: 'Switched off' },
    { value: 'problems', label: 'Needs attention' },
  ],
  repositories: [
    { value: 'all', label: 'Everything' },
    { value: 'installed', label: 'Installed' },
    { value: 'available', label: 'Not installed' },
  ],
  extensions: [
    { value: 'all', label: 'Everything' },
    { value: 'installed', label: 'Installed' },
    { value: 'available', label: 'Not installed' },
    { value: 'problems', label: 'Reported down or slow' },
  ],
};

export const FilterBar: React.FC<Props> = ({
  query,
  onQuery,
  status,
  onStatus,
  tags,
  onToggleTag,
  languages,
  onToggleLanguage,
  categories,
  onToggleCategory,
  facets,
  activeCount,
  onReset,
  showCategories,
  scope,
}) => {
  const [showFacets, setShowFacets] = useState(false);
  const hasCategories = Boolean(showCategories && facets.categories.length > 0);
  const hasTags = facets.tags.length > 0;
  const hasLanguages = facets.languages.length > 0;
  const hasAnyFacets = hasCategories || hasTags || hasLanguages;
  const activeFacetCount = categories.size + tags.size + languages.size;

  const activeCategoryChips = hasCategories
    ? facets.categories.filter((c) => categories.has(c.value))
    : [];
  const activeTagChips = hasTags ? facets.tags.filter((t) => tags.has(t.value)) : [];
  const activeLanguageChips = hasLanguages
    ? facets.languages.filter((l) => languages.has(l.value))
    : [];

  return (
    <div className={`ext-filters${showFacets ? ' ext-filters--expanded' : ''}`}>
      <div className="ext-filters__row ext-filters__row--bar">
        <SearchInput
          className="ext-search"
          variant="compact"
          label="Search repositories, extensions and providers"
          placeholder="Search repositories, extensions and providers…"
          value={query}
          onChange={onQuery}
        />

        <Select
          size="compact"
          value={status}
          aria-label="Status filter"
          onChange={(event) => onStatus(event.target.value as StatusFilter)}
          options={STATUS_OPTIONS[scope].map((option) => ({ value: option.value, label: option.label }))}
        />

        {hasAnyFacets && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={showFacets}
            onClick={() => setShowFacets((open) => !open)}
          >
            <SlidersHorizontal size={12} />
            Filters
            {activeFacetCount > 0 && <span className="ext-chip__count">{activeFacetCount}</span>}
          </button>
        )}

        {activeCount > 0 && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onReset}>
            <X size={12} />
            Clear {activeCount}
          </button>
        )}
      </div>

      {!showFacets && activeFacetCount > 0 && (
        <div className="ext-filters__row ext-filters__active-summary">
          {activeCategoryChips.map((category) => (
            <Chip
              key={`cat:${category.value}`}
              pressed
              onClick={() => onToggleCategory(category.value)}
            >
              {category.label} ×
            </Chip>
          ))}
          {activeTagChips.map((tag) => (
            <Chip
              key={`tag:${tag.value}`}
              pressed
              adult={isAdultTag(tag.value)}
              onClick={() => onToggleTag(tag.value)}
            >
              {tag.label} ×
            </Chip>
          ))}
          {activeLanguageChips.map((language) => (
            <Chip
              key={`lang:${language.value}`}
              pressed
              onClick={() => onToggleLanguage(language.value)}
            >
              {language.value === 'multi' || language.value === 'universal' ? (
                <Globe size={12} aria-hidden />
              ) : (
                <FlagIcon flag={getLanguageFlag(language.value, language.label)} size={15} />
              )}
              {language.label} ×
            </Chip>
          ))}
        </div>
      )}

      {showFacets && (
        <div className="ext-filters__drawer">
          {hasCategories && (
            <div className="ext-filters__row ext-filters__row--categories">
              <span className="ext-filters__label">Category</span>
              <Chip
                pressed={categories.size === 0}
                onClick={() => {
                  if (categories.size > 0) {
                    categories.forEach((c) => onToggleCategory(c));
                  }
                }}
              >
                All
              </Chip>
              {facets.categories.map((category) => (
                <Chip
                  key={category.value}
                  pressed={categories.has(category.value)}
                  count={category.count}
                  onClick={() => onToggleCategory(category.value)}
                >
                  {category.label}
                </Chip>
              ))}
            </div>
          )}

          {hasTags && (
            <div className="ext-filters__row">
              <span className="ext-filters__label">Content</span>
              {facets.tags.map((tag) => (
                <Chip
                  key={tag.value}
                  pressed={tags.has(tag.value)}
                  count={tag.count}
                  adult={isAdultTag(tag.value)}
                  onClick={() => onToggleTag(tag.value)}
                >
                  {tag.label}
                </Chip>
              ))}
            </div>
          )}

          {hasLanguages && (
            <div className="ext-filters__row">
              <span className="ext-filters__label">Language</span>
              {facets.languages.map((language) => (
                <Chip
                  key={language.value}
                  pressed={languages.has(language.value)}
                  count={language.count}
                  onClick={() => onToggleLanguage(language.value)}
                >
                  {language.value === 'multi' || language.value === 'universal' ? (
                    <Globe size={12} aria-hidden />
                  ) : (
                    <FlagIcon flag={getLanguageFlag(language.value, language.label)} size={15} />
                  )}
                  {language.label}
                </Chip>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
