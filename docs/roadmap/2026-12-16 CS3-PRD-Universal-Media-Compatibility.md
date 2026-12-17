# CS3 Product Requirements Document
## Universal Media Compatibility and Adaptive Stream Recovery

| Field | Value |
|---|---|
| Status | Partial implementation, developer opt-in via `CS3_MEDIA_COMPATIBILITY=1` |
| Date | 2026-12-16 |
| Product | CloudStream 3 Desktop (CS3) |
| Scope | Streaming, downloading, media inspection, transport, recovery and extensibility |
| Change policy | Additive, backward compatible, feature-gated |
| Proposed location | `docs/PRD/` (assign the next available number after checking the repository) |

### Implementation checkpoint, 2026-12-17

Phases 2 and 3 have working paths for selected opaque manifests and completed progressive MP4, Matroska and WebM downloads. The playback engine still owns preparation. The download queue alone can attest that a transfer finished. A successful local probe can change the route, while playback progress remains a separate outcome.

```mermaid
flowchart TD
    D[DownloadService finalizes file] --> E{Exact transfer size and eligible source?}
    E -->|Yes| R[In-memory receipt on live queue entry]
    P[Player requests preparation] --> I[Inspect source through existing lease and proxy]
    I -->|Usual playable route| A[Existing playback strategy]
    I -->|Restriction or unsupported source| F[Existing protected path or source recovery]
    I -->|Transport failure or renderer retry without ranges| M{Matching live receipt?}
    R --> M
    M -->|No| F
    M -->|Yes| V[Check file revision and bounded container structure]
    V -->|Rejected| F
    V -->|Eligible| L[Guarded local route and one ffprobe]
    L -->|Unmeasured| F
    L -->|Measured tracks| A
    A --> T[Renderer or native runtime reports actual playback]
```

**Viewer flow.** A full transfer may succeed even when the origin refuses seeks. If the viewer then plays that same source within 30 minutes, preparation can use the completed file automatically. An ordinary successful stream stays on its original route. If the viewer removes the download, changes profile or enters Incognito, new reads through the recovery route are refused. Clearing the flag and restarting removes automatic reuse without touching downloaded files.

Phase 4 now remembers verified in-app conversions on eligible progressive renderer retries. A match includes the signed request digest, profile, installed provider revision, stream characteristics and runtime signature. It can reorder automatic retry choices only. `verifiedRetry` in playback diagnostics identifies this choice. The seven-day, 128-record cache contains no source URLs, headers or executable instructions.

The opt-in handler accepts clear HLS master and media playlists and supported SegmentTemplate MPDs, including inline documents inside a single JSON object. Recovered masters allow up to 64 distinct same-origin child playlists. Preparation reads only the master. The player chooses the variants and the proxy validates each selected rendition on every reload. The proxy tests cover HLS media-sequence and discontinuity updates, dynamic DASH segment-number updates and refusal of changed destinations. FFmpeg fixtures decode wrapped VOD and separate video and audio renditions. Long-running player behavior and live adaptive switching remain release gates.

Player, track-change and trailer requests now own cancellable subscriptions. Identical probes share work until their final subscriber leaves. AC-12 has deterministic tests for withdrawal, quick reattachment and superseded refreshes. A synthetic 1,000-item inspection batch checks cancellation under an eight-worker limit.

The current rollout excludes partial transfers, fragmented MP4, unverified protection, old queue rows after restart and cross-URL matching. The next gates include more container fixtures, optional spooling, broader verified plans and release performance measurements. See [recovery checks](../troubleshooting/completed-media-recovery.md).

## 1. Product vision

Build a universal, provider-agnostic media compatibility layer on top of CS3's existing working streaming and downloading architecture. CS3 should identify what an authorized source actually contains, determine how to consume it, and recover from unfamiliar response structures, transport failures, container incompatibilities and codec limitations without requiring a new provider-specific branch for every website or extension.

The inspiration is the broad media recognition experience of Internet Download Manager (IDM): users should not need to understand file extensions, manifests, delivery protocols or codecs before using a media source. This is a product experience reference, not a claim that IDM can download every stream or defeat DRM.

The product should handle the broadest feasible range of authorized video, audio, live, on-demand and local media, including future formats once compatible parsers or runtimes become available. Every input should receive either a verified working plan or an actionable, accurate explanation of why it cannot be consumed. Unknown cryptography, unavailable keys, access restrictions, unsupported licensed DRM, unavailable bytes and unknown codecs cannot be guaranteed to work.

## 2. Problem statement

CS3 already supports most sources from its extension and repository ecosystem. Existing provider-specific compatibility logic has solved real problems, but adding such branches for each new provider is not scalable.

Recurring classes of problems include:

- A URL or response header declares an image, generic binary file or text resource, but its actual authorized payload is a valid media manifest or container.
- An extractor returns a nonstandard response envelope rather than a conventional media URL.
- A source downloads successfully but fails during playback due to request context, range behavior, demuxing, codec support or player selection.
- A manifest references multiple tracks, initialization data, relative URLs, changing live segments or separate audio and video representations.
- A previously valid source expires or changes its delivery format.
- A new provider uses a familiar protocol in an unfamiliar combination, or a genuinely new protocol requires a new capability.

The current success rate is an asset. The project must not regress successful sources while solving the remaining failures.

## 3. Existing architecture and constraints

The supplied project documentation (`AGENTS.md`, `overview.md`, `core-concepts.md`) describes the following existing mechanisms. These are the baseline to preserve; confirm them against the actual checked-out source before implementation.

| Existing component | Documented responsibility | Additive integration |
|---|---|---|
| `cs3/providerLinks.ts` | Parse provider-declared link types, DRM, playlist parts and track headers | Preserve original output; adapt into compatibility input only when required |
| `media/mediaInspector.ts` | Inspect actual manifests and use ffprobe for metadata | Reuse evidence and probing; do not create a rival classifier |
| `media/decisionEngine.ts` | Pure transformation selection based on media and capabilities | Reuse the existing strategy contract; add tested capabilities only where necessary |
| `media/playbackEngine.ts` | Inspect, decide, open and record playback telemetry | Host a gated recovery hook, not a separate player |
| `mediaProxy.ts` | Loopback transport, provider headers, HLS/DASH rewriting and ranges | Reuse existing routes and security boundaries |
| `mediaTranscoder.ts` | Live fragmented MP4 transformation and subtitle extraction | Reuse existing transformation execution |
| `media/mpvEngine.ts` | Native playback and control | Reuse native playback when appropriate |
| `downloadService.ts`, `mediaDownloadResolver.ts`, aria2/yt-dlp/HTTP engines | Download resolution and transfer | Share evidence through an adapter; verify actual resolver behavior in code |
| `sourceCache.ts`, playback session/recovery | Expiry-aware source caching and fallback | Reuse refresh, invalidation, retry and cancellation ownership |
| `electron/torrent/http.ts` | Shared outbound network abstraction | Keep existing proxy, DNS and transport settings |
| `storage/appStorage.ts`, privacy mode | Storage and private-session controls | Use existing storage lifecycle and privacy gates |

Existing documented transformation strategies include `DIRECT`, `REMUX_CONTAINER`, `AUDIO_TRANSCODE`, `VIDEO_TRANSCODE`, `FULL_TRANSCODE`, `HLS_NATIVE`, `DASH_REMUX`, `DASH_NATIVE`, `NATIVE_MPV`, `EME_NATIVE`.

Hard invariants:

1. `media:prepare` remains the only playback preparation authority. Renderers and native players receive prepared URLs, not new raw provider URL channels.
2. Provider-declared DRM and DASH signals retain their existing precedence; DRM sources must not enter ordinary clear-media probing or transformation paths.
3. Existing provider-specific handlers remain installed and retain their ordering and behavior.
4. Existing provider enablement, selected source scope, user profile, privacy mode, IPC isolation and network settings remain authoritative.
5. No global refactor of working request headers, proxy, downloader, player or native engine is a prerequisite.
6. Source code is the implementation truth. The supplied context bundle contains truncated excerpts, not a complete verified working tree.

## 4. Goals and non-goals

### Goals

- Recognize media by structural evidence, not naming conventions.
- Recover the same authorized media source before unnecessarily switching providers.
- Close the gap between downloadable and playable media.
- Support audio-only, video-only, multiplexed, multi-track, live, VOD and local/offline sources.
- Add protocol and container handlers independently of provider identities.
- Learn reusable compatibility strategies from verified outcomes without autonomous execution of untrusted code.
- Maintain detailed, redacted diagnostics and measurable compatibility outcomes.
- Preserve existing UX and playback performance.
- Maximum media and protocol coverage within existing runtime and licensing constraints. (Zero disappointment user expected). 

### Non-goals

- Replacing provider extensions, the JVM sidecar, source discovery, proxy, player or download engines.
- System-wide network interception, browser-wide surveillance or collection of unrelated browsing activity.
- Executing arbitrary scripts from media responses or blindly trying decryption algorithms.

## 5. Proposed architecture

Working name: Universal Media Compatibility Layer (UMCL). All new names are proposals, not existing modules.

```mermaid
flowchart TD
    A[Existing provider and source pipeline] --> B[Existing preparation or download resolver]
    B --> C{Existing path succeeds?}
    C -->|Yes| D[Existing player or downloader unchanged]
    C -->|Recoverable failure or explicit inspection| E[Compatibility coordinator]
    E --> F[Bounded evidence collection]
    F --> G[Content and protocol recognition]
    G --> H[Capability and authorization gate]
    H -->|Supported| I[Reusable handler registry]
    H -->|Unsupported or restricted| J[Typed failure]
    I --> K[Ranked recovery plans]
    K --> L[Existing proxy, inspector and decision engine]
    L --> M[Existing player or downloader]
    M --> N[Outcome verification]
    N -->|Success| O[Compatibility knowledge store]
    N -->|Recoverable failure within budget| K
    N -->|Exhausted| J
    J --> P[Existing source recovery or actionable error]
    O -. Validated hints .-> E
```

The normal path must incur no new network requests, probes, browser sessions or transformations. Only a cheap feature-gate/eligibility check is permitted. Compatibility work runs in the main process or isolated workers, not in React rendering. Prevent recursive re-entry when recovery calls the existing preparation pipeline.

### 5.1 Compatibility coordinator

A single owner of the additional workflow, shared by playback and download adapters. It receives the original source, operation, failure classification, existing probe evidence, authorized request context, deadline and cancellation signal. It selects applicable handlers, enforces budgets, deduplicates equivalent attempts and returns a verified plan or typed failure. It does not perform provider discovery itself.

### 5.2 Evidence collector

Collect only the evidence necessary to establish the media type and transport behavior:

- HTTP status, final origin and redirect metadata, content type, length, encoding and range capability.
- Bounded leading bytes, and additional ranges only when necessary and permitted.
- Existing probe results, stream/container metadata, manifest structure, track declarations and DRM indications.
- Evidence from an already authorized CS3 browser session or provider runtime, limited to the relevant media operation and explicitly permitted scope.
- Existing successful download transfer metadata and verified local-file inspection results where available.

Reuse existing requests and request context. A failed HEAD is not proof of an invalid source. Never require full file downloads merely to classify a stream. Do not log or persist raw session credentials, signed URLs or sensitive bodies.

### 5.3 Content recognition

Use deterministic structural checks followed by established parsers. MIME types and filename suffixes are hints only. A signature must be validated against surrounding structure; isolated magic bytes are insufficient.

Recognize valid HLS playlists, DASH MPDs, ISO BMFF/MP4 fragments, MPEG-TS, EBML/Matroska/WebM, common audio containers and supported response envelopes. Parse bounded JSON/XML/text using safe parsers. An explicit genuine image should remain an image. A malformed manifest must not be promoted to a playable source. An HTML error or authentication page must not be passed to a decoder as video.

For an authorized response named `media.jpg` or labelled `image/jpeg` that actually contains a well-formed clear-media playlist, identify it as a playlist by its structure, preserve its valid base URL and request context, and delegate to the existing manifest path. This requirement addresses incorrect or unconventional metadata, not evasion of intentional access controls.

### 5.4 Media handler registry

Select handlers using observed capabilities and structural signatures, not provider names. Each handler is versioned, declares input/output contracts and resource limits, and returns evidence rather than an unconditional success.

Proposed handler groups: response-envelope parser, manifest normalizer, container inspector, transport compatibility, engine selection, local-file/spool adapter and licensed DRM routing. The registry must support deterministic precedence, confidence thresholds, capability negotiation, handler isolation, timeouts, cancellation, rollback and fixture-based validation. Existing provider handlers remain separate legacy adapters.

### 5.5 Recovery planner

Build a bounded ordered set of candidate plans from verified evidence. Prefer minimal changes and original quality. Reuse existing decision engine rather than duplicating its codec matrix. Do not blindly try all possible handlers or all installed players.

### 5.6 Outcome verifier

A plan is not successful merely because a URL was returned or the server responded with HTTP 200. Verify playback by media readiness, decoded frames/audio progress and absence of immediate fatal errors. Verify downloads through existing completion and integrity rules, appropriate container/track inspection and expected length where available. A live stream is not a finite completed download.

## 6. Media support matrix

The table is a target capability matrix, not a claim of newly implemented support. Availability depends on the installed runtime, OS, source permissions and actual media characteristics.

| Family | Target handling |
|---|---|
| Progressive HTTP(S) | Direct playback, ranges, sequential reading, resume when validated |
| HLS VOD/event/live | Master/media playlists, alternate renditions, TS/fMP4, discontinuities, live window updates |
| MPEG-DASH | Static/dynamic MPD, multiple periods, separate audio/video, initialization and segment timelines |
| Containers | MP4/MOV, MKV/WebM, MPEG-TS, AVI, FLV, Ogg and other runtime-supported formats |
| Video codecs | H.264, HEVC, VP8/VP9, AV1, MPEG-2 and other available decoders; capability-driven selection |
| Audio | AAC, MP3, Opus, FLAC, Vorbis, PCM, AC-3/E-AC-3 and other available codecs; audio-only UI |
| Additional transports | RTSP/RTP, RTMP, UDP/SRT only when a supported runtime, explicit source authorization and network policy permit; later priority |
| Local/offline | Completed files, verified partial files, local manifests, downloaded tracks; no unnecessary network |
| Nonstandard envelopes | Safely parse documented or structurally validated response wrappers; no arbitrary script execution |
| Standard encryption | Supported standard media encryption with authorized key delivery and existing trusted runtime |
| DRM | Existing licensed EME/CDM route where available and permitted; otherwise explicit unsupported or restricted state |
| Unknown/new format | Typed unsupported result, reproducible sanitized fixture and future registry/runtime extension |

Support for every codec/container combination is not implied. Probe the actual runtime capabilities. Preserve subtitles, track language, alternate audio, timing, HDR/color metadata and seekability where the selected engine supports them. Do not silently drop tracks or downgrade quality.

## 7. Functional requirements

| ID | Requirement | Priority |
|---|---|---|
| FR-01 | Existing successful path bypasses UMCL; existing behavior unchanged with feature off | P0 |
| FR-02 | Recognize actual clear-media format despite inaccurate URL suffix or MIME declaration | P0 |
| FR-03 | Reuse existing inspection, proxy, network and transformation contracts | P0 |
| FR-04 | Preserve authorized request context across supported manifest/segment requests with origin-aware credential rules | P0 |
| FR-05 | Classify failures by layer and select only relevant recovery strategies | P0 |
| FR-06 | Share verified compatibility evidence between playback and download | P0 |
| FR-07 | Bound all requests, bytes, CPU, time, concurrent jobs and temporary disk use | P0 |
| FR-08 | Respect DRM declarations, access restrictions and license constraints | P0 |
| FR-09 | Support HLS/DASH live and VOD lifecycle, tracks and quality selection | P1 |
| FR-10 | Support verified progressive playback from authorized sequential or partial local data where feasible | P1 |
| FR-11 | Persist non-sensitive successful strategy knowledge and invalidate stale evidence | P1 |
| FR-12 | Provide structured diagnostics, recovery status and manual retry | P1 |
| FR-13 | Extend handler support without provider-specific core branches | P1 |
| FR-14 | Optional scoped observation of media metadata in an existing CS3 browser session | P2 |
| FR-15 | Signed, versioned compatibility packs with rollback after a security and packaging review | P2 |

## 8. Downloadable but not playable: shared recovery

Downloading and playback have different requirements. Download success proves that a transfer path retrieved bytes; it does not prove that the renderer can decode them, that seeking works, or that a media stream can start before the entire file is present.

For an authorized source that downloads successfully but fails to play:

1. Correlate download and playback attempts by source identity, revision and session context.
2. Compare observed request/response behavior, including range support, redirects and transport failures, without copying credentials to unrelated origins.
3. Reuse a compatible existing network/proxy route if the evidence supports it.
4. Inspect the verified media container and tracks using the existing inspector.
5. Select the existing native engine, lossless remux or necessary transcode according to measured capabilities.
6. If direct streaming remains impossible, optionally use a bounded local spool with playback from verified available bytes when the format supports it.
7. If the file requires unavailable indexes or cannot be decoded incrementally, offer playback after a verified download finishes. Do not pretend this is immediate streaming.
8. If recovery fails, pass a typed failure into existing source recovery. Refresh expired sources through their existing owner before switching providers.

Spool requirements: separate temporary data from user downloads, support cancellation, prevent duplicate transfer where feasible, enforce quotas and cleanup, expose seekability honestly, avoid reading unwritten ranges, verify identity before resume, and never store license-protected data in an unapproved manner.

## 9. Recovery decision matrix

| Evidence | Response |
|---|---|
| URL suffix/MIME disagrees with valid clear-media body | Use actual validated format and existing prepared stream route |
| HTTP 200 contains error HTML | Classify response error; do not decode or misreport success |
| Source expired (verified expiry or appropriate failure evidence) | Existing targeted refresh, then re-inspect |
| Authentication or entitlement required | Use supported legitimate authentication flow or stop |
| Rate limited | Respect Retry-After and retry budget |
| Valid media with unsupported Chromium decoder | Existing compatible native engine, remux or transcode |
| Supported codec but incompatible container | Prefer lossless remux where suitable |
| Separate audio/video tracks | Existing manifest-aware route or authorized assembly; preserve sync |
| No range support | Sequential playback when supported; restrict seeking; optional spool |
| Live segment temporarily missing | Existing live retry/window logic with bounded recovery |
| DRM declared or detected | Licensed DRM route only; no clear-media fallback |
| Unrecognized or proprietary encrypted payload | Report unsupported; require documented compatible implementation and authorized keys |
| Network offline | Use verified local data when available; otherwise report offline |
| Corrupt/truncated media | Verify retryability; never mark corrupt transfer complete |

Recovery must be monotonic: record each distinct strategy and failure; do not loop between two equivalent plans. Stop immediately on cancellation, access restriction, resource exhaustion or irreversible failure.

## 10. Learning and future extensibility

The system should get better with use through deterministic evidence, not speculative AI-based decoding.

### 10.1 Compatibility knowledge

Store handler ID/version, normalized protocol/container signature, runtime capability signature, operation, successful plan, failure category, confidence, observation count, last seen and expiration. Use existing source identity/cache where appropriate. Scope session-dependent results to the correct profile and authorized context. Avoid storing complete URLs, cookies, tokens, response bodies or keys in the knowledge store.

A verified success can prioritize a handler for subsequent equivalent inputs. It cannot override DRM, authorization, capability checks or fresh contradictory evidence. Failures caused by offline conditions, cancellation or temporary runtime errors must not become permanent format incompatibility. Invalidate hints when handler, runtime, extension revision or relevant source characteristics change.

### 10.2 Extensible compatibility packs

A future version may load signed, schema-validated declarative rules for already supported parser and transport primitives. Packs must not contain arbitrary executable JavaScript, shell commands, key extraction logic or unrestricted network requests. New genuinely unsupported codecs/protocols require reviewed runtime or parser updates, compatible licenses, tests and normal release controls. Never silently download or execute a decoder from an untrusted response.

### 10.3 Optional intelligent triage

An optional development-time assistant may group sanitized failures and propose reusable rules or tests. It must not receive secrets or raw protected media, generate executable runtime fixes automatically, or make authorization decisions. Runtime functionality should not depend on cloud AI availability or API charges.

## 11. Proposed contracts and boundaries

Illustrative TypeScript shapes only; align names and types with existing `TorrentResult`, `MediaMetadata`, `TransformationPlan` and playback contracts. Avoid parallel domain models when existing types suffice.

```ts
type MediaOperation = 'playback' | 'download' | 'inspect';

type CompatibilityEvidence = {
  format: string | 'unknown';
  confidence: 'verified' | 'probable' | 'unknown';
  protection: 'clear' | 'standard-encryption' | 'drm' | 'unknown';
  observations: string[];
};

type CompatibilityResult =
  | { status: 'resolved'; planId: string; evidence: CompatibilityEvidence }
  | { status: 'unsupported' | 'restricted' | 'failed' | 'cancelled'; reason: string };
```

A resolved plan ID refers to a main-process-owned, validated plan, not a renderer-accessible raw URL or a durable credential. The coordinator accepts an existing source reference, not arbitrary user-supplied network destinations through a new IPC surface. If a new IPC method is needed, update main handler, preload contract, shared types and renderer caller together.

Suggested new module boundary: `desktop/electron/media/compatibility/` with coordinator, registry, evidence, planner, outcome store and tests. Names are illustrative. First audit for overlapping modules and extend existing ownership rather than creating duplicate services.

## 12. Security, privacy and resource controls

- Treat all provider responses, manifests and media metadata as untrusted input. Use secure parsers with limits on nesting, entities, segment counts, redirects, decompression, allocations and recursion.
- Disable XML external entities and external DTD resolution. Never evaluate response text as code.
- Validate URL schemes, origins and destinations at every redirect and manifest child fetch. Prevent SSRF, DNS rebinding and unintended local/private-network access. Explicitly configured local media servers follow the existing authorized local-server policy.
- Do not forward authentication headers or cookies across origins without an existing explicit authorization policy. Preserve legitimate request context without global header overrides.
- Reuse existing loopback binding, route tokens and lifecycle. Never expose the compatibility service publicly.
- Isolate parsers and native processes where feasible; prevent shell injection, arbitrary file access and unmanaged child processes. Use trusted, verified runtime binaries.
- Use app-owned cache/temp storage; enforce quota, cleanup on cancellation/crash and private-mode non-persistence.
- Redact signed query strings, cookies, tokens, license payloads, keys and personal paths from logs and exported diagnostics.
- No background capture of unrelated browser activity. Optional browser observation is scoped to a user-authorized CS3 media session and respects existing isolation; observe only permitted media metadata, never extract DRM keys or protected decoded content.
- Treat restricted or uncertain protection as a gate; never route protected content into a clear-media spool or transcoder as a workaround.

## 13. Performance and scheduling

Proposed initial limits (engineering defaults to benchmark, not measured current behavior):

| Resource | Initial policy |
|---|---|
| Normal successful path | Zero added network requests or probes |
| Initial body evidence | Up to 64 KiB; stop earlier when sufficient |
| Expanded manifest/metadata | Up to 2 MiB total per classification, configurable for legitimate large manifests |
| Redirect depth | 5 within authorized network policy |
| Recovery attempts | Up to 3 distinct plans per source interaction, within existing global retry budget |
| Interactive inspection | 5-second soft deadline, 15-second hard deadline for added inspection; not a total playback/download limit |
| Concurrent extra inspections | 2 globally initially; per-origin limit 1; yield to active playback/download |
| Temporary spool | Configurable quota, suggested initial cap 512 MiB per session and 2 GiB globally; stop or switch to explicit download when exceeded |

Use single-flight for equivalent inspections within the same authorization context, subscriber-aware cancellation and existing scheduling ownership. Do not consume the entire source fallback budget in the new layer. A cancelled consumer must not terminate work still required by another consumer. User interface remains responsive throughout. Large authorized media transfers are governed by existing download policies, not the small inspection-byte limit.

## 14. UI and diagnostics

Do not redesign the current UI. Add unobtrusive status only when recovery is active, and optional developer diagnostics. Standard-mode copy should communicate useful progress without exposing internal machinery.

```text
Player
  Preparing media...
  Checking compatibility with this source
  Trying an alternative playback method
  [Cancel]

If recovery cannot finish:
  This source can be downloaded, but cannot currently be streamed.
  [Download] [Try another source] [Details]
```

Only offer Download if authorized and actually available. For DRM or access restrictions use accurate messages rather than generic playback failures. For audio-only media, use audio progress rather than waiting for video frames. For live media show live state and honest seek window.

Developer diagnostics should extend existing playback telemetry with correlation ID, original classification, evidence summary, handler/version, recovery reason, chosen plan, engine, elapsed time, bytes inspected, attempt count and verified outcome. Export current failure or full trace through existing redaction and deduplication mechanisms. Distinguish provider extraction failure, transport, format recognition, codec, player, authorization, runtime and internal errors. Do not penalize provider ranking for app-side incompatibilities without evidence.

## 15. Test plan and acceptance criteria

Use deterministic local HTTP fixtures, generated or openly licensed media, test accounts where authorized, and the existing real-runtime test harness. Never rely exclusively on unstable third-party links. Freeze a baseline of existing playback/download fixtures before changing integration points.

| ID | Test | Expected result |
|---|---|---|
| AC-01 | Existing working sources with feature off/on | Same route, result and request count; no additional inspection |
| AC-02 | Clear HLS/DASH manifest served as `.jpg` or generic binary | Correct structural classification and authorized playback |
| AC-03 | Actual JPEG and HTML error fixtures | Neither misclassified as playable media |
| AC-04 | Malformed, huge, recursive or compressed malicious manifest | Bounded rejection; no crash or unapproved requests |
| AC-05 | Valid MKV/unsupported renderer codec | Compatible existing engine or transformation; actual decoded playback |
| AC-06 | Download works, renderer fails due to a reproducible transport difference | Verified recovery or accurate explanation; no credential leakage |
| AC-07 | Range unsupported / index at end | Honest sequential/seek behavior or download-first option |
| AC-08 | HLS live, DASH dynamic, discontinuities and separate tracks | Stable playback within supported runtime; correct track and live-window semantics |
| AC-09 | Audio-only and offline media | Audio progress; offline file plays without network |
| AC-10 | Expired source, 429, transient timeout, cancellation | Correct typed handling, bounded retries, no infinite loops |
| AC-11 | DRM, unauthorized source and unknown encryption | Licensed path when supported; otherwise explicit restricted/unsupported result |
| AC-12 | Two consumers of same authorized source | Deduplicated inspection; correct cancellation ownership |
| AC-13 | Cross-profile, private mode, redirects and internal destinations | No secret leakage, cross-profile cache reuse or unauthorized network access |
| AC-14 | New provider using known supported media structure | No provider-name condition required |
| AC-15 | Runtime/handler update and stale hint | Invalidated hint, correct fresh decision |
| AC-16 | App restart, crash and feature rollback | No orphan processes, uncontrolled temporary files or corrupted download state |
| AC-17 | 1000+ registered providers with playback recovery | No provider-wide fan-out introduced by UMCL; UI and active transfers remain responsive |

### Release quality gates

- All existing relevant test suites pass; no known regression in baseline successful playback/download fixtures.
- 100% pass on new deterministic P0 compatibility and security fixtures.
- Zero extra media network requests on the successful legacy path in instrumented tests.
- No protected-content bypass, secret exposure, uncontrolled retry or unauthorized destination in adversarial tests.
- Measure p50/p95 time to first frame/audio, CPU, RSS, disk and request counts before/after; proposed normal-path p95 overhead target is at most 5%, subject to baseline measurement.
- Track recovery success among eligible previously failed sources, not all arbitrary URLs. Establish a baseline from a representative authorized failure corpus before setting a numerical recovery target.

## 16. Implementation milestones

| Phase | Deliverables | Exit gate |
|---|---|---|
| 0. Audit | Map current media inspection, resolver, recovery, proxy and provider-specific logic; collect baseline fixtures and failures | Confirm actual source contracts; identify minimal safe hooks |
| 1. Foundations | Feature flag, coordinator, typed failures, bounded evidence, deterministic registry, diagnostic correlation | Legacy parity and security tests pass |
| 2. Compatibility | False MIME/suffix fixtures, supported envelope handling, manifest recognition, existing decision-engine integration | New fixtures produce verified playback/download |
| 3. Shared recovery | Download/playback evidence adapters, targeted recovery, optional bounded spool | Reproduce and resolve eligible download-vs-play failures |
| 4. Adaptive knowledge | Persistent validated hints, invalidation, privacy, single-flight, metrics | No incorrect reuse, no private-session persistence |
| 5. Advanced extensibility | Additional supported protocols, scoped browser observation if justified, signed rule-pack proposal | Security, licensing and performance review |
| 6. Rollout | Developer opt-in, controlled rollout, default enable only after evidence, rollback | Quality gates and documented support matrix |

Each phase must be independently shippable or disableable. Feature flag defaults off during development; the release decision to enable it is based on verified test results. Do not migrate/remove existing provider-specific handlers in this PRD. Any future consolidation requires its own parity review.

## 17. Engineering deliverables

- Implemented compatibility layer integrated with existing preparation and download ownership.
- Deterministic handler registry, typed evidence and recovery outcomes.
- Automated unit, integration, security, runtime and regression fixtures.
- Actual supported format/capability matrix per runtime and platform.
- Redacted diagnostics, performance comparison, failure corpus and rollout/rollback controls.
- Updated architecture, media, download, troubleshooting and agent documentation. Document actual code and observed behavior, not aspirational support as current fact.

## 18. Definition of done

CS3 can recognize and consume supported authorized media regardless of misleading names or conventional provider formatting; recover eligible same-source failures using existing engines; share verified compatibility knowledge across streaming and downloading; and add new media capabilities without per-provider core branches. Previously working sources behave as before. Unsupported or restricted inputs fail safely with a specific reason and appropriate user action. All quality gates pass and the feature can be disabled without changing existing user data or streaming behavior.

## 19. Assumptions, limitations and decisions requiring verification

- This is a proposed PRD, not an implementation or a live runtime compatibility audit.
- Existing component names and invariants come from the supplied `AGENTS.md`, `core-concepts.md`, `overview.md` and the December 15 project context inventory. The inventory includes truncated source excerpts and worktree/build artifacts; verify the canonical checkout before coding.
- The UMCL name, module location, priorities, deadlines, concurrency limits, spool quotas, performance targets and staged rollout are proposed defaults, not user-approved or measured values.
- Browser observation and downloadable compatibility packs are optional later phases, not prerequisites.
- No system can guarantee consumption of every possible future payload or encryption scheme. Licensed DRM, legitimate authentication and available decoders are hard dependencies; unsupported or unauthorized sources must fail safely.
- No repository code or existing documentation has been modified by producing this standalone PRD.


## 20. Aggressive Interoperability and User-Context Evasion

### 20.1 The "Zero Friction" Doctrine
CS3 operates on the principle that artificial provider-side barriers—such as anti-bot Web Application Firewalls (WAFs), IP-based rate limiting, User-Agent discrimination, referer enforcement, and regional IP restrictions—are technical hurdles to be solved, not valid reasons for playback failure. The application functions as an advanced, user-directed agent. If a user has identified a source, CS3 will employ aggressive evasion, format-shifting, and local spooling to ensure the media plays. The end-user's intent to consume media is paramount; provider friction is treated as a bug in the delivery mechanism, not a hard stop.

### 20.2 User-Context Shielding (Legal & Architectural Posture)
To achieve near 100% playback success while maintaining a legally defensible "neutral agent" posture, CS3 relies on **User-Supplied Context**. The application itself does not host, distribute, or cryptographically crack protected media. Instead, it acts as a highly capable conduit for the user's authorized environment.
*   **Network Onus:** Users can inject their own residential proxies, VPNs, and SOCKS5 chains. If a provider geo-blocks a stream, CS3 routes the request through the user's provided proxy, placing the legal and network onus on the user's authorized environment.
*   **Session Persistence:** Users can manually inject or capture session cookies, bearer tokens, and clearance credentials. CS3 preserves these across restarts and applies them strictly to the target origin.
*   **Fair Use & Interoperability:** Bypassing anti-bot mechanisms and spooling streams for local playback are framed as essential interoperability features for format-shifting, time-shifting, and personal archiving. The app relies on the user's right to view the web as they see it through their own network path and credentials.

### 20.3 Technical Evasion Mechanisms
The Compatibility Coordinator includes a dedicated **Evasion & Context Layer** designed to defeat non-cryptographic access controls without requiring provider-specific code branches:
1.  **Stealth Browser Automation:** For sources protected by JavaScript challenges (e.g., Cloudflare, Akamai, DataDome), the system spins up isolated, headless browser workers (e.g., Playwright with stealth plugins). These workers solve challenges, extract clearance cookies, and pass them to the media proxy without blocking the main thread.
2.  **TLS & Header Fingerprinting:** The network layer dynamically rotates User-Agents, Accept-Language headers, and TLS fingerprints (JA3/JA4) to mimic legitimate, mainstream browsers, preventing silent drops or `403 Forbidden` errors from basic anti-scraping scripts.
3.  **Adaptive Retry & Jitter:** When encountering rate limits (`429 Too Many Requests`) or transient IP bans, the system applies exponential jitter, header randomization, and automatic failover to user-provided proxy pools. It never permanently fails a source due to IP reputation.
4.  **Proprietary Obfuscation Unpacking:** If a stream uses non-standard, non-DRM packing or XOR obfuscation to deter casual scraping, the system attempts deterministic unpacking as a format-compatibility step before playback.

### 20.4 Handling Cryptographic DRM
CS3 draws a strict line between artificial web-scraping barriers and licensed cryptographic DRM (e.g., Widevine, PlayReady, FairPlay).
*   **No Key Extraction:** CS3 will not attempt to illegally reverse-engineer, emulate, or extract licensed cryptographic keys.
*   **OS-Level Routing:** Protected streams are aggressively routed through the host OS's native, licensed Content Decryption Module (CDM) via Encrypted Media Extensions (EME), or through user-provided local proxy decoders.
*   **Fail-Safe:** If a required licensed CDM is unavailable on the host OS and the user has not provided a decryption proxy, the app fails safely with a specific "Licensed Decoder Required" message, rather than attempting illegal circumvention.

### 20.5 Transparent Evasion UX
When the app is actively bypassing artificial restrictions to secure the user's media, the UI must reflect this effort to build trust, demonstrate value, and prevent the user from assuming the app is "broken."
*   **Status Indicators:**
    *   *"Bypassing provider access restrictions..."*
    *   *"Solving network challenge (Attempt 1 of 3)..."*
    *   *"Routing through your configured proxy..."*
*   **No Generic Failures:** The UI must never show a generic "Source Unavailable" or "403 Forbidden" error if the app is still attempting to bypass a block. Failure is only reported when all evasion tactics, user-proxies, and OS-level decoders have been exhausted.

### 20.6 Evasion Acceptance Criteria

| ID | Test | Expected result |
|---|---|---|
| EV-01 | Source protected by Cloudflare JS Challenge | Stealth browser worker solves challenge, extracts cookie, and playback begins without user intervention. |
| EV-02 | Source blocks default Datacenter IP | Request automatically routes through user-configured residential proxy; playback succeeds. |
| EV-03 | Source requires specific Referer/Origin headers | Headers are dynamically spoofed or inherited from the stealth browser context; `403` is avoided. |
| EV-04 | Source enforces strict TLS Fingerprinting (JA3) | Network layer rotates TLS fingerprint to match mainstream Chrome/Firefox; connection is accepted. |
| EV-05 | Widevine/PlayReady DRM detected | Stream is routed to host OS native CDM; no illegal key extraction is attempted. |
| EV-06 | Provider updates anti-bot WAF | App relies on generic stealth-browser heuristics rather than requiring a core app update to restore access. |
