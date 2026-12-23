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
  /** The extension's platform or the viewer's playlist it comes from; absent for the open lists. */
  from?: string;
  /** The heading its extension lists it under, as written there. */
  group?: string;
  /** What is on now and the few after it, when the playlist names a guide. */
  programmes?: LiveProgramme[];
}

/** Within one filter any choice matches; between filters all must. Empty is no filter. */
export interface LiveFilters {
  countries: string[];
  languages: string[];
  categories: string[];
  sources: string[];
}

export interface LiveQuery extends Partial<LiveFilters> {
  kind: LiveKind;
  /** Words of a name, or of the platform or heading a channel is listed under. */
  text?: string;
  /** Absent for the viewer's region; empty for every country. */
  countries?: string[];
  offset?: number;
  limit: number;
  /** The list to cut this page from, so that pages asked for one after another fit together. */
  revision?: string;
}

export interface LiveOption {
  value: string;
  count: number;
}

/** Who made a list: an open directory, the viewer, or an extension they installed. */
export type LiveOrigin = 'open' | 'yours' | 'extension';

export interface LiveSourceOption extends LiveOption {
  name: string;
  origin: LiveOrigin;
}

export interface LivePage {
  channels: LiveChannel[];
  offset: number;
  /** How many there are, or were found so far when `more`. */
  total: number;
  /** There are more than `total`; a directory that is asked does not say how many. */
  more?: boolean;
  /** Names the list this page was cut from. Another one means the list has changed. */
  revision: string;
  /** The countries answered for. */
  countries: string[];
  /** The ones the viewer's region stands for, to go back to. */
  region: string[];
  /** What each filter offers, counted with the other filters and without itself. */
  options: {
    countries: LiveOption[];
    languages: LiveOption[];
    categories: LiveOption[];
    sources: LiveSourceOption[];
  };
  /** A programme guide or a source is still being read; asking again later brings it. */
  pending?: boolean;
  /** Sources that could not be read just now. */
  failed?: string[];
}

/** What an address or a file turned out to be. */
export interface LiveAdded {
  playlist?: { id: string; name: string };
  channel?: LiveChannel;
}

/** Stations come from one directory; everything else on the live screens is television. */
export const isRadioAddress = (url: string): boolean => url.startsWith('cs3native://radio-browser/');
