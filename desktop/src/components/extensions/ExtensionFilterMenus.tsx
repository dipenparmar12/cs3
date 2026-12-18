/**
 * Browse's filters, drawn with the same menu every table's filters use.
 *
 * Browse searches and filters for itself — a search reaches through a
 * repository into the extensions and providers it carries, and the same
 * choices narrow the repository's own list in the details panel — so its
 * filters live in `useExtensionFilters` rather than in the table. They are
 * still drawn as `FacetMenu`s inside the table's Filters row, with the labels
 * and wording from `extensionFacets.ts`, so Language, Category and Content read
 * and behave exactly as they do on Installed.
 *
 * Replaces the old chip drawer (`FilterBar`), which sat above the catalogue
 * with its own search field and spelled the same filters differently.
 */
import React from 'react';
import { FacetMenu } from '../FacetMenu';
import { BROWSE_STATE_OPTIONS } from './extensionFacets';
import { categoryIcon, contentIcon, languageIcon } from './facetIcons';
import type { useExtensionFilters } from './useExtensionFilters';

type Filters = ReturnType<typeof useExtensionFilters>;

export const ExtensionFilterMenus: React.FC<{ filters: Filters }> = ({ filters }) => (
  <>
    <FacetMenu
      label="State"
      allLabel="Any state"
      value={filters.status === 'installed' || filters.status === 'available' ? filters.status : 'all'}
      onChange={(value) => filters.setStatus(value === 'installed' || value === 'available' ? value : 'all')}
      options={BROWSE_STATE_OPTIONS.map((option) => ({ ...option }))}
    />
    <FacetMenu
      multiple
      label="Language"
      value={[...filters.languages]}
      onChange={(values) => filters.setLanguages(new Set(values))}
      options={filters.facets.languages.map((option) => ({ ...option, icon: languageIcon(option.value, 15) }))}
    />
    <FacetMenu
      multiple
      label="Category"
      value={[...filters.categories]}
      onChange={(values) => filters.setCategories(new Set(values))}
      options={filters.facets.categories.map((option) => ({ ...option, icon: categoryIcon(option.value) }))}
    />
    <FacetMenu
      multiple
      label="Content"
      value={[...filters.tags]}
      onChange={(values) => filters.setTags(new Set(values))}
      options={filters.facets.tags.map((option) => ({ ...option, icon: contentIcon(option.value) }))}
    />
  </>
);
