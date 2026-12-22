# **CS3: Intelligent Provider Discovery, Persistent Source Cache and Adaptive Search Architecture**

> **Update 2026-12-22.** The core is built: who is asked, in what order and how many at once follow the [provider search plan](./2026-12-22-provider-search-plan.md); the first good link plays while the rest are looked for ([title on screen first](./2026-12-22-title-on-screen-first-plan.md)). Open work: [ROADMAP](./ROADMAP.md) §2.

The problem is not the number of providers installed in CS3. The problem is how we decide which providers to execute, when to execute them, how much work to perform, and how effectively we reuse previously discovered information.

With 1,000 or more providers, automatic fallback should no longer mean searching every enabled provider whenever a particular provider fails.

Instead, CS3 should progressively build its own local knowledge of:

- Which providers have previously found a particular movie or series.
- Which providers have returned actual playable sources.
- Which providers are reliable for particular content types, languages and regions.
- Which providers have previously failed for specific content.
- Which sources are still usable and which require refreshing.
- Which providers have not yet been explored.

The more the user uses CS3, the more efficient its discovery mechanism should become, without requiring any external AI service, centralized database or paid API.

The architecture should be based on five principles:

1. **Cache first:** Reuse everything that has already been discovered.
2. **Intelligent discovery:** Search the most relevant providers first.
3. **Progressive expansion:** Expand the search only when necessary.
4. **Targeted refresh:** Refresh individual providers or sources instead of repeating the entire discovery process.
5. **Persistent learning:** Retain provider and content relationships across application restarts.

## **1. Proposed architecture**

**Home / Global Search / Details / Player / Downloads**

**Unified Content Discovery Coordinator**

Identity resolution, cache lookup, request deduplication

**Persistent knowledge**

Content index

Provider-content mappings

Previously discovered sources

Provider attempt history

**Discovery planner**

Provider prioritization

Adaptive search batches

Search budgets

Early stopping conditions

**Shared Provider Execution Queue**

Concurrency limits, cancellation, cooldowns, priority scheduling

Provider A

Provider B

Provider C

Provider N

**Content Matching and Source Verification**

Validate, deduplicate, classify and persist results

**Progressive UI Updates + Persistent Cache**

All screens should consume the same discovery service. The Home screen, Search screen, Details screen, Player and Download Manager should not independently execute identical provider requests.

## **2. Extend the existing CS3 architecture instead of rebuilding it**

The current project already contains several modules relevant to this implementation.

| Existing module        | Proposed responsibility                            |
| ---------------------- | -------------------------------------------------- |
| `contentService.ts`    | Unified content and source resolution              |
| `sourceCache.ts`       | Persistent source storage and freshness management |
| `detailCache.ts`       | Cached provider-specific content details           |
| `searchSession.ts`     | Progressive search execution                       |
| `searchOrder.ts`       | Intelligent provider execution order               |
| `providerRanking.ts`   | Provider reliability and prioritization            |
| `providerAnalytics.ts` | Historical provider performance                    |
| `providerAttempts.ts`  | Previous discovery attempts                        |
| `providerCooldown.ts`  | Temporary provider suppression                     |
| `providerSlots.ts`     | Provider concurrency management                    |
| `sourcePrefetcher.ts`  | Controlled background source preparation           |
| `providerHitMatch.ts`  | Content identity verification                      |
| `sharedDiscovery.ts`   | Shared discovery operations                        |
| `titleOutcomes.ts`     | Historical content discovery outcomes              |
| `sourceLease.ts`       | Source validity and lifecycle management           |

These modules are already present in the supplied project inventory.&#x20;

2026-12-15-project-context.md

2026-12-15-project-context.md



The implementation should consolidate these capabilities rather than introduce another parallel search engine, caching service or provider ranking system.

## **3. Separate the three stages of content discovery**

One of the most important architectural changes is to distinguish between finding content and finding playable sources.

**Stage 1: Content discovery**

Does the provider have this movie or series in its catalogue?

Provider search operation

**Stage 2: Source resolution**

Can the provider extract streaming or downloadable links for the matched content?

Provider load and loadLinks operations

**Stage 3: Source verification**

Are those links reachable, correctly matched and actually playable?

Media inspection and playback evidence

Each stage must have independent caching and outcome tracking.

A provider that finds a movie but fails to extract links is different from a provider that does not have the movie at all. Similarly, a provider that extracts ten links does not necessarily have ten playable sources.

This distinction is essential for accurate provider ranking and future discovery decisions.

## **4. Intelligent provider selection and progressive discovery**

Instead of immediately querying 1,000 providers, divide discovery into progressive stages.

| Stage | Providers to query                               | Suggested budget |
| ----- | ------------------------------------------------ | ---------------- |
| 0     | Previously cached sources                        | 0 providers      |
| 1     | Previously successful providers for this content | 1-5              |
| 2     | Highest-ranked relevant providers                | 10               |
| 3     | Additional relevant providers                    | 20               |
| 4     | Extended discovery                               | 50               |
| 5     | Remaining eligible providers                     | On demand        |

These are initial configurable budgets, not permanent hardcoded limits.

### **Adaptive provider discovery**

Illustrative discovery across 1,000 enabled providers

Known successful providers

**4**

High-relevance providers

**10**

Additional discovery

**20**

Extended discovery

**50**

Remaining providers

**916**

**Stop expanding when sufficient usable sources are found.**

Unnecessary provider requests are never scheduled.

### **When should automatic discovery stop?**

Automatic discovery should stop expanding when the application has found sufficient sources matching the user's requirements.

For example:

- At least three usable sources from two independent providers or origins.
- Preferred language is available.
- Preferred video quality is available.
- Content identity is confidently matched.
- No known playback failures affect the selected sources.

If only one playable source is found, CS3 can make it immediately available while performing a small, bounded search for alternatives.

The user should always have the option to continue searching.

### **Search modes**

| Mode               | Behaviour                                         |
| ------------------ | ------------------------------------------------- |
| Smart Search       | Default adaptive discovery with early stopping    |
| Deep Search        | Larger discovery budget across relevant providers |
| Exhaustive Search  | Search all eligible enabled providers             |
| Selected Providers | Strictly search user-selected providers           |
| Refresh Sources    | Refresh previously discovered provider sources    |
| Find More Sources  | Continue exploring providers not yet queried      |

Explicitly selected source scopes must always be respected. Automatic fallback must not silently search outside the selected scope.

## **5. Persistent content intelligence database**

The most valuable information is not the streaming URL itself. It is the knowledge of **which provider has which content and how to retrieve its sources again**.

Streaming URLs can expire within minutes. Provider-content relationships may remain useful for months.

Therefore, CS3 should maintain four logical datasets.

**Content Identity Index**

One canonical record per movie, series or episode

Content ID, IMDb/TMDb ID, title, year, aliases, type

**Provider Content Index**

One-to-many relationship

Provider ID, repository ID, provider content URL, match confidence, discovery history

**Source Cache**

Previously extracted links

URL, quality, language, headers, validity, expiry

**Attempt History**

Positive and negative outcomes

Search outcome, extraction outcome, failures, retry time

### **5.1 Content identity index**

Every movie or series should have a canonical identity independent of its provider.

For example:

```
{
  "contentId": "internal-content-id",
  "title": "Spider-Man: Brand New Day",
  "year": 2026,
  "type": "movie",
  "aliases": [
    "Spider Man Brand New Day",
    "Spider-Man Brand New Day"
  ]
}
```

When available, external identifiers such as IMDb, TMDb or AniList IDs should be used to establish stronger identity.

This allows CS3 to recognize the same content across different searches, spelling variations, languages and providers.

Title similarity alone must not be sufficient to merge different movies, remakes, trailers, episodes or releases.

### **5.2 Provider content index**

Store the relationship between content and every provider that has been queried.

For example, assuming the following discovery outcomes:

| Provider | Content found | Links found | Outcome                 |
| -------- | ------------- | ----------- | ----------------------- |
| A        | Yes           | 0           | Extraction unsuccessful |
| B        | Yes           | 5           | Sources available       |
| C        | Yes           | 3           | Sources available       |
| D        | Yes           | 4           | Sources available       |
| E        | No            | 0           | Content not found       |
| F        | Unknown       | 0           | Timeout                 |
| G-Z      | Unknown       | Unknown     | Not queried             |

All these outcomes are useful and should be retained.

Next time the user opens this movie, CS3 already knows:

- B, C and D are promising providers.
- A has the content but previously failed extraction.
- E should not be immediately queried again.
- F may be retried after its cooldown.
- Remaining providers are available for further discovery.

This creates a persistent, content-specific provider ranking.

### **5.3 Source cache**

Each discovered source should retain the information required to reuse or refresh it.

```
interface CachedSource {
  contentId: string;
  providerId: string;
  providerContentUrl: string;

  url: string;
  quality?: string;
  language?: string;
  headers?: Record<string, string>;

  discoveredAt: number;
  lastVerifiedAt?: number;
  lastPlayedAt?: number;
  expiresAt?: number;

  status: "unverified" | "valid" | "stale" | "expired" | "failed";
}
```

The actual implementation should extend the existing source types rather than duplicate them.

Additional information such as episode identity, subtitles, audio tracks, extraction context, provider version and playback compatibility should be retained where applicable.

## **6. Multi-level caching and independent expiration**

Do not apply a single expiration time to everything.

The system should distinguish between **data retention** and **data freshness**.

| Cached information           | Suggested freshness  | Suggested retention |
| ---------------------------- | -------------------- | ------------------- |
| Content identity             | 30 days              | Indefinite          |
| Search results               | 6-24 hours           | 90 days             |
| Provider-content mapping     | 7-30 days            | 180-365 days        |
| Provider detail information  | 1-7 days             | 90 days             |
| Stable streaming URLs        | 6-24 hours           | 30-90 days          |
| Signed streaming URLs        | Actual token expiry  | Until cleanup       |
| Successful playback evidence | 24 hours             | 180 days            |
| Content not found            | 6-24 hours           | 30 days             |
| Extraction returned no links | 30-120 minutes       | 30 days             |
| Provider performance history | Continuously updated | 180 days            |

These are proposed starting values. Actual freshness should adapt to observed provider behaviour and explicit expiry information.

### **Stale-while-revalidate mechanism**

**Fresh**

Return cached sources immediately.

**Stale**

Display cached sources and refresh relevant providers in the background.

**Expired**

Retain provider information, but refresh the URL before playback.

**Failed**

Attempt targeted recovery or use another known provider.

An expired streaming URL should never cause CS3 to forget that the provider previously had the content.

For example, if provider B supplied a signed URL yesterday and it has expired today, CS3 should reuse provider B's stored content address and directly resolve fresh links.

It should not search provider B's entire catalogue again, much less search all 1,000 providers.

## **7. Complete real-world workflow**

Consider your Spider-Man: Brand New Day example. The following is a hypothetical execution scenario, not a claim about actual source availability.

[Buy Spider-Man Brand New Day Movie Tickets | Official Website | Sony Pictures](https://images.openai.com/static-rsc-4/EmL9_MZ3AMbvBaqGE2hydSJr5QKR4czose7CKmsN7S8CIjQqL6ggCpAZsYdqEfTUFRie95Cw0vQrME_jmyis9LzP5V91skoo5aYam5l5SltLrS48R_djn0afVn0dBlCLMO5L9DO-NVbOm1fY4IGjPWcmhafN-6gE56chBk2vXg0?purpose=inline)

**Spider-Man: Brand New Day**

2026 · Movie

1,000 enabled providers

#### **First visit**

1. Provider A returns no streaming links.
2. CS3 checks its persistent provider-content index.
3. No previously successful providers are known.
4. CS3 queries the highest-ranked relevant providers.
5. Providers B, C and D return usable sources.
6. Discovery stops expanding and all outcomes are cached.

Provider B

# **5**

Sources

Provider C

# **3**

Sources

Provider D

# **4**

Sources

#### **Second visit**

1. User searches for the same movie.
2. CS3 immediately returns the cached content and provider information.
3. All 12 previously discovered sources are loaded from local storage.
4. Only sources requiring refresh trigger provider requests.

Previously discovered sources

# **12**

Provider searches if cache is fresh

# **0**

#### **Third visit: sources have expired**

1. Cached movie and provider information is immediately displayed.
2. CS3 directly resolves fresh links from B, C and D as needed.
3. New URLs replace expired URLs in the cache.
4. Broader discovery runs only if known providers cannot satisfy playback.

This mechanism becomes progressively more efficient as users discover and revisit content.

## **8. Content-aware provider ranking**

Global provider ranking alone is insufficient.

A provider may be excellent for anime but poor for Hollywood movies. Another provider may be excellent for Hindi movies but have limited English television content.

CS3 should maintain ranking at multiple levels.

| Ranking level    | Purpose                                          |
| ---------------- | ------------------------------------------------ |
| Global           | Overall provider reliability                     |
| Content-specific | Previous success for the exact movie or episode  |
| Content type     | Movie, series, anime, documentary, live TV       |
| Language         | English, Hindi, Japanese, Tamil, etc.            |
| Region           | Regional catalogue relevance                     |
| Quality          | Historical availability of requested resolutions |
| Playback         | Actual successful playback rate                  |
| Performance      | Response time and timeout rate                   |
| Freshness        | How recently the provider succeeded              |

A proposed scoring model:

### **Provider discovery score**

Initial weighting for adaptive discovery

Exact content discovery history

35%

Actual playback success

25%

Content and language relevance

15%

Source extraction success

10%

Response speed

10%

Recent successful activity

5%

The score should be calculated locally using deterministic logic. Machine learning or an LLM is unnecessary for the initial implementation.

### **Avoid permanently ignoring new providers**

If CS3 always queries only historically successful providers, new providers will never get an opportunity to establish their reliability.

Reserve approximately 10-15% of discovery slots for eligible providers with insufficient historical data.

This provides a balance between exploiting known successful providers and discovering potentially better providers.

Use confidence-adjusted scoring so a provider with one successful attempt does not automatically outrank a provider with hundreds of successful attempts.

## **9. Negative caching**

Negative caching is equally important as positive caching.

If 200 providers have already failed to find a particular movie, querying those same 200 providers every time the movie is opened is wasteful.

However, different failures require different handling.

| Failure                       | Recommended behaviour                   |
| ----------------------------- | --------------------------------------- |
| Content not found             | Temporarily skip for this content       |
| Content found, no links       | Retry extraction after a short interval |
| Network timeout               | Short cooldown                          |
| HTTP 429                      | Respect rate limits and Retry-After     |
| Provider server unavailable   | Temporary provider-wide cooldown        |
| Extension runtime unavailable | Do not penalize the provider            |
| Streaming URL expired         | Refresh the specific source             |
| Unsupported media format      | Try compatible playback engine          |
| Incorrect content match       | Reject that provider-content mapping    |
| User cancelled                | Do not record as provider failure       |
| Provider disabled             | Exclude until enabled                   |

For newly released movies and currently airing episodes, negative cache durations should be shorter because availability changes frequently.

For older content, unsuccessful discovery outcomes can generally remain fresh for longer.

## **10. Shared request deduplication**

Consider the following operations occurring simultaneously:

- Global Search is finding a movie.
- The Details page is resolving its sources.
- The background prefetcher is preparing the same movie.
- The Player is refreshing its links.
- The Download Manager is requesting available sources.

Without coordination, five independent requests could execute the same provider operation.

CS3 should use a single-flight request mechanism.

Search

Details

Player

Prefetch

Downloads

Home

**Shared in-flight request registry**

Same content + provider + operation + session context

**One provider execution**

**Result distributed to all waiting consumers**

The same request should be executed only once while it is in progress.

Cancellation must also be subscriber-aware. Closing the Details page should not cancel a shared request still required by the Player.

## **11. Background execution and resource management**

With 1,000 providers, CS3 must protect not only external APIs but also its own Electron process, Java sidecar, CPU, memory and network resources.

### **Recommended initial execution limits**

| Resource                               | Initial limit |
| -------------------------------------- | ------------- |
| Concurrent provider searches           | 8             |
| Concurrent source extractions          | 4             |
| Concurrent media validations           | 3             |
| Concurrent background prefetches       | 2             |
| Concurrent requests to the same origin | 2             |
| Initial automatic discovery budget     | 30 providers  |
| Extended automatic discovery budget    | 80 providers  |

These limits should be shared across discovery sessions rather than independently applied to every screen.

### **Request priorities**

P0

Active playback recovery

P1

User-selected source resolution

P2

Current Details page

P3

Active global search

P4

Visible content prefetch

P5

Idle background discovery

Playback and active downloads must never suffer because hundreds of background provider operations are running.

When the user starts playback, CS3 should reduce or pause nonessential background work.

Also, limiting provider operations alone is insufficient. A single provider operation can internally generate dozens of HTTP requests. Where observable, actual network request counts and origin-level budgets should also be enforced.

## **12. Search and Home screen integration**

Cached source availability should become part of the content card information.

The existing UI does not need a complete redesign. It needs additional meaningful source states.

Spider-Man Brand New Day

Search results

Smart Search

[Buy Spider-Man Brand New Day Movie Tickets | Official Website | Sony Pictures](https://images.openai.com/static-rsc-4/ZJtvNuCGdlSjpButHv2mVyWBXcS4ckkzMq7mTqki352i73znyOqE1f45uXONOZF1ule_7QQlZofUt0akMBgtRiIFffDkwuPGVB7FEbu_hQm2atkm47bmSI02n40Xw3aKThmLjOvEylRXS6K-x7i3BKAjkxS7v-zMNiI6ZV-ALdY?purpose=inline)

Brand New Day

&#x20;12 cached sources

3 providers

[‘Spider-Man: No Way Home’: ¿se estrenará en streaming? | Shows Telehit Entretenimiento | Telehit](https://images.openai.com/static-rsc-4/B4j3GSfm4Y9c5M2PK8LAPDIiwwmT6v_Y5oOB7smXKRXlYukwqkG3cNFOCS1UMwnjNlYk_wiC0rNnXueoh3-GuMjQf1T7GtM_AXGcDmDGoZ8OMrqWWvdb16154_WVGEwjMMDVs-0utGEAN5xtjTsy1fucYQAiAUsFTsFGpeDqmKI?purpose=inline)

No Way Home

&#x20;Refreshing sources

Previously discovered

[Örümcek-Adam: Evden Uzakta afiş - Afiş 41 - Beyazperde.com](https://images.openai.com/static-rsc-4/BCFBV9S3Mm8dxQmoM3e1FfqNEyGL12mBZ6TWlskjBME1VxB7QNkDCZ-I0xmSS8rFs0i5a34Kvn4dAkoAHkd3rIjutVino0T63d2W4MvR2i_gw4rWsQXnnBTzxOKWLGj12Bmgs1ysYTLyHvjv0P4LpbnzrNHAeSNHtjMP8N4WQ5Q?purpose=inline)

Far From Home

Sources not checked

Catalogue result

Previously discovered results loaded

Checking 10 prioritized providers

Cancel

Proposed UI concept. Source counts are illustrative.

### **Search screen behaviour**

When the user enters a query, CS3 should:

1. Search its local content index immediately.
2. Load previously discovered content and provider associations.
3. Attach cached source availability to matching cards.
4. Start remote discovery only when required by freshness, coverage or user intent.
5. Merge new results into existing cards without duplicates.
6. Preserve card positions and selection while results update.

A cached search must not prevent discovery of newly available content. Instead, the system should use bounded background revalidation when the cached search coverage becomes stale.

### **Important prefetch restriction**

Do not automatically resolve streaming links for every card returned by a global search.

If a search returns 100 movies from 50 providers, eager source resolution could create a larger request explosion than the original problem.

Only prefetch for high-intent content, such as a confidently matched exact search, an opened detail page, the next episode, or a small number of prioritized visible cards.

## **13. Details page integration**

[TGV](https://images.openai.com/static-rsc-4/enwDjj7eK8acqnghebk4xyHjksroNgzwjoULAYQYJ7EWgnm0cua0cvXo6svctyqbPDwkVVtOKKQ0J-PoKsBr_UlgqO-MLlD3DME5XriYgylty5dof0oGG4eza-DKMexfPhC_ANeLGkTGIOwMPTj5pXEpW_amP__vp3lolUqMiEs?purpose=inline)

## **Spider-Man: Brand New Day**

2026 · Movie

&#x20;Previously discovered sources

&#x20;Play

Choose source

Cached sources

# **12**

Providers

# **3**

Ready sources

# **9**

**Available providers**

Provider B

5 sources

Ready

Provider C

3 sources

Refreshing

Provider D

4 sources

Ready

Provider A

0 sources

No links found

Find more sources

Remaining providers are not queried unless needed.

The Details page should never repeat the entire search simply because it has been opened.

It should receive the canonical content identity, retrieve cached provider mappings and resolve only missing or stale information.

## **14. Intelligent source refresh and playback recovery**

When a previously cached link stops working, use the following recovery hierarchy.

1. **Reuse the selected source**

   Check known expiry and playback compatibility.
2. **Try another cached source**

   Prefer matching quality, language and playback requirements.
3. **Refresh the selected provider**

   Use its stored content address to resolve fresh links.
4. **Refresh other previously successful providers**

   Query only providers already associated with this content.
5. **Run intelligent discovery**

   Expand into highly ranked relevant providers.
6. **Offer exhaustive discovery**

   Search remaining eligible providers if necessary.

For a failed streaming URL, source-level failure must not automatically become provider-level failure.

A provider might return ten URLs, where only one has expired. CS3 should invalidate that particular source without discarding the other nine.

Similarly, the download system and player should share discovery information but retain independent compatibility evidence. A downloadable link is not necessarily streamable.

## **15. Expected reduction in provider operations**

The following interactive model demonstrates how the proposed architecture could reduce provider discovery operations.

## **Provider request reduction simulator**

Enabled providers

1,000

Discovery sessions

100

Providers queried for new content

30

Previously discovered content rate

70%

Provider refreshes per cached visit

4

Existing exhaustive approach

# **1,00,000**

Adaptive approach

# **1,180**

Exhaustive discoveryAdaptive discovery

## **98.82%**

Estimated reduction in provider operations

Illustrative model, not measured CS3 performance. Assumes exhaustive fallback in every baseline session and no additional deep-search expansion.

Actual HTTP request reductions will depend on the internal behaviour of individual extensions.

## **16. Persistent storage architecture**

For this scale, a local indexed database such as SQLite is a suitable storage mechanism if the current persistence layer cannot efficiently support these relationships.

There is no requirement for Supabase, Redis, Elasticsearch or any external infrastructure.

Suggested logical tables:

| Table                 | Purpose                                  |
| --------------------- | ---------------------------------------- |
| `content`             | Canonical content identities             |
| `content_aliases`     | Alternative searchable titles            |
| `provider_content`    | Content-to-provider relationships        |
| `cached_sources`      | Extracted streaming sources              |
| `provider_attempts`   | Positive and negative discovery outcomes |
| `provider_statistics` | Historical provider performance          |
| `search_cache`        | Cached query results                     |
| `search_coverage`     | Providers already explored for a query   |

Use indexed lookups for content identity, provider identity, episode identity and expiry timestamps.

SQLite WAL mode, transactional writes and bounded cleanup would help avoid blocking search and rendering operations.

However, first evaluate whether the existing persistence system can be extended efficiently. Introducing another database solely for architectural preference would be unnecessary.

### **Storage requirements**

- Persistent across application restarts.
- Profile-aware isolation.
- Configurable storage limit.
- Incremental cleanup of expired source URLs.
- Long-term retention of useful provider-content relationships.
- Atomic updates to prevent cache corruption.
- No persistence of private or incognito discovery sessions.
- No exporting sensitive headers, cookies or signed URLs through diagnostics.
- No cross-account reuse of authenticated streaming sources.

## **17. Critical edge cases**

| Scenario                                        | Required handling                                                    |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| Extension is updated                            | Revalidate affected provider mappings and sources                    |
| Extension is uninstalled                        | Exclude its sources from discovery                                   |
| Provider is disabled                            | Retain historical knowledge but do not execute it                    |
| Provider changes domain                         | Refresh its stored content address                                   |
| User changes source profile                     | Reapply current provider eligibility                                 |
| Same movie title, different year                | Maintain separate content identities                                 |
| TV series with hundreds of episodes             | Cache and resolve sources per episode                                |
| Multiple repositories contain the same provider | Avoid duplicate execution when identity is proven                    |
| Multiple providers return the same URL          | Deduplicate sources while retaining provenance                       |
| New episode released                            | Shorten negative-cache freshness                                     |
| Internet disconnected                           | Return cached information without scoring failures                   |
| Java sidecar crashes                            | Suspend affected work without penalizing providers                   |
| User changes network or account                 | Revalidate context-dependent sources                                 |
| Application restarts during discovery           | Retain completed outcomes and discard incomplete operations          |
| Concurrent source refreshes                     | Coalesce requests and prevent older responses overwriting newer ones |
| Provider returns fake or incorrect links        | Reject the match and record appropriate evidence                     |
| Cache becomes corrupted                         | Recover affected entries without resetting all application data      |

## **18. Observability and performance measurement**

CS3 should expose meaningful discovery statistics in its existing diagnostics or provider analytics interface.

### **Discovery performance**

Example metrics

Cache hit rate

# **87.4%**

Cached content

# **2,481**

Provider mappings

# **14,827**

Cached sources

# **38,412**

Provider operations avoided

# **91,420**

Targeted refresh success

# **92.1%**

#### **Discovery outcomes**

Served from cache

62%

Targeted refresh

25%

New discovery

10%

Exhaustive discovery

3%

Track time to first cached result, time to first playable source, provider operations per discovery, actual HTTP requests where observable, duplicate requests prevented, cache storage usage, playback recovery rate and content matching accuracy.

The goal is not merely to reduce requests. It is to reduce requests **without sacrificing content discovery coverage or playback reliability**.

## **19. Implementation roadmap**

| Phase | Implementation                                       | Priority |
| ----- | ---------------------------------------------------- | -------- |
| 1     | Audit existing cache, discovery and ranking services | Critical |
| 2     | Persistent content-to-provider mapping               | Critical |
| 3     | Independent positive and negative caching            | Critical |
| 4     | Shared in-flight request deduplication               | Critical |
| 5     | Adaptive provider selection and early stopping       | Critical |
| 6     | Cache-first global search and Details page           | High     |
| 7     | Targeted source refresh and playback recovery        | High     |
| 8     | Content-aware provider ranking                       | High     |
| 9     | Controlled background prefetching                    | High     |
| 10    | Diagnostics, storage cleanup and tuning              | High     |

### **Acceptance criteria**

The implementation should not be considered complete until the following conditions are tested.

- Repeated searches return cached results without unnecessary provider calls.
- Fresh cached sources are available immediately on the Details page.
- Expired URLs refresh without repeating provider catalogue searches.
- A failed provider does not automatically trigger 1,000 provider requests.
- Successful discovery stops unnecessary queued operations.
- Explicit exhaustive search remains available.
- Negative cache entries expire and allow future discovery.
- Provider disablement and source scopes are respected.
- Cache survives application restarts.
- Simultaneous requests are deduplicated.
- Incorrect content matches are rejected.
- Background discovery does not interrupt playback or downloading.
- Newly installed providers receive discovery opportunities.
- Private sessions do not persist discovery information.
- Search coverage is benchmarked against exhaustive discovery.
- Performance is tested with 100, 500, 1,000 and 2,000 providers.

## **20. Final architectural principles**

The entire mechanism should follow this resolution hierarchy:

**1**

**Reuse fresh cached sources**

No provider execution

Only if necessary

**2**

**Refresh previously successful providers**

Targeted source extraction

Only if necessary

**3**

**Discover through relevant providers**

Content-aware ranking

Only if necessary

**4**

**Progressively expand discovery**

Controlled request budgets

Only if necessary

**5**

**Exhaustive provider discovery**

Last resort or explicit user request

The fundamental architectural change is to transform CS3 from a reactive provider search application into a **persistent, content-aware discovery system**.

Every successful search, unsuccessful search, source extraction, playback attempt and source refresh should contribute useful information to future discovery decisions.

Having 1,000 providers should represent greater content coverage, not a mandatory execution cost for every search.

**Implementation considerations:** The proposed concurrency limits, cache durations, ranking weights, stopping conditions and SQLite storage option are design decisions that require benchmarking against the current implementation. The existing module inventory establishes that several necessary building blocks already exist, but their complete runtime behaviour has not been verified here. This is an architectural proposal, not an implemented or tested source-code change.