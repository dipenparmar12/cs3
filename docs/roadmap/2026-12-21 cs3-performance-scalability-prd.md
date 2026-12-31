# CS3 Desktop: Performance Optimization and Scalable Extension Architecture

> **Update 2026-12-22.** Built from this theme: extensions load once, behind the app, and only those that are on; searches run in one steady queue, 15 providers at a time ([provider search plan](./2026-12-22-provider-search-plan.md)). 5,000 to 10,000 providers has not been tried. Open work: [ROADMAP](./ROADMAP.md) §2.

**Status:** Proposed | **Audience:** Engineering and QA | **Scope:** Windows-first, cross-platform compatible

## 1. Objective

Support 1,500+ providers today and validate scalability to 5,000–10,000 providers without proportional growth in startup latency, idle memory, or UI stalls. Preserve existing CloudStream Android extension compatibility, repository interoperability, search coverage, playback reliability, user preferences and privacy controls. No upstream maintainer changes or mandatory cloud infrastructure may be required.

## 2. Existing foundation and audit requirements

The December 21 project snapshot documents Electron/React/TypeScript, a Java 21/Kotlin sidecar, DEX-to-JVM translation, StartupQueue and startup profiling, PluginManager, ProviderRegistry, ExtensionUpdater, ExtensionJobQueue, RepositoryListingCache, ProviderSearchQueue, ProviderSlots, provider ranking/cooldowns, search sessions, source caches and JSON persistence. Parallel staged downloads, lazy activation and progressive search already exist. Extend these mechanisms instead of duplicating them.

Before implementation, trace the packaged application's actual startup, repository fetch, installation, activation, search and IPC paths. Confirm which work is synchronous, repeated, serialized, or unbounded. Verify conditional request support, cache limits, warm-up behavior, runtime unloading and persistence costs against current code. Documentation is not a substitute for runtime evidence.

## 3. Architectural principles

- Separate catalogue availability, installation, indexing, preparation, activation and execution. Enabled does not mean loaded.
- Serve local state immediately; revalidate asynchronously. Preserve last successful data on transient failures.
- Process changed records and artifacts only. Avoid full registry rebuilds and global invalidation.
- Coordinate existing queues through shared resource budgets, not a second competing scheduler.
- Preserve stable provider identities, repository provenance, profile settings, explicit search scope and security boundaries.
- Keep the Electron main thread responsive. Use asynchronous I/O and bounded workers for measured CPU-intensive work.

## 4. Functional and technical requirements

### 4.1 Startup and boot

- Display the interactive shell, preferences, cached home content and installed inventory without waiting for network, JVM, media probing or repository synchronization.
- Maintain a compact versioned inventory snapshot; recover from missing or corrupt snapshots through background reconciliation.
- Separate UI readiness, inventory readiness and runtime readiness. Promote dependencies when a user requests a feature.
- Defer torrent initialization, binary probes, health checks and cleanup unless required by an active operation. Cache binary capabilities by binary identity/version.
- Warm only recently used, pinned, home-catalogue or high-ranked providers within a resource budget. Do not activate every installed extension at startup.
- Audit synchronous file reads, hashing, archive extraction, JSON serialization and module imports. Move expensive work off the main thread where justified.

### 4.2 Repository synchronization

- Persist ETag and Last-Modified validators per canonical repository/listing URL and relevant request context. Handle 304 without reparsing or reinstalling. Where unsupported, compare normalized manifest fingerprints.
- Reconcile additions, removals, metadata changes and artifact changes incrementally. A transient failure or malformed response must never be interpreted as an empty repository.
- Retain cached manifests for installed repositories; replace arbitrary entry caps with measured storage budgets and eviction policies.
- Use per-repository scheduling based on observed update frequency, active use, failures and server cache policy. Initial configurable intervals: 15–30 minutes for frequently changing repositories, 1–3 hours for regular changes, 6–12 hours for occasional changes and 24–72 hours for rare changes.
- Respect Retry-After, rate limits, per-host concurrency, exponential backoff and jitter. Manual refresh promotes work but does not bypass safety limits. Coalesce overlapping refreshes.
- Keep repository removals and user exclusions consistent; never silently reinstall excluded extensions or remove working installed artifacts solely because a listing failed.

### 4.3 Extension installation and updates

Pipeline: discover changes → download → verify → prepare → atomic commit → activate on demand → cleanup.

- Reuse the existing staged download and installation queues. Bound download, disk and translation concurrency independently under global budgets.
- Stream downloads and hashing; enforce archive size, integrity, compatibility and existing sandbox/security checks. A hash is not proof of publisher authenticity.
- Persist job state and staged artifact metadata so interrupted work can resume or safely restart. Resume partial transfers only when server validators and range support establish continuity.
- Deduplicate identical verified bytes using content-addressable storage while retaining separate extension identities, trust decisions and provenance.
- Cache translated artifacts by archive SHA-256, translator version, runtime generation and bridge ABI; invalidate only affected artifacts.
- Atomically switch installed versions after verification. Preserve a last-known-good version and recover after failed preparation or activation. Respect security revocations rather than rolling back to known unsafe versions.
- Pin artifact generations for in-flight operations; retire old generations only when safe. If concurrent generations are incompatible with the bridge, defer activation to a safe boundary.
- Batch registry persistence and publish incremental inventory changes. Do not restart the entire sidecar for each update unless unavoidable and documented.
- Support pause, cancellation, retry and per-item outcomes for bulk jobs. Cancellation must not interrupt an atomic commit.
- Treat binary delta updates as optional for controlled repositories only; do not require third-party format changes.

### 4.4 JVM and provider lifecycle

Maintain explicit available, installed, indexed, prepared, active, idle and unloaded states, plus failure/recovery status. Preserve enabled state separately.

- Reuse the existing sidecar supervisor and lazy activation; coalesce concurrent activation requests.
- Bound active provider residency and warm-up by measured memory pressure. Investigate classloader references, static registries, threads, callbacks and connection pools before implementing unloading. JVM class unloading is not guaranteed merely by dropping a reference.
- Where unloading is unsafe, use controlled sidecar recycling at quiescent boundaries with recovery and no disruption to active operations.
- Benchmark AppCDS for stable bridge dependencies, adaptive heap configuration and Java Flight Recorder profiling. Avoid a JVM per provider. Multiple worker JVMs and native-image conversion remain experimental, subject to compatibility and resource tests.

### 4.5 Global resource coordination

Prioritize playback/buffering and source resolution, then active searches and manual installs, then background downloads, automatic updates, repository refresh, warm-up and maintenance. Reserve capacity for interactive work and prevent starvation through fair scheduling and aging. Do not suspend active playback or corrupt downloads to reclaim resources.

Initial tunable limits (not measured optima):

| Work | Low resource | Balanced | Performance |
|---|---:|---:|---:|
| Provider searches | 4 | 8 | 16 |
| Repository requests | 2 | 4 | 8 |
| Extension downloads | 2 | 3 | 6 |
| Translation workers | 1 | 1 | 2 |
| Warm-up workers | 1 | 1 | 2 |

Adapt to CPU, available memory, event-loop delay, network failures and playback buffering. Apply hysteresis and bounded adjustments to prevent oscillation. Reuse existing settings and queue APIs; expose effective limits in diagnostics.

### 4.6 Search and source discovery

- Index declared capabilities, language, content type and scope; treat unknown capabilities conservatively. Respect explicit scopes, enabled states, exclusions and exhaustive mode.
- Rank eligible providers by relevance, historical success and latency. Dispatch in progressive waves, publish results immediately and continue remaining eligible work unless cancelled. Ranking changes order, not coverage.
- Share identical in-flight requests only across compatible scope, profile, privacy and version contexts. Use fair scheduling across sessions and per-host concurrency limits.
- Implement bounded adaptive timeouts, cooldowns and short-lived negative caching. Empty results are not failures; transient errors must not poison successful caches. Manual refresh bypasses stale result caches appropriately.
- Propagate cancellation through queues, network requests and sidecar RPC; discard late results from cancelled generations. Distinguish cancellation acknowledgement from actual resource release.
- Merge and deduplicate incrementally while preserving provider provenance and source variants. Persist successful results with provider-specific version and expiry information; refresh only affected results. Preserve source-link expiry and existing privacy rules.

### 4.7 Persistence and cache architecture

Keep preferences in existing JSON stores. Benchmark SQLite against current persistence for repository manifests, extension inventory, provider capabilities, analytics, job journal and search cache. Adopt only where measurements justify migration.

If adopted, use a dedicated database worker, WAL on supported local filesystems, short transactions, prepared statements, batched writes and indexed queries. Maintain schema migrations, backup/restore compatibility, profile isolation and crash recovery. Keep large archives and translated artifacts on disk, not in database blobs. Use transactional references and reconciliation for filesystem/database consistency.

Define memory, persistent metadata, artifact and HTTP cache budgets independently. Track hit rates, evictions, age and bytes. Preserve successful stale data on refresh failure; never treat expired playback links as valid. Cleanup must not delete referenced or leased artifacts. Migrate incrementally with rollback and data verification.

### 4.8 Renderer and IPC

- Virtualize large extension/repository tables and search results; lazy-load drilldowns and expensive screens.
- Send versioned inventory deltas and batch routine progress events (initial target 100–250 ms); deliver terminal states promptly. Recover from missed deltas with a fresh snapshot.
- Maintain incremental counters, stable IDs, memoized selectors and granular subscriptions. Avoid serializing or rerendering complete inventories for small changes.
- Keep bulk selection, filtering, sorting, navigation and cancellation responsive while background work runs. Show cached/stale status, runtime readiness, job progress and actionable failures.

## 5. Observability and performance acceptance

Extend existing startup and diagnostics tooling. Record startup stages, event-loop stalls, JVM startup/activation/translation duration, queue wait and execution time, cache hits, HTTP 304 ratio, bytes transferred, disk writes, IPC volume, CPU and memory by process. Keep diagnostics local by default and redact sensitive data.

Provisional targets for a packaged Windows build on a four-core, 8 GB RAM, SSD reference machine:

| Metric | Target |
|---|---|
| Warm interactive shell | p95 ≤ 1.5 s |
| Cold interactive shell (excluding provisioning) | p95 ≤ 3 s |
| Cached inventory after shell readiness | p95 ≤ 500 ms |
| Catalogue filtering at 5,000 providers | p95 ≤ 100 ms |
| Search dispatch when runtime ready | p95 ≤ 200 ms |
| Cancellation acknowledgement | p95 ≤ 250 ms |
| Routine main-thread stalls | No recurring stalls over 50 ms |
| Unchanged artifacts | Zero redundant downloads/translations when identity is established |
| Idle CPU after maintenance | Below 2%, measurement convention documented |
| Offline startup | Local navigation and cached inventory available |
| Update failure | Working version preserved |
| Playback during maintenance | No material regression against baseline |

Establish explicit memory and throughput budgets after baseline measurement. Third-party response times are not guaranteed; report local scheduling latency separately from network latency.

## 6. QA and regression matrix

Test 0, 50, 250, 500, 1,500, 3,000, 5,000 and 10,000 providers using deterministic fixtures plus representative real extensions. Measure cold/warm launch, idle/peak RAM, CPU, disk I/O, search latency, coverage, installation throughput and update throughput. Repeat runs and report median/p95, hardware, build and cache state.

Required scenarios: offline launch; unchanged manifests; one changed extension; bulk updates; malformed manifests; rate limiting; interrupted downloads; disk full; corrupted cache; failed activation; concurrent update/search/playback; sidecar crash; app restart during commit; cancellation; multiple search sessions; profile switching; exclusions; backup/restore; low-memory operation; repeated update cycles and memory leak detection. Test Windows first and verify supported macOS/Linux behavior. No regression in existing extension compatibility, source resolution, privacy or playback tests.

## 7. Delivery sequence

| Phase | Deliverables | Exit gate |
|---|---|---|
| 0 | Code audit, profiling and reproducible baseline | Bottlenecks quantified |
| 1 | Conditional requests, incremental reconciliation, cache retention, blocking I/O fixes | Unchanged work eliminated |
| 2 | Startup snapshot, selective warm-up, shared resource budgets | Responsive startup under load |
| 3 | Persistent staging, artifact deduplication, atomic updates, runtime lifecycle | Crash/restart and rollback tests pass |
| 4 | Search scheduling, incremental IPC and UI virtualization | Coverage preserved; UI targets met |
| 5 | Selective persistence modernization if justified | Migration and rollback verified |
| 6 | AppCDS, advanced profiling and optional isolation experiments | Measured benefit without regressions |

Each phase must ship independently behind appropriate migration/feature controls, include automated tests, before/after measurements and updated architecture documentation. Avoid a big-bang rewrite.

## 8. Non-goals and constraints

No mandatory central server, Redis, external database, per-provider JVM, upstream repository changes, automatic provider disabling for performance, or weakened security checks. Do not trade search completeness or playback stability for benchmark improvements. Keep architecture simple and reuse existing components.

## 9. References

- Electron performance: https://www.electronjs.org/docs/latest/tutorial/performance
- HTTP conditional requests: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Conditional_requests
- SQLite WAL: https://sqlite.org/wal.html
- Java 21 CDS: https://docs.oracle.com/en/java/javase/21/vm/class-data-sharing.html
- Node worker threads: https://nodejs.org/api/worker_threads.html
- Electron utility processes: https://www.electronjs.org/docs/latest/api/utility-process
- TanStack Virtual: https://tanstack.com/virtual/latest

## 10. Assumptions and open decisions

This specification is based on static project context and the preceding architecture assessment, not executed benchmarks. Current implementation details must be confirmed against the latest checkout. Proposed intervals, concurrency profiles, performance targets, SQLite adoption and JVM unloading strategy require engineering validation. No production code has been changed. Phase 0 is a prerequisite to finalizing numeric budgets and selecting optional technologies.
