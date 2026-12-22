import type { SearchResponse } from './api.ts';

export type LiveKind = 'tv' | 'radio';

export interface LiveProgramme {
  title: string;
  /** Milliseconds since 1970. */
  start: number;
  stop: number;
}

/** A channel or station: a card like any other, with what it is browsed by. */
export interface LiveChannel extends SearchResponse {
  /** ISO 3166 two letters, or empty; `INT` for one that belongs to no country. */
  country: string;
  /** What it broadcasts in, in words; empty when the list does not say. */
  language: string;
  categories: string[];
  /** What is on now and the few after it, when the playlist names a guide. */
  programmes?: LiveProgramme[];
}

export interface LiveQuery {
  kind: LiveKind;
  text?: string;
  /** Empty for every country; absent for the viewer's own. */
  country?: string;
  language?: string;
  category?: string;
  /** One source's list; empty for every source. */
  source?: string;
  /** How many to answer; asking for more is asking again with a higher limit. */
  limit: number;
}

export interface LiveOption {
  value: string;
  count: number;
}

export interface LivePage {
  channels: LiveChannel[];
  total: number;
  /** `total` is a limit the list was asked with, not all there is. */
  mostPlayed?: boolean;
  /** The country answered for, once the viewer's own has been worked out. */
  country: string;
  countries: LiveOption[];
  languages: LiveOption[];
  categories: LiveOption[];
  /** A programme guide or a source is still being read; asking again later brings it. */
  pending?: boolean;
  /** The source answered for, and the ones to choose from when there are several. */
  source?: string;
  sources?: Array<{ id: string; name: string }>;
}

/** What an address or a file turned out to be. */
export interface LiveAdded {
  playlist?: { id: string; name: string };
  channel?: LiveChannel;
}

/** Stations come from one directory; everything else on the live screens is television. */
export const isRadioAddress = (url: string): boolean => url.startsWith('cs3native://radio-browser/');
