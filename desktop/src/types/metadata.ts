/**
 * Extended title metadata — the cast, crew, ratings and production facts a
 * media application shows, which the scraping corpus cannot supply.
 *
 * ## Why this is a separate record from `LoadResponse`
 *
 * `LoadResponse.actors` is `string[]`. That is upstream's shape and it is what
 * a `.cs3` provider can fill in, because a provider is a *site scraper*: it
 * knows the page it parsed and nothing else. A scraper for a file host has no
 * opinion about who directed the film, what Robert Downey Jr. looks like, which
 * character he played, or what IMDb's 900,000 voters thought. Widening
 * `LoadResponse` would therefore have added a dozen fields that ~every provider
 * in the corpus leaves undefined, and the page would look exactly as it does now.
 *
 * So this is a **second record, fetched separately and merged at the edge**:
 * the provider answers "what can I play", the catalogues answer "what is this".
 * Both keyed on the same title. That split is also what makes this enrichable
 * in the background — a detail page renders from the provider's answer
 * immediately and gains cast photos a second later, rather than waiting on four
 * third-party APIs before it draws anything.
 *
 * ## The constraint that shaped every source choice
 *
 * **The user must not have to obtain an API key.** `cs3/discovery.ts` settled
 * this for the home screen and the same reasoning applies here, more sharply:
 * a key embedded in a distributed GPL client is both a licence violation and a
 * key that gets revoked, at which point the feature dies for everyone at once.
 * That eliminates TMDB, Trakt, OMDb, Fanart and TheTVDB as *direct* sources —
 * which is most of what a search for "movie metadata API" returns.
 *
 * What survives is narrower and, for this specific brief, very nearly as good:
 * Wikidata carries the cast-with-characters that TMDB is usually reached for,
 * TVmaze carries it for television with real photographs, and AniList carries
 * characters *and* their voice actors for anime. See `electron/metadata/` for
 * what each was chosen to answer and what it cannot.
 *
 * ## This is a superset of PRD-41 §11, not a replacement for it
 *
 * PRD-41 specifies `MediaDetail` for the extension platform that does not exist
 * yet, where a provider *declares* this data. These types deliberately mirror
 * its names (`Person.role`/`department`/`job`, `Rating.scaleMin`/`scaleMax`) so
 * that when a provider can finally supply them there is one shape, not two.
 * Fields PRD-41 has that nothing keyless can fill are omitted rather than
 * carried empty.
 */

/**
 * Stable identities for one work, across the databases that know about it.
 *
 * The whole enrichment chain hangs off these: Wikidata is reached by matching
 * `imdb` against P345, TVmaze by `/lookup/shows?imdb=`, AniList by its own id.
 * A title with none of them cannot be enriched, which is the honest answer for
 * a scraped release name nothing recognises.
 */
export interface ExternalIds {
  /** `tt1375666`. The most broadly useful id there is; every source maps it. */
  imdb?: string;
  tmdb?: number;
  tvdb?: number;
  tvmaze?: number;
  anilist?: number;
  mal?: number;
  /** Wikidata entity id, `Q25188`. */
  wikidata?: string;
}

/** Which catalogue an individual fact came from. Shown, never inferred. */
export const MetadataSource = {
  Cinemeta: 'cinemeta',
  TvMaze: 'tvmaze',
  AniList: 'anilist',
  Wikidata: 'wikidata',
  Wikipedia: 'wikipedia',
  /**
   * YouTube's keyless oEmbed endpoint — what a trailer actually is.
   *
   * Not a catalogue of works, and it is never asked about a *title*: it is
   * asked what a video id it was handed is called and who published it. The
   * catalogues supply the ids; this supplies everything else about them.
   */
  YouTube: 'youtube',
  /** The extension or native provider that served the detail page itself. */
  Provider: 'provider',
} as const;
export type MetadataSource = (typeof MetadataSource)[keyof typeof MetadataSource];

/**
 * How someone is connected to the work.
 *
 * `voice` is separate from `cast` rather than a flag on it because the two
 * render differently and mean different things: a voice actor is billed against
 * a character they are not seen as, and for anime — where the same character
 * has a Japanese and an English voice — one character carries several.
 */
export const CreditRole = {
  Cast: 'cast',
  Voice: 'voice',
  Guest: 'guest',
  Crew: 'crew',
} as const;
export type CreditRole = (typeof CreditRole)[keyof typeof CreditRole];

/**
 * The crew department, normalised. TMDB's vocabulary, because it is the one the
 * rest of the world has standardised on and it maps cleanly from every source
 * here; `job` keeps whatever the source actually said.
 */
export const Department = {
  Directing: 'directing',
  Writing: 'writing',
  Production: 'production',
  Camera: 'camera',
  Editing: 'editing',
  Sound: 'sound',
  Art: 'art',
  Costume: 'costume',
  VisualEffects: 'visual_effects',
  Crew: 'crew',
} as const;
export type Department = (typeof Department)[keyof typeof Department];

/**
 * One person's credit on one title.
 *
 * The brief asked for "all the names with the original name", and that is two
 * distinct pairs, not one: the **performer** has a name and may have a native
 * spelling (雨宮天 beside Sora Amamiya), and so does the **character**. Both
 * pairs are carried, because collapsing either loses exactly the information
 * that makes a cast list useful for non-English content — which is most of what
 * this app's corpus actually serves.
 */
export interface CreditPerson {
  /** Display name, in the script the viewer's catalogue uses. */
  name: string;
  /** The name in the original language, where it differs from `name`. */
  originalName?: string;
  role: CreditRole;
  /** Cast and voice: who they play. */
  character?: string;
  /** The character's name in the original language. */
  characterOriginalName?: string;
  /** Crew: the normalised department, for grouping. */
  department?: Department;
  /** Crew: the job as the source stated it ("Director", "Screenplay"). */
  job?: string;
  /**
   * Billing order, ascending, where the source publishes one.
   *
   * Kept optional rather than defaulted, because a source with no ordering
   * (Wikidata returns a set, not a list) must not be silently interleaved into
   * the middle of one that has it — see `orderCredits` in `metadata/merge.ts`.
   */
  order?: number;
  /** Headshot. Absent far more often than not; the UI falls back to initials. */
  imageUrl?: string;
  /** Artwork of the character rather than the performer. Anime, mostly. */
  characterImageUrl?: string;
  /** A page about this person, for the viewer to read more. */
  profileUrl?: string;
  /** Series: separates a regular from a one-episode guest. */
  episodeCount?: number;
  /** Voice credits: the language this performance is in, BCP-47 where known. */
  voiceLanguage?: string;
  /** Which catalogues contributed to this credit. */
  sources: MetadataSource[];
}

/** What a rating measures. One source can publish several. */
export const RatingKind = {
  User: 'user',
  Critic: 'critic',
  Audience: 'audience',
} as const;
export type RatingKind = (typeof RatingKind)[keyof typeof RatingKind];

/**
 * Where the work is in its life, normalised.
 *
 * Three sources publish this and all three spell it differently — Cinemeta says
 * `"Ended"`, TVmaze says `"Running"`/`"Ended"`/`"To Be Determined"`, AniList
 * says `FINISHED`/`RELEASING`/`NOT_YET_RELEASED`/`CANCELLED`/`HIATUS`. Passing
 * whichever string arrived straight to the page would make one field read three
 * ways depending on which catalogue answered, which is exactly the
 * inconsistency this record exists to remove.
 *
 * `unknown` is deliberately absent: a status nobody published is `undefined`,
 * and the row is not drawn. A chip reading "Unknown" is worse than no chip.
 */
export const TitleStatus = {
  Upcoming: 'upcoming',
  Ongoing: 'ongoing',
  Ended: 'ended',
  Released: 'released',
  Cancelled: 'cancelled',
  Hiatus: 'hiatus',
} as const;
export type TitleStatus = (typeof TitleStatus)[keyof typeof TitleStatus];

/** One catalogue's description of the title, as plain text. */
export interface TitlePlot {
  source: MetadataSource;
  text: string;
}

/**
 * One published score, on its own scale.
 *
 * **Never normalised on the way in** (PRD-41 §11.5). IMDb is 0–10 to one
 * decimal, Rotten Tomatoes is a 0–100 percentage, AniList is 0–100, MyAnimeList
 * is 0–10 to two. Collapsing them at ingest renders "91%" as "9.1", which is
 * wrong in the particular way that makes a viewer distrust every other number
 * on the page. Store what was published; scale at read time, for sorting only.
 */
export interface TitleRating {
  source: MetadataSource | string;
  kind?: RatingKind;
  value: number;
  scaleMin: number;
  scaleMax: number;
  votes?: number;
  /** Where it came from, so the figure is checkable rather than asserted. */
  url?: string;
}

/**
 * A block of prose about the making of the title.
 *
 * This is the brief's "behind the scenes" and "trivia", and it is the one part
 * of this record that is *someone else's writing* rather than a fact. So it
 * carries its attribution structurally rather than by convention: Wikipedia is
 * CC BY-SA, which requires crediting the source and naming the licence, and an
 * attribution the UI can forget to render is one it will eventually forget to
 * render. Nothing constructs a `ProductionNote` without one.
 */
export interface ProductionNote {
  /** The section it came from — "Production", "Filming", "Reception". */
  heading: string;
  text: string;
  attribution: {
    source: MetadataSource | string;
    /** The exact page, deep-linked to the section where possible. */
    url: string;
    /** e.g. `CC BY-SA 4.0`. Named, not implied. */
    licence: string;
  };
}

/** A named organisation behind the title. */
export interface Organisation {
  name: string;
  /** Logo or wordmark, where the source has one. */
  imageUrl?: string;
  url?: string;
}

/**
 * What a promotional video *is*, in the vocabulary a viewer uses.
 *
 * Derived from the video's own title — see `electron/metadata/videoTitles.ts`
 * — because the keyless catalogues do not publish a type. Measured: Cinemeta's
 * `trailers[].type` is the literal string `"Trailer"` on every title checked,
 * including the teasers and the featurettes.
 *
 * The split that matters to the page is **trailer versus everything else**:
 * `trailer`, `teaser` and `promo` are what somebody means by "show me the
 * trailer", and the rest — a clip, a featurette, a making-of, an interview —
 * are worth having and are not what they asked for. `src/utils/videoGallery.ts`
 * is where that line is drawn.
 */
export const TitleVideoKind = {
  Trailer: 'trailer',
  Teaser: 'teaser',
  /** A TV spot, an announcement, a "first look" — promotional, not a trailer. */
  Promo: 'promo',
  Clip: 'clip',
  Featurette: 'featurette',
  BehindTheScenes: 'behind-the-scenes',
  Interview: 'interview',
  /** Recognised as a video and not as anything more specific. */
  Other: 'other',
} as const;
export type TitleVideoKind = (typeof TitleVideoKind)[keyof typeof TitleVideoKind];

/** A trailer or featurette, addressed so the UI can decide how to open it. */
export interface TitleVideo {
  /**
   * Stable identity — `youtube:<id>`.
   *
   * The dedupe key and the React key. Not the URL: Cinemeta publishes the same
   * video twice, once under `trailers` and once under `trailerStreams`, and a
   * provider may hand back a `youtu.be` short link for something a catalogue
   * gave as a `watch?v=`. Those are one video and must collapse to one card.
   */
  id: string;
  /** The video's own title, as its publisher wrote it. */
  title: string;
  url: string;
  kind: TitleVideoKind;
  /**
   * What the card's type chip says — "Official Trailer 3", "Behind the scenes".
   *
   * Separate from `kind` because `kind` is a closed set for grouping and this
   * is what a person reads. Measured on real titles: "Official Trailer 2",
   * "Official Final Trailer", "Trailer #3", "First Look" are four labels and
   * two kinds.
   */
  label: string;
  /** `youtube` where the URL is a YouTube watch page, else `web`. */
  host: 'youtube' | 'web';
  thumbnailUrl?: string;
  /**
   * Which season this promotes, where the title says so.
   *
   * "Stranger Things Season 1 Trailer 1" is a season trailer and belongs under
   * its own heading; the series trailer beside it does not. Absent means "the
   * work as a whole", which is the right answer for every film.
   */
  season?: number;
  /** "Trailer 2" → 2. Orders the gallery within one kind and season. */
  ordinal?: number;
  /** The channel that published it. */
  publisher?: string;
  /**
   * Published by the studio, network or distributor rather than by a fan or an
   * aggregator channel.
   *
   * Measured: Cinemeta hands back Warner Bros. and Netflix uploads beside
   * "Rotten Tomatoes TV" and a personal account. Both are real trailers; the
   * official one is the better first card, and saying which is which is more
   * honest than silently dropping the other.
   */
  official?: boolean;
  /**
   * Length, where anything knows it.
   *
   * **Nothing keyless publishes this cheaply.** oEmbed does not carry it, and
   * the YouTube watch page holds it at roughly byte 750,000 of a 1.3 MB
   * document — a megabyte per card to print "2:31". So it is filled
   * opportunistically from yt-dlp when a video is actually played, and the row
   * is simply omitted until then.
   */
  durationSeconds?: number;
  /** ISO date, on the same terms as `durationSeconds`. */
  publishedAt?: string;
  /** Which catalogues offered this video. */
  sources?: MetadataSource[];
}

/**
 * A trailer page, resolved to something this app's own player can open.
 *
 * ## Why a trailer is played by the ordinary player
 *
 * PRD-45 asks for fullscreen, seek, volume, playback speed, subtitles and a
 * mini/picture-in-picture mode, and to "reuse the application's media player
 * where possible". `VideoPlayer` already is all of that, and it takes a plain
 * `PlaybackRequest` — a stream URL, a title, a subtitle list. Every richer prop
 * it has (watch progress, the series context, the source session) is optional,
 * so a trailer handed over with none of them draws a clean player, records no
 * watch progress and offers no source list, without a line of it changing.
 *
 * Building a second player would have meant a second copy of the compatibility
 * engine's routing, the failure overlay, the keyboard map and the floating
 * modes — and the repository's own history says the second copy is the one
 * that goes wrong.
 *
 * ## `streamUrl` is already proxied
 *
 * The extractor negotiates headers a `<video>` element cannot send. The URL
 * here is `http://127.0.0.1:…` with those applied, and the renderer still hands
 * it to `media:prepare` — which returns a loopback address untouched, so the
 * invariant that nothing plays an unclassified URL is kept rather than
 * side-stepped.
 */
export interface PromoResolution {
  ok: boolean;
  error?: string;
  /** yt-dlp is not installed. The UI offers the install rather than an error. */
  needsComponents?: boolean;
  streamUrl?: string;
  /** Transcoder session token, for closing the conversion process when left. */
  sessionId?: string;
  /** The video's own title, which is what the player's header should say. */
  title?: string;
  /** Free from the same reply, and the only cheap source of it. */
  durationSeconds?: number;
  publishedAt?: string;
  /** Author-supplied WebVTT only; never machine captions. */
  subtitles?: Array<{ name: string; url: string }>;
  isM3u8?: boolean;
  isDash?: boolean;
  /** The original language, for a playlist that also lists dubs. */
  audioLanguage?: string;
}

/**
 * Whether one source answered, and why it did not.
 *
 * Reported rather than swallowed, for the reason `explainMissingProvider`
 * exists: "we found no cast for this film" and "Wikidata was unreachable" are
 * different sentences and only one of them is worth the viewer's attention. A
 * source that legitimately has nothing (Wikidata has no entry for a 2024 direct-
 * to-web release) is `empty`, which is not a failure — the same distinction
 * `providerAnalytics` draws for exactly the same reason.
 */
export interface MetadataSourceOutcome {
  source: MetadataSource;
  status: 'ok' | 'empty' | 'failed' | 'skipped';
  /** Why, for `failed` and `skipped`. Rendered in diagnostics, not on the page. */
  reason?: string;
  /** How long it took, so a slow source is identifiable rather than suspected. */
  ms?: number;
}

/**
 * Everything the catalogues know about one title, merged.
 *
 * Every field is optional because every field has a source that may be down,
 * and a page that renders half of this is worth far more than one that waits
 * for all of it.
 */
export interface ExtendedMetadata {
  /** The address this was fetched for, echoed so a late reply can be placed. */
  url: string;
  ids: ExternalIds;

  /** The title in its original language, where it differs from the display one. */
  originalTitle?: string;
  /** BCP-47 of `originalTitle`. */
  originalLanguage?: string;
  /** Other names the work is known by — release names match these. */
  alternateTitles?: string[];

  /**
   * The catalogue's tagline.
   *
   * Carried because PRD-45 asks for it and because a provider that scrapes a
   * site sometimes has one. **Nothing keyless publishes it**: it is absent from
   * Cinemeta, TVmaze and AniList, and Wikidata's `P6338` is unset on every film
   * checked. So this is filled from the provider or not at all, and the page
   * simply omits the line — which is the honest outcome, and better than
   * synthesising one out of the first sentence of the plot.
   */
  tagline?: string;
  /** The first catalogue plot — the floor under a page whose provider sent none. */
  plot?: string;
  /**
   * Every distinct catalogue description, in precedence order
   * (`electron/metadata/plots.ts`). Offered beside the provider's own text,
   * never in place of it.
   */
  plots?: TitlePlot[];

  /**
   * Cover art, when the *provider* had none.
   *
   * Never used in preference to the provider's own poster: a scraper that
   * returned artwork returned artwork for the release the viewer is about to
   * watch, and replacing it with a catalogue's canonical poster would silently
   * change what the page is about for dubbed and regional cuts. This is the
   * floor under a page that would otherwise draw a grey rectangle.
   */
  posterUrl?: string;

  /**
   * Genres, in a vocabulary a reader recognises.
   *
   * Cinemeta's and TVmaze's are already that (`Action`, `Crime`). Wikidata's
   * are not — `P136` answers "action film" and "drama television series", which
   * is a taxonomy rather than a label — so those stay in {@link keywords} and
   * never reach this field. Measured on Dune: Part Two and Breaking Bad.
   */
  genres?: string[];

  /** Where the work is in its life. See {@link TitleStatus}. */
  status?: TitleStatus;
  /** Series: how many seasons the catalogue lists. */
  seasonCount?: number;
  /** Series: how many episodes across every season. */
  episodeCount?: number;

  /**
   * The debut the brief asked for: full ISO date, not just the year.
   *
   * Distinct from `LoadResponse.year` on purpose — "2008" and
   * "2008-05-02" answer different questions, and the second is the one a
   * viewer means by "when did this come out".
   */
  releaseDate?: string;
  endDate?: string;

  runtimeMinutes?: number;
  /** ISO 3166-1 alpha-2, where the source publishes codes. */
  countries?: string[];
  /** BCP-47 language codes of the original audio. */
  spokenLanguages?: string[];

  ratings?: TitleRating[];
  /** Per-country age rating, as published ("US: PG-13"). */
  certifications?: { country: string; rating: string }[];

  /** Cast, voice and crew in one list; `role` separates them. */
  people?: CreditPerson[];

  studios?: Organisation[];
  networks?: Organisation[];
  /** As published, in the currency `currency` names. */
  budget?: number;
  revenue?: number;
  currency?: string;

  /** Awards, as the source phrases them. Free text; nobody publishes this well. */
  awards?: string[];
  /** Keywords/themes — TMDB-style, distinct from genre. */
  keywords?: string[];

  /** "Behind the scenes": production prose, attributed. */
  production?: ProductionNote[];
  /** Free-standing facts, attributed the same way. */
  trivia?: ProductionNote[];

  videos?: TitleVideo[];
  /** Wide artwork for the page header, where a source has one. */
  backdropUrl?: string;
  logoUrl?: string;

  /** Per-source result, including the ones that answered nothing. */
  outcomes: MetadataSourceOutcome[];
  /** Epoch millis this record was assembled. */
  fetchedAt: number;
  /**
   * True while more sources are still being asked.
   *
   * The point of the whole design: a partial record is delivered as soon as the
   * first source answers, and the UI renders it rather than a spinner.
   */
  partial?: boolean;

  /** The film series this title belongs to, in release order (Wikidata P179). */
  franchise?: Franchise;
}

/** One work in a franchise, addressed by IMDb id so it opens like any catalogue item. */
export interface FranchiseEntry {
  imdbId: string;
  title: string;
  year?: number;
  /** The series ordinal Wikidata states (P1545), when it states one. */
  ordinal?: number;
  /** This is the page being viewed. */
  current: boolean;
}

export interface Franchise {
  name: string;
  entries: FranchiseEntry[];
}

/** Convenience shape for the UI's crew row; computed, never stored. */
export interface CrewSummary {
  directors: CreditPerson[];
  writers: CreditPerson[];
  producers: CreditPerson[];
  composers: CreditPerson[];
  cinematographers: CreditPerson[];
}
