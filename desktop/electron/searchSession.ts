import { DEFAULT_PROVIDER_LIMIT, PROVIDER_BATCH_OPTIONS, PROVIDERS_WITHOUT_A_MATCH, TvType, type SearchOptions, type SearchResponse } from '../src/types/api.ts';
import type { CinemetaProvider } from './cinemeta';
import type { MetadataProvider } from './metadataProvider';
import type { PluginManager, ProviderSearchOutcome } from './pluginManager';
import type { IndexerRegistry } from './torrent/indexerRegistry';
import type { NativeProviderRegistry } from './cs3/nativeProviderRegistry.ts';
import { looksLikeWebPage } from './ytdlpSources.ts';
import { matchesExact, mergeSearchResults, restrictToExact, withAmbiguity } from './searchMerge.ts';
import { isRelevant } from '../src/utils/resultGroups.ts';
import { currentProfileId } from './profiles/profileContext.ts';
import { isPrivateSession } from './cs3/privacyMode.ts';
import { discoveryBudget, walkDiscovery } from './cs3/discoveryWalk.ts';
import { applySearchOrder } from './cs3/searchOrder.ts';
import { orderByViewerTier, type TierInput } from './cs3/community/viewerStanding.ts';
import {
  GLOBAL_SCOPE_REPORT,
  SearchScopeStore,
  type ScopeResolution,
  type SearchScopeReport,
} from './searchScope.ts';
import { describeError } from '../src/utils/errors.ts';
import { classifyFailure } from './cs3/failureTaxonomy.ts';
import type { PriorityLease, WorkPriorityCoordinator } from './cs3/workPriority.ts';

/**
 * One "the user pressed search" interaction, from first keystroke to done.
 *
 * Push-shaped, like `playback:*` and for the same reason: the interesting part
 * of a search is what happens *during* it. A search across fifteen extension
 * providers is fifteen independent scrapes of third-party sites, and the slowest
 * routinely takes half a minute — so a request/response search spends that whole
 * time showing a spinner over results it already has. Here the session returns a
 * snapshot immediately and emits a new one every time a source answers, which
 * makes the wait navigable rather than merely long.
 *
 * Three consequences worth stating, because they are the point:
 *
 *  - **Results appear as they land.** The first provider to answer is on screen
 *    in a second or two, and the user can open it while the rest are still
 *    running.
 *  - **A source that fails is named.** Per-source outcomes mean "0 results"
 *    never has to stand in for "every provider timed out".
 *  - **The search can be abandoned.** Once the viewer has found what they came
 *    for, the remaining scrapes are pure waste; cancelling stops dispatching and
 *    drops replies already in flight.
 */

/** How the source that produced a row reaches content. */
export type SearchSourceKind = 'provider' | 'catalogue' | 'indexer';

export interface SearchSourceOutcome {
  /** Provider name, indexer id, or catalogue id — the source's stable identity. */
  id: string;
  name: string;
  kind: SearchSourceKind;
  /**
   * `unsupported` is not a failure and is deliberately its own state.
   *
   * A catalogue-only provider — Disney, Marvel, Pixar and Star Wars in the
   * measured case — answers "does not implement that operation" to every search
   * it will ever be given. Counting those as failures put "4 failed" on a
   * search that worked and four sentences of noise in the copied report, and
   * ranked four correctly-working providers down once per query.
   */
  state: 'pending' | 'ok' | 'failed' | 'unsupported';
  /** Rows this source contributed, before merging. */
  count: number;
  cached?: boolean;
  latencyMs?: number;
  error?: string;
}

export interface SearchSnapshot {
  id: string;
  query: string;
  /** Merged and deduplicated, and re-merged on every arrival. See `snapshot()`. */
  results: SearchResponse[];
  /** Sources that have answered, out of `total`. */
  settled: number;
  total: number;
  /** Only providers still available for a continuation, excluding catalogues and indexers. */
  remainingProviders?: number;
  /** The source that most recently answered, for the progress line. */
  lastSource?: string;
  outcomes: SearchSourceOutcome[];
  scope: SearchScopeReport;
  done: boolean;
  cancelled: boolean;
  /** Present once done with nothing to show; explains why. */
  emptyReason?: string;
  /**
   * Stopped by the app, not the viewer: newer searches needed the room
   * (`MAX_RUNNING_SEARCHES`). Resume carries on from where it stopped.
   */
  stoppedForRoom?: boolean;
}

interface SessionDependencies {
  plugins: PluginManager;
  registry: IndexerRegistry;
  cinemeta: CinemetaProvider;
  metadata: MetadataProvider;
  scope: SearchScopeStore;
  initialLimit?: () => number | 'all';
  /**
   * The built-in providers, searched alongside the extension ones.
   *
   * Deliberately merged into the same `providers` dimension rather than given a
   * third axis. A native provider and an extension provider are the same thing
   * to everyone downstream — both are a named source that answers a title
   * search, both are scoped by name, both are enabled or disabled by name — and
   * a separate axis would mean `SearchScope`, the picker, the report and every
   * consumer of `missingProviders` each learning a distinction that buys
   * nothing. What differs is only *who to ask*, which is one partition in
   * {@link SearchSession.runProvider}.
   */
  natives: NativeProviderRegistry;
  /** Called with every snapshot, including the terminal one. */
  notify: (snapshot: SearchSnapshot) => void;
  /** Lets the content service keep its `cs3ext://` alternate-route memory warm. */
  onResults: (results: SearchResponse[]) => void;
  /**
   * Extension providers that have answered "does not implement that operation"
   * to a search in this launch — catalogue-only ones (Disney, Marvel, Pixar,
   * Star Wars, IPTV lists). Measured 2026-10-14: each was asked, and logged
   * failing, ~17 times in one day. They are reported `unsupported` without the
   * JVM round trip. Per launch, never persisted: an update may add search.
   */
  searchUnsupported?: Map<string, string>;
  /**
   * True while this search is the one the viewer is looking at. Its provider
   * requests go to the front of the shared queue, ahead of searches still
   * running in the Searches window.
   */
  isForeground?: (id: string) => boolean;
  /**
   * The viewer's thumbs tier for a provider (`cs3/community/viewerStanding.ts`).
   * Extensions get it through `rankForSearch`; the built-in providers, which
   * the walk interleaves on their own, get it here.
   */
  viewerTier?: (provider: string) => TierInput | undefined;
  /** Shared foreground/background priority coordinator so background updates yield to active searches. */
  priority?: WorkPriorityCoordinator;
}

interface SearchAnswer {
  outcome: SearchSourceOutcome;
  rows: SearchResponse[];
  revision: string;
  at: number;
}

// Reuse only completed answers from the retained sessions. A repetition must
// not extend an answer's lifetime or turn a transient error into a long miss.
function fresh(answer: SearchAnswer): boolean {
  const minutes = answer.outcome.state === 'failed' ? 1 : answer.rows.length ? 30 : 10;
  return Date.now() - answer.at < minutes * 60_000;
}

/** Free-text title search against indexers caps out well below source discovery. */
const INDEXER_TITLE_LIMIT = 40;

/**
 * Finished sessions kept around so a late `cancel` is a no-op, not an error,
 * and so a search waiting in the Searches window can still be continued.
 */
const RETAINED_SESSIONS = 16;

/**
 * How many searches run at once (concurrent search sessions, Dec 19).
 *
 * They share one pool of provider requests (`ProviderSearchQueue`, sized by
 * the provider concurrency setting), so this bounds the work queued behind
 * it rather than the load on any site. Starting one more stops the oldest
 * running search that is not on screen; it keeps its results and can resume.
 */
export const MAX_RUNNING_SEARCHES = 4;
const AUTOMATIC_SEARCH_MS = 45_000;

/**
 * Maximum frequency of search update pushes to the renderer and subscribers.
 * 150ms bounds updates to ~6.7 per second instead of hundreds per second
 * during rapid provider completions, eliminating quadratic IPC and merge churn.
 */
const EMIT_COALESCE_MS = 150;

export class SearchSession {
  public readonly id: string;
  public readonly query: string;

  private deps: SessionDependencies;
  private options: SearchOptions;
  private controller = new AbortController();

  private outcomes = new Map<string, SearchSourceOutcome>();
  private answers = new Map<string, SearchAnswer>();
  private previous?: Map<string, SearchAnswer>;
  private readonly profile = currentProfileId();
  private readonly privateSession = isPrivateSession();
  private readonly adult: boolean;
  private readonly natives = new Set<string>();
  private providerCount = 0;
  private targetCount = 0;
  private matchingProviders = 0;
  private exactFound = false;
  /** Every row every source produced, merged fresh on each snapshot. */
  private collected: SearchResponse[] = [];
  private lastSource: string | undefined;
  private scopeReport: SearchScopeReport = GLOBAL_SCOPE_REPORT;
  private finished = false;
  private cancelled = false;
  private stoppedForRoom = false;
  private emptyReason: string | undefined;
  private emitTimer: NodeJS.Timeout | null = null;
  private emittedCollectedCount = 0;
  /** Providers this search may ask, in the order the walk asks them. */
  private walkOrder: string[] = [];
  /** Providers asked, or promised, by the main walk or a widening. */
  private scheduled = new Set<string>();
  /** Widenings asked for while the search runs; the search ends after them. */
  private extraWalks: Promise<void>[] = [];
  private walkInitial = 0;
  /** How many providers the main walk still has to ask. */
  private walkOwed = 0;
  /** The viewer asked for more: nothing automatic cuts this search short now. */
  private widened = false;
  private priorityLease: PriorityLease | null = null;

  constructor(id: string, query: string, options: SearchOptions, deps: SessionDependencies, previous?: SearchSession) {
    this.id = id;
    this.query = query;
    this.options = options.extend && previous
      ? { exact: previous.options.exact, providers: previous.options.providers, extend: options.extend }
      : options;
    this.deps = deps;
    this.adult = deps.plugins.adultContentAllowed();
    this.previous = previous?.answers;
    if (options.extend?.count === 'resume') this.targetCount = previous?.targetCount ?? 0;
  }

  public get belongsToViewer(): boolean {
    return this.profile === currentProfileId()
      && this.adult === this.deps.plugins.adultContentAllowed()
      && this.privateSession === isPrivateSession();
  }

  public canReuse(query: string, explicit: boolean): boolean {
    return this.finished && this.query === query && this.belongsToViewer && (!this.privateSession || explicit);
  }

  public providerResult(name: string): SearchResponse[] | undefined {
    const answer = this.answers.get(`provider:${name}`);
    if (!answer || this.natives.has(name) || answer.outcome.state !== 'ok' || !fresh(answer)) return;
    if (answer.revision === this.revision(name)) return answer.rows;
  }

  // --- lifecycle -----------------------------------------------------------

  /**
   * Send the id before any replies. In particular, a cache-only search can
   * otherwise emit its terminal snapshot before the IPC response is delivered.
   */
  public begin(): SearchSnapshot {
    setImmediate(() => { if (!this.cancelled) void this.run(); });
    return this.snapshot();
  }

  public syncForegroundPriority(): void {
    if (this.finished || this.cancelled) {
      this.releasePriorityLease();
      return;
    }
    const isFront = this.deps.isForeground ? this.deps.isForeground(this.id) : true;
    if (isFront) {
      if (!this.priorityLease && this.deps.priority) {
        this.priorityLease = this.deps.priority.enter('foreground-search', this.query);
      }
    } else {
      this.releasePriorityLease();
    }
  }

  private releasePriorityLease(): void {
    this.priorityLease?.release();
    this.priorityLease = null;
  }

  public cancel(reason?: 'room'): SearchSnapshot {
    if (!this.finished) {
      this.cancelled = true;
      this.stoppedForRoom = reason === 'room';
      this.finished = true;
      this.releasePriorityLease();
      this.controller.abort();
      // Sources still in flight stay `pending`: they were neither asked to stop
      // nor given a chance to answer, and calling that a failure would blame the
      // provider for the user's decision.
      this.emit(true);
    }
    return this.snapshot();
  }

  public get isFinished(): boolean {
    return this.finished;
  }

  // --- execution -----------------------------------------------------------

  private async run(): Promise<void> {
    this.syncForegroundPriority();
    try {
      // Nothing to ask. Providers answer an empty query with either everything
      // or an error, and neither is what an empty search box meant.
      if (!this.query) return;

      // A pasted magnet is directly playable — surface it as its own result
      // rather than sending it to a catalogue search that cannot understand it.
      if (this.query.startsWith('magnet:')) {
        this.record('magnet', 'Magnet link', 'indexer', magnetRow(this.query));
        return;
      }

      /**
       * A pasted page URL is the same case, one lane along.
       *
       * Providers are asked about *titles*; handed a URL they either search for
       * it as free text and return nothing, or match something unrelated. So the
       * address becomes its own row, and opening it resolves through yt-dlp in
       * `ContentService.discover` — which is the entry point that lane has
       * lacked since it was written.
       *
       * The page is deliberately **not** resolved here. Typing in the search box
       * is not consent to fetch a page, and a search that spawns a process per
       * keystroke would be its own bug; the row is free, and pressing it is the
       * decision.
       */
      if (looksLikeWebPage(this.query)) {
        this.record('web-page', 'Web page', 'indexer', webPageRow(this.query));
        return;
      }

      const joinUntil = Date.now() + AUTOMATIC_SEARCH_MS;
      const extensions = await this.deps.plugins.listEnabledProviders();
      if (this.cancelled) return;
      for (const name of this.deps.natives.enabledProviderNames()) this.natives.add(name);
      const enabledProviders = [...new Set([...extensions, ...this.natives])];
      const enabledIndexers = this.deps.registry
        .getConfigs()
        .filter((config) => config.enabled)
        .map((config) => config.id);

      /**
       * A per-search override beats the stored scope, and does not replace it.
       *
       * The OTT platform pages bind their search box to the providers behind
       * that platform. That binding belongs to the page — leaving it must not
       * leave the app scoped — so it arrives on the request rather than through
       * `SearchScopeStore.set`.
       */
      const inScope = (names: string[]) =>
        this.options.providers
          ? SearchScopeStore.override(names, this.options.providers)
          : this.deps.scope.resolveProviders(names);
      const providerScope = inScope(enabledProviders);
      const indexerScope = this.options.providers
        ? SearchScopeStore.override(enabledIndexers, [])
        : this.deps.scope.resolveIndexers(enabledIndexers);
      this.scopeReport = this.deps.scope.report(
        providerScope,
        indexerScope,
        (name) => this.deps.plugins.isSourceExcluded(name) || this.deps.natives.isTurnedOff(name)
      );

      const plan = this.plan(providerScope, indexerScope, enabledProviders);
      this.providerCount = plan.providers.length;
      this.reuse(plan.providers, plan.sources);
      for (const source of plan.sources) {
        const key = `${source.kind}:${source.id}`;
        if (!this.outcomes.has(key)) this.outcomes.set(key, source);
      }

      await Promise.all([
        this.walkProviders(plan.providers),
        this.runIndexers(plan.indexers.filter((id) => !this.answers.has(`indexer:${id}`))),
        this.runCatalogues(plan.catalogues),
      ]);
      // A widening asked for mid-search is part of this search: it finishes
      // when they do. Checked again after each, since one may start another.
      const planned = (names: string[]) => this.plan(inScope(names), indexerScope, names).providers;
      do {
        while (this.extraWalks.length) await this.extraWalks.shift();
      } while (await this.joinLoaded(planned, joinUntil));
    } catch (error) {
      // A failure here is the orchestration failing, not a source: it still has
      // to reach the user as a terminal snapshot rather than a silent stall.
      this.emptyReason = describeError(error);
    } finally {
      this.releasePriorityLease();
      if (!this.cancelled) {
        this.finished = true;
        if (this.snapshotResults().length === 0) {
          this.emptyReason ??= this.explainEmpty();
        }
        this.emit(true);
      }
    }
  }

  /**
   * Decides which sources this search asks, which is the whole scope contract.
   *
   * Selecting a source is a strict filter, not a preference:
   *
   *  - **Nothing selected** is a global search — any enabled provider, plus
   *    the metadata catalogues that give a title its IMDb id.
   *  - **Providers selected** asks only those, and no catalogues. Adding
   *    catalogue rows to a scoped search would put back the very sources the
   *    user just excluded, under a different name.
   *  - **Indexers selected** title-searches those indexers. Indexers normally
   *    answer at source-discovery time rather than here, so without this a scope
   *    of "just this torrent site" had nothing to ask and returned an empty page.
   */
  private plan(
    providerScope: ScopeResolution,
    indexerScope: ScopeResolution,
    enabledProviders: string[]
  ): {
    providers: string[];
    indexers: string[];
    catalogues: boolean;
    sources: SearchSourceOutcome[];
  } {
    const active = providerScope.narrowed || indexerScope.narrowed;

    const providers = providerScope.narrowed
      ? providerScope.allowed
      : active
        ? []
        : enabledProviders;
    const indexers = indexerScope.narrowed ? indexerScope.allowed : [];
    const catalogues = !active;

    const indexerNames = new Map(this.deps.registry.getConfigs().map((c) => [c.id, c.name]));
    const sources: SearchSourceOutcome[] = [
      ...indexers.map((id) => pending(id, indexerNames.get(id) ?? id, 'indexer')),
      ...(catalogues
        ? [pending('cinemeta', 'Cinemeta', 'catalogue'), pending('metadata', 'TVmaze + AniList', 'catalogue')]
        : []),
    ];

    return { providers: [...new Set(providers)], indexers, catalogues, sources };
  }

  private revision(name: string): string {
    return this.natives.has(name) ? this.deps.natives.searchRevision : this.deps.plugins.providerRevision(name);
  }

  private reuse(names: string[], sources: SearchSourceOutcome[]): void {
    if (!this.previous) return;
    const allowed = new Set(sources.map((s) => `${s.kind}:${s.id}`));
    for (const name of names) allowed.add(`provider:${name}`);
    for (const [key, answer] of this.previous) {
      if (!allowed.has(key)) continue;
      const { outcome } = answer;
      if (outcome.kind === 'provider' && this.revision(outcome.id) !== answer.revision) continue;
      if (this.options.extend?.count === 'retry' && outcome.state === 'failed') continue;
      if (!this.options.extend && !fresh(answer)) continue;
      this.accept(key, { ...answer, outcome: { ...outcome, cached: true } });
    }
  }

  private async walkProviders(names: string[]): Promise<void> {
    const { plugins, searchUnsupported } = this.deps;
    const requested = this.options.extend?.count;
    const configured = this.deps.initialLimit?.() ?? DEFAULT_PROVIDER_LIMIT;
    const automatic = !requested && configured !== 'all';
    const { initial } = discoveryBudget(names.length, plugins.searchConcurrency());
    let covered = 0;
    const candidates = names.filter((name) => {
      const key = `provider:${name}`;
      const answer = this.answers.get(key);
      if (answer) {
        if (answer.outcome.state !== 'unsupported') covered++;
        return false;
      }
      if (requested === 'retry') return this.previous?.get(key)?.outcome.state === 'failed';
      if (!searchUnsupported?.has(name) || searchUnsupported.get(name) !== this.revision(name)) return true;
      this.record(name, name, 'provider', [], { error: 'This provider does not implement search.' });
      return false;
    });
    this.previous = undefined;

    let limit = candidates.length;
    if (typeof requested === 'number') limit = requested;
    else if (requested === 'scroll') limit = initial * 2;
    else if (requested === 'resume') limit = Math.max(1, (this.targetCount || (configured === 'all' ? names.length : configured)) - covered);
    else if (!requested && configured !== 'all') limit = configured - covered;
    this.targetCount = covered + Math.min(limit, candidates.length);
    if ((automatic && this.foundEnough()) || limit <= 0 || candidates.length === 0) {
      this.emit(true);
      return;
    }

    const extensions = candidates.filter((name) => !this.natives.has(name));
    const ranked = applySearchOrder(extensions, (list) => plugins.rankForSearch(list));
    // Reserve room for built-in and personal servers even on a large install,
    // but not for one the viewer's thumbs penalised: it waits at the end.
    const tierOf = (name: string) => this.deps.viewerTier?.(name);
    const byTier = orderByViewerTier(candidates.filter((name) => this.natives.has(name)), tierOf);
    const natives = byTier.filter((name) => tierOf(name)?.tier !== 'penalised');
    const penalisedNatives = byTier.filter((name) => tierOf(name)?.tier === 'penalised');
    const order: string[] = [];
    let native = 0;
    for (const name of ranked) {
      order.push(name);
      if (order.length % initial === initial - 1 && native < natives.length) order.push(natives[native++]);
    }
    order.push(...natives.slice(native), ...penalisedNatives);
    this.walkOrder = order;
    this.walkInitial = initial;
    this.walkOwed = Math.min(limit, order.length);
    await walkDiscovery({
      names: order,
      // All of these, also once one has the title: the others may have a better
      // copy. Only when none has it does the search go on by itself.
      first: limit,
      maximum: automatic ? Math.max(limit, PROVIDERS_WITHOUT_A_MATCH - covered) : limit,
      lanes: plugins.searchConcurrency(),
      budgetMs: AUTOMATIC_SEARCH_MS,
      now: Date.now,
      enough: () => this.widened || this.foundEnough(),
      signal: this.controller.signal,
      ask: (name) => {
        if (this.walkOwed > 0) this.walkOwed--;
        else if (!this.scheduled.has(name)) this.targetCount++;
        return this.ask(name);
      },
    });
  }

  /**
   * Takes in extensions that finished loading since this search began, waiting
   * for the next one when there is none. On a first run they load behind the
   * app, and a search that asked only the few that were ready would have to be
   * repeated by hand. Ends like any automatic search: at its number of
   * providers, its answer, or its time. False when there is nothing to add.
   */
  private async joinLoaded(planned: (names: string[]) => string[], until: number): Promise<boolean> {
    const { plugins } = this.deps;
    const configured = this.deps.initialLimit?.() ?? DEFAULT_PROVIDER_LIMIT;
    while (!this.cancelled && !this.options.extend && Date.now() < until) {
      const asked = [...this.outcomes.values()].filter((o) => o.kind === 'provider' && o.state !== 'unsupported').length;
      const room = configured === 'all' ? Infinity
        : this.foundEnough() ? 0 : Math.max(configured, PROVIDERS_WITHOUT_A_MATCH) - asked;
      if (room <= 0) return false;

      const known = new Set(this.walkOrder);
      const fresh = planned(await plugins.listEnabledProviders())
        .filter((name) => !known.has(name) && !this.outcomes.has(`provider:${name}`));
      if (fresh.length > 0) {
        this.walkOrder.push(...plugins.rankForSearch(fresh));
        this.providerCount += fresh.length;
        this.targetCount += Math.min(room, fresh.length);
        this.walkInitial = discoveryBudget(this.providerCount, plugins.searchConcurrency()).initial;
        this.startExtraWalk(room);
        return true;
      }
      if (!(await plugins.whenMoreProviders?.(until - Date.now(), this.controller.signal))) return false;
    }
    return false;
  }

  private foundEnough(): boolean {
    return this.exactFound || this.matchingProviders >= 2;
  }

  private firstAsked = false;

  private async ask(name: string): Promise<void> {
    // A widening may already have taken it.
    if (this.scheduled.has(name)) return;
    this.scheduled.add(name);
    this.outcomes.set(`provider:${name}`, pending(name, name, 'provider'));
    this.emit(!this.firstAsked);
    this.firstAsked = true;
    await this.runProvider(name);
  }

  /**
   * Asks more providers while this search is still running (dpn, Dec 18).
   *
   * Before, "Search more providers" waited for the search to end, then started
   * a new one. Now the extra providers join the same search, in the order the
   * walk would have reached them, sharing the same lanes. Nothing already
   * asked or in flight is asked again, and once the viewer asks for more, the
   * early stop and time budget of an automatic search no longer cut it short.
   */
  public widen(count: number | 'all' | 'scroll'): SearchSnapshot {
    if (this.finished || !this.walkOrder.length) return this.snapshot();
    const unasked = this.unasked().length - this.walkOwed;
    const take = Math.min(unasked, count === 'all' ? unasked : count === 'scroll' ? this.walkInitial * 2 : count);
    if (take <= 0) return this.snapshot();
    this.widened = true;
    this.targetCount += take;
    this.startExtraWalk(take);
    return this.snapshot();
  }

  private unasked(): string[] {
    return this.walkOrder.filter((name) => !this.scheduled.has(name) && !this.answers.has(`provider:${name}`));
  }

  private startExtraWalk(count: number): void {
    const chosen = this.unasked().slice(this.walkOwed, this.walkOwed + count);
    if (!chosen.length) return;
    // Claimed now, so a second widening before this one starts picks others.
    for (const name of chosen) this.scheduled.add(name);
    // Started on the next tick: the first batch emits, and a listener that
    // widens from inside that emit must not re-enter this call.
    const walk = Promise.resolve().then(() => walkDiscovery({
      names: chosen,
      first: chosen.length,
      lanes: this.deps.plugins.searchConcurrency(),
      budgetMs: Infinity,
      now: Date.now,
      enough: () => false,
      signal: this.controller.signal,
      ask: (name) => {
        this.scheduled.delete(name);
        return this.ask(name);
      },
    })).then(() => undefined, () => undefined);
    this.extraWalks.push(walk);
  }

  public get isRunning(): boolean {
    return !this.finished && this.walkOrder.length > 0;
  }

  private async runProvider(name: string): Promise<void> {
    const signal = this.controller.signal;
    const { plugins } = this.deps;
    const revision = this.revision(name);
    const record = (outcome: ProviderSearchOutcome) => {
      // An extension updated while it was asked has answered all the same; the
      // answer is filed under the version that gave it. A server of the viewer's
      // own that changed meanwhile is another server.
      if ((this.natives.has(name) && this.revision(name) !== revision) || !this.belongsToViewer) return;
      this.record(outcome.provider, outcome.provider, 'provider', outcome.results, outcome, revision);
    };
    // Read at every request, so a search brought into view moves up at once.
    const front = () => this.deps.isForeground?.(this.id) ?? false;
    if (!this.natives.has(name)) return plugins.searchEach(this.query, [name], record, signal, { ranked: true, front, urgent: front() });
    await plugins.searchQueue.each(
      this.query, [name],
      { adult: this.adult, revision: () => this.deps.natives.searchRevision,
        enabled: () => this.deps.natives.enabledProviderNames().includes(name), front },
      (_, sharedSignal) => this.runNativeProvider(name, sharedSignal), record, signal,
    );
  }

  private async runNativeProvider(name: string, signal: AbortSignal): Promise<ProviderSearchOutcome> {
    const provider = this.deps.natives.byName(name);
    if (!provider || !provider.capabilities().search) {
      return { provider: name, results: [], latencyMs: 0, error: 'This provider does not implement search.' };
    }
    const started = Date.now();
    try {
      const results = await provider.search(this.query, signal);
      return { provider: name, results, latencyMs: Date.now() - started };
    } catch (error) {
      return { provider: name, results: [], error: describeError(error), latencyMs: Date.now() - started };
    }
  }

  /**
   * Title-searches the scoped indexers.
   *
   * Their rows are magnets, which the merger passes through untouched — a
   * release name is not a work title and must never be folded into one.
   */
  private async runIndexers(ids: string[]): Promise<void> {
    if (ids.length === 0) return;

    const wanted = new Set(ids);
    const started = Date.now();
    const outcome = await this.deps.registry.search(
      { query: this.query, limit: INDEXER_TITLE_LIMIT },
      // No `expectedTitle`: the user typed free text rather than picking a known
      // work, and the relevance gate would reject anything spelled differently.
      undefined,
      undefined,
      (id) => wanted.has(id)
    );
    if (this.controller.signal.aborted) return;

    const byIndexer = new Map<string, SearchResponse[]>();
    for (const result of outcome.results) {
      const rows = byIndexer.get(result.indexerId) ?? [];
      rows.push({
        name: result.title,
        url: result.magnet,
        apiName: result.indexerName,
        type: TvType.Torrent,
        year: result.parsed?.year,
        quality: result.parsed?.resolution ? `${result.parsed.resolution}p` : undefined,
      });
      byIndexer.set(result.indexerId, rows);
    }

    const elapsed = Date.now() - started;
    for (const id of ids) {
      const report = outcome.indexerOutcomes.find((entry) => entry.id === id);
      // `skipped` is the interesting case for a title search: the IMDb-keyed
      // aggregators cannot answer free text at all, and reporting that as a
      // clean zero would make an unanswerable question look like a real "no".
      const problem = report?.skipped ?? (report && !report.ok ? report.error : undefined);
      this.record(id, report?.name ?? id, 'indexer', byIndexer.get(id) ?? [], {
        error: problem,
        latencyMs: report?.latencyMs || elapsed,
      });
    }
  }

  /** Cinemeta and the legacy catalogues, each reported as it lands. */
  private async runCatalogues(enabled: boolean): Promise<void> {
    if (!enabled) return;

    await Promise.all([
      this.settle('cinemeta', 'Cinemeta', 'catalogue', () => this.deps.cinemeta.search(this.query)),
      this.settle('metadata', 'TVmaze + AniList', 'catalogue', () =>
        this.deps.metadata.search(this.query)
      ),
    ]);
  }

  private async settle(
    id: string,
    name: string,
    kind: SearchSourceKind,
    run: () => Promise<SearchResponse[]>
  ): Promise<void> {
    if (this.answers.has(`${kind}:${id}`)) return;
    const started = Date.now();
    try {
      const results = await run();
      if (this.controller.signal.aborted) return;
      this.record(id, name, kind, results, { latencyMs: Date.now() - started });
    } catch (error) {
      if (this.controller.signal.aborted) return;
      this.record(id, name, kind, [], {
        error: describeError(error),
        latencyMs: Date.now() - started,
      });
    }
  }

  // --- snapshots -----------------------------------------------------------

  private record(
    id: string,
    name: string,
    kind: SearchSourceKind,
    results: SearchResponse[],
    extra: { error?: string; latencyMs?: number } = {},
    revision = kind === 'provider' ? this.revision(id) : ''
  ): void {
    if (this.cancelled) return;
    const outcome: SearchSourceOutcome = {
      id,
      name,
      kind,
      state: extra.error
        ? classifyFailure(extra.error) === 'unsupported-operation'
          ? 'unsupported'
          : 'failed'
        : 'ok',
      count: results.length,
      latencyMs: extra.latencyMs,
      error: extra.error,
    };
    if (kind === 'provider' && outcome.state === 'unsupported') {
      this.deps.searchUnsupported?.set(id, revision);
    }
    this.accept(`${kind}:${id}`, { outcome, rows: results, revision, at: Date.now() });
    this.lastSource = name;
    this.emit();
  }

  private accept(key: string, answer: SearchAnswer): void {
    this.answers.set(key, answer);
    this.outcomes.set(key, answer.outcome);
    this.collected.push(...answer.rows);
    // A catalogue suggestion is never evidence that a provider carries it.
    if (answer.outcome.kind !== 'provider' || answer.outcome.state !== 'ok' || this.exactFound) return;
    // Only a confirmed row ends the walk. For a title several works share, a
    // provider row with no year is a maybe; stopping on it is how a 2008 pick
    // asked 32 providers, every one reused, and none of them for the 2008 film.
    const exact = this.options.exact ? withAmbiguity(this.options.exact, this.collected) : { title: this.query };
    if (answer.rows.some((row) => matchesExact(row, exact))) this.exactFound = true;
    else if (!this.options.exact && answer.rows.some((row) => isRelevant(row, this.query))) {
      this.matchingProviders++;
    }
  }

  /**
   * Merges the whole accumulated set on every arrival rather than appending.
   *
   * Appending would let a late catalogue row sit beside the provider row it is
   * a duplicate of, since the merge that would have joined them already ran.
   * Re-merging is cheap next to a network scrape and keeps the growing list
   * identical to what a batch search would have produced.
   */
  private snapshotResults(): SearchResponse[] {
    const merged = mergeSearchResults(this.collected);
    const exact = this.options.exact;
    if (!exact) return merged;
    // A suggestion's synthetic catalogue row cannot override a restricted scope.
    return restrictToExact(merged, this.scopeReport.active ? { ...exact, url: undefined } : exact);
  }

  public snapshot(): SearchSnapshot {
    const outcomes = [...this.outcomes.values()];
    const providers = outcomes.filter((outcome) => outcome.kind === 'provider');
    const remaining = this.providerCount - providers.filter((outcome) => outcome.state !== 'pending').length;
    return {
      id: this.id,
      query: this.query,
      results: this.snapshotResults(),
      settled: outcomes.filter((outcome) => outcome.state !== 'pending').length,
      total: outcomes.length - providers.length + this.providerCount,
      remainingProviders: remaining,
      lastSource: this.lastSource,
      outcomes,
      scope: this.scopeReport,
      done: this.finished,
      cancelled: this.cancelled,
      ...(this.emptyReason ? { emptyReason: this.emptyReason } : {}),
      ...(this.stoppedForRoom ? { stoppedForRoom: true } : {}),
    };
  }

  /**
   * Publishes one snapshot, and hands the merged rows to the content service.
   *
   * The merged set is what carries `alternates` — the other providers that
   * returned the same work — and those are exactly the extra routes source
   * discovery replays later. Handing over the raw per-source rows instead would
   * record nothing, because a row only learns about its siblings in the merge.
   */
  private emit(immediate = false): void {
    if (this.finished || this.cancelled || immediate) {
      if (this.emitTimer !== null) {
        clearTimeout(this.emitTimer);
        this.emitTimer = null;
      }
      this.emitSync();
      return;
    }

    if (this.emittedCollectedCount === 0 && this.collected.length > 0) {
      if (this.emitTimer !== null) {
        clearTimeout(this.emitTimer);
        this.emitTimer = null;
      }
      this.emitSync();
      return;
    }

    if (this.emitTimer !== null) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emitSync();
    }, EMIT_COALESCE_MS);
  }

  private emitSync(): void {
    const snapshot = this.snapshot();
    this.emittedCollectedCount = this.collected.length;
    this.deps.onResults(snapshot.results);
    this.deps.notify(snapshot);
  }

  /**
   * Turns "nothing found" into something the user can act on.
   *
   * The distinction that matters most is between a scope that excluded
   * everything and a search that genuinely matched nothing — the first is one
   * click to fix and the second is not, and they look identical on screen.
   */
  private explainEmpty(): string {
    const outcomes = [...this.outcomes.values()];
    const failed = outcomes.filter((outcome) => outcome.state === 'failed');
    const missing = [...this.scopeReport.missingProviders, ...this.scopeReport.missingIndexers];
    const loading = this.deps.plugins.getProviderLoadProgress?.();
    if (loading?.running) {
      return `No results for “${this.query}” yet. Your extensions are still getting ready (${loading.loaded} of ${loading.total}). Search again in a minute.`;
    }
    if (this.providerCount > outcomes.filter((o) => o.kind === 'provider' && o.state !== 'pending').length) {
      return `No results for “${this.query}” so far. More providers are available.`;
    }

    const excluded = this.scopeReport.excludedProviders?.length ?? 0;
    if (outcomes.length === 0 && excluded > 0 && missing.length === 0) {
      return `You excluded ${excluded === 1 ? 'the only source' : `all ${excluded} sources`} this search is limited to. Choose other sources, or include ${excluded === 1 ? 'it' : 'them'} again under Extensions, Excluded.`;
    }
    if (outcomes.length === 0) {
      return this.scopeReport.active
        ? `The selected source(s) are not installed or are switched off${missing.length > 0 ? `: ${missing.join(', ')}` : ''}. Reset the scope to search everything.`
        : 'No providers, indexers or catalogues are enabled. Install an extension, or enable an indexer in Settings → Sources.';
    }

    /**
     * "All sources failed" has to mean all of them, and has to mean failed.
     *
     * Providers that do not implement search are excluded from both halves: a
     * search across two catalogue providers and one scraper that timed out is
     * one failure, not three, and saying otherwise turns a slow site into an
     * app-wide outage in the only sentence the viewer reads.
     */
    const attempted = outcomes.filter((outcome) => outcome.state !== 'unsupported');
    if (attempted.length > 0 && failed.length === attempted.length) {
      const reasons = [...new Set(failed.map((outcome) => outcome.error ?? 'unknown error'))];
      return `All ${failed.length} source(s) failed: ${reasons.slice(0, 3).join('; ')}`;
    }

    const wentMissing =
      missing.length > 0 ? ` ${missing.length} selected source(s) could not be asked: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''}.` : '';

    if (this.scopeReport.active) {
      const names = outcomes.map((outcome) => outcome.name);
      return `No results for "${this.query}" in the ${names.length} selected source(s): ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}.${wentMissing} Reset the scope to search everything.`;
    }

    return `No results for "${this.query}".`;
  }
}

function pending(id: string, name: string, kind: SearchSourceKind): SearchSourceOutcome {
  return { id, name, kind, state: 'pending', count: 0 };
}

function magnetRow(magnet: string): SearchResponse[] {
  const name = decodeURIComponent(magnet.match(/dn=([^&]+)/)?.[1] ?? 'Magnet link');
  return [{ name, url: magnet, apiName: 'Magnet', type: TvType.Torrent }];
}

/**
 * One row for a pasted page address.
 *
 * The host is the name, because it is the only thing known before the page is
 * fetched and it is what a viewer recognises. Inventing a friendlier title from
 * the path would be a guess presented as a fact, and the real title arrives the
 * moment the row is opened.
 */
function webPageRow(pageUrl: string): SearchResponse[] {
  let host = pageUrl;
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    // `looksLikeWebPage` already parsed it; this is belt and braces.
  }
  return [{ name: `Open link from ${host}`, url: pageUrl, apiName: 'Web link', type: TvType.Movie }];
}

/**
 * Owns the live sessions and routes snapshots to the renderer.
 *
 * Only one search is ever current — starting a new one cancels the last, since
 * its results are for a query the user has moved on from and every provider
 * still running is holding a connection open for nothing.
 */
export class SearchSessionManager {
  private sessions = new Map<string, SearchSession>();
  private current: SearchSession | null = null;
  /** The search on the viewer's screen; its requests go first. */
  private foregroundId: string | null = null;
  private notifier: ((snapshot: SearchSnapshot) => void) | null = null;
  private nextId = 1;

  private deps: Omit<SessionDependencies, 'notify'>;

  constructor(deps: Omit<SessionDependencies, 'notify'>) {
    this.deps = {
      ...deps,
      searchUnsupported: deps.searchUnsupported ?? new Map<string, string>(),
      isForeground: (id) => id === this.foregroundId,
    };
  }

  /**
   * The viewer brought this search into view (from the Searches window), so
   * its remaining provider requests go ahead of the others'. An unknown id
   * clears it: nothing on screen is running.
   */
  public focus(id: string | null): void {
    this.foregroundId = id && this.sessions.has(id) ? id : null;
    for (const session of this.sessions.values()) session.syncForegroundPriority();
  }

  public setNotifier(notifier: (snapshot: SearchSnapshot) => void): void {
    this.notifier = notifier;
  }

  public setPriorityCoordinator(priority: WorkPriorityCoordinator | undefined): void {
    this.deps.priority = priority;
    for (const session of this.sessions.values()) session.syncForegroundPriority();
  }

  public start(query: string, options: SearchOptions = {}): SearchSnapshot {
    query = query.trim();
    // More providers for a search still running join that search (same id)
    // instead of cancelling it and starting over.
    const running = options.extend ? this.sessions.get(options.extend.id) : undefined;
    const count = options.extend?.count;
    // Any running search, not only the newest: with several running, the one
    // on screen may have been started before the ones in the Searches window.
    if (running?.isRunning && running.query === query && running.belongsToViewer &&
      (count === 'all' || count === 'scroll' || (typeof count === 'number' && (PROVIDER_BATCH_OPTIONS as readonly number[]).includes(count)))) {
      return running.widen(count);
    }
    const previous = options.extend ? this.sessions.get(options.extend.id)
      : options.refresh ? undefined : [...this.sessions.values()].reverse().find((s) => s.canReuse(query, false));
    if (options.extend && (!previous?.canReuse(query, true)
      || ![...PROVIDER_BATCH_OPTIONS, 'all', 'retry', 'scroll', 'resume'].includes(options.extend.count))) {
      throw new Error('That search is no longer available. Run it again to use the current sources.');
    }
    // A continuation replaces only the search it continues; a concurrent
    // search replaces nothing. Anything else is the old single search box.
    if (options.extend && previous !== this.current) {
      // Left alone: another search is on screen.
    } else if (!options.concurrent) {
      this.current?.cancel();
    }
    if (options.concurrent || options.extend) this.makeRoom(previous);

    const id = `search-${this.nextId++}`;
    const session = new SearchSession(id, query, options, {
      ...this.deps,
      notify: (snapshot) => this.notifier?.(snapshot),
    }, previous);

    this.sessions.set(id, session);
    this.current = session;
    // A new search, or a continuation of the one on screen, is what the viewer is looking at.
    if (!options.extend || this.foregroundId === previous?.id || this.foregroundId === null) this.foregroundId = id;
    for (const existing of this.sessions.values()) existing.syncForegroundPriority();
    this.sweep();
    return session.begin();
  }

  /** Running searches, oldest first. */
  public running(): SearchSession[] {
    return [...this.sessions.values()].filter((session) => !session.isFinished && session.belongsToViewer);
  }

  /**
   * Stops the oldest running searches until one more fits under
   * `MAX_RUNNING_SEARCHES`. Never the one on screen, never the one being
   * continued; each keeps its results and says it was stopped for room.
   */
  private makeRoom(keep?: SearchSession): void {
    const running = this.running();
    let excess = running.length - (MAX_RUNNING_SEARCHES - 1);
    for (const session of running) {
      if (excess <= 0) break;
      if (session === keep || session.id === this.foregroundId) continue;
      session.cancel('room');
      excess--;
    }
  }

  public cancel(id: string): SearchSnapshot | null {
    const session = this.sessions.get(id);
    if (!session?.belongsToViewer) return null;
    if (this.current === session) this.current = null;
    return session.cancel();
  }

  public clearSession(): void {
    // Every running search, not only the newest: they all belong to the viewer leaving.
    for (const session of this.sessions.values()) session.cancel();
    this.current = null;
    this.foregroundId = null;
    this.sessions.clear();
  }

  /** Source discovery supplies a provider already checked against its own scope. */
  public cachedProviderResult(query: string, name: string): SearchResponse[] | undefined {
    for (const session of [...this.sessions.values()].reverse()) {
      if (session.query !== query.trim() || !session.belongsToViewer) continue;
      const rows = session.providerResult(name);
      if (rows) return rows;
    }
    return undefined;
  }

  /** Runs a search to completion, for callers with no use for partial answers. */
  public async runToCompletion(query: string, options: SearchOptions = {}): Promise<SearchSnapshot> {
    return new Promise((resolve) => {
      const id = `batch-${this.nextId++}`;
      const session = new SearchSession(id, query.trim(), options, {
        ...this.deps,
        notify: (snapshot) => {
          if (snapshot.done) resolve(snapshot);
        },
      });
      session.begin();
    });
  }

  private sweep(): void {
    if (this.sessions.size <= RETAINED_SESSIONS) return;
    for (const [id, session] of this.sessions) {
      if (session.isFinished && id !== this.current?.id && id !== this.foregroundId) this.sessions.delete(id);
      if (this.sessions.size <= RETAINED_SESSIONS) break;
    }
  }
}
