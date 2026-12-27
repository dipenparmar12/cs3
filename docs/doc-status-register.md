# Documentation status register

Generated 2026-12-17 (209 files); 16 rows added 2026-12-22, when the 36 documents whose subject had changed also got a dated note. Each row says what kind of document it is and how many file names it cites that do not exist in this repository. Code is the source of truth; a document with missing names is kept as written, annotated with a status banner, so the history stays readable.

Categories: active (kept current), prd-reference, built-prd, proposal, issue, audit, field-note, upstream.

| Category | Meaning |
|---|---|
| active | Kept current; fix when code changes (24 files) |
| prd-reference | Android-era spec; desktop status lives in ROADMAP (31 files) |
| field-note | Dated post-mortem (5 files) |
| audit | Dated audit, history (4 files) |
| upstream | Android app reference; describes upstream code (34 files) |
| built-prd | Built feature spec, history (25 files) |
| issue | Filed issue, history (30 files) |
| proposal | Plan; may describe files never built (71 files) |

## Active files that still cite names

These names are correct. They are files the build or the app generates at run time, not source files:

- `AGENTS.md`, `CLAUDE.md`: `causes.json`, `extractors.json`, `summary.md` (audit run outputs), `runtime-stamp.json`, `cs3-catalogue-cache.json` (runtime copy and caches), `dist-electron/preload.cjs` (build output), `RepositoryManager.kt` (upstream Android).
- `docs/release/distribution.md`: `CS3-sbom.cdx.json` (release output), `runtime-stamp.json`.
- `docs/troubleshooting/chromium-lock-and-cache-errors.md`: `.cs3-owned.json` (marker the app writes in its own folders).
- `docs/agents/extensions.md`: `plugins.json`, `manifest.json`, `repo.json` (remote repository formats, not local files).
- `docs/agents/doc-code-conflicts.md`: names of superseded files, listed on purpose.
- `docs/CHANGELOG.md`: history; removed components are named as they were when changed.
- `sidecar/README.md`: fixed in this pass. The Windows launcher now closes the two sandbox gaps the sidecar lists.

`.temp/` is untracked scratch output and is not part of the repository's documentation, so it has no rows here.

## All files

| File | Category | Missing names | Examples |
|---|---|---:|---|
| .agents/skills/cs3-architecture-simplifier/SKILL.md | active | 0 |  |
| .claude/skills/cs3-architecture-simplifier/SKILL.md | active | 0 |  |
| .github/copilot-instructions.md | active | 0 |  |
| .github/release-notes.md | active | 0 |  |
| AGENTS.md | active | 11 | causes.json, extractors.json, dist-electron/preload.cjs, cs3-link-stamp.json, runtime-stamp.json |
| CLAUDE.md | active | 11 | causes.json, extractors.json, dist-electron/preload.cjs, cs3-link-stamp.json, runtime-stamp.json |
| PRIVACY.md | active | 0 |  |
| README.md | active | 0 |  |
| THIRD-PARTY-NOTICES.md | active | 0 |  |
| desktop/README.md | active | 0 |  |
| docs/CHANGELOG.md | active | 3 | BulkActionBar.tsx, SourceTree.tsx, ProvenancePanel.tsx |
| docs/PRD/00-index.md | prd-reference | 0 |  |
| docs/PRD/01-executive-summary.md | prd-reference | 1 | app/.../ui/player/UpdatedMatroskaExtractor.kt |
| docs/PRD/02-system-architecture.md | prd-reference | 2 | WebViewResolver.jvm.kt, manifest.json |
| docs/PRD/03-feature-specifications.md | prd-reference | 36 | app/.../utils/BiometricAuthenticator.kt, app/.../ui/home/HomeViewModel.kt, HomeFragment.kt, ui/search/SearchSuggestionApi.kt, ui/search/SyncSearchViewModel.kt |
| docs/PRD/04-utility-specifications.md | prd-reference | 19 | library/.../MainAPI.kt, app/.../utils/downloader/DownloadFileManagement.kt, SubtitleHelperPlatform.kt, library/.../utils/SubtitleHelper.kt, library/src/webMain/.../SubtitleHelperPlatform.web.kt |
| docs/PRD/05-library-dependencies.md | prd-reference | 0 |  |
| docs/PRD/06-data-models.md | prd-reference | 0 |  |
| docs/PRD/07-apis-and-contracts.md | prd-reference | 1 | manifest.json |
| docs/PRD/08-ui-and-interactions.md | prd-reference | 0 |  |
| docs/PRD/09-user-workflows.md | prd-reference | 0 |  |
| docs/PRD/10-user-personas.md | prd-reference | 0 |  |
| docs/PRD/11-security-and-compliance.md | prd-reference | 0 |  |
| docs/PRD/12-performance-and-limits.md | prd-reference | 0 |  |
| docs/PRD/13-testing-and-qa.md | prd-reference | 1 | hash-vectors.json |
| docs/PRD/14-deployment-and-ci.md | prd-reference | 6 | pull_request.yml, prerelease.yml, build_to_archive.yml, instrumented-tests.yml, generate_dokka.yml |
| docs/PRD/15-upgrade-and-modernization.md | prd-reference | 0 |  |
| docs/PRD/16-implementation-plan.md | prd-reference | 1 | hash-vectors.json |
| docs/PRD/17-acceptance-criteria.md | prd-reference | 0 |  |
| docs/PRD/18-technical-reference.md | prd-reference | 1 | MainAPI.kt |
| docs/PRD/19-development-history.md | prd-reference | 0 |  |
| docs/PRD/20-limitations-and-constraints.md | prd-reference | 5 | app/.../utils/CastHelper.kt, app/.../ui/player/PlayerGestureHelper.kt, app/.../utils/TvChannelUtils.kt, app/.../ui/player/UpdatedMatroskaExtractor.kt, app/.../ui/player/PreviewGenerator.kt |
| docs/PRD/21-open-issues-and-assumptions.md | prd-reference | 5 | BackupUtils.kt, ResultViewModel2.kt, RepositoryManager.kt, MainAPI.kt, CustomSubtitleDecoderFactory.kt |
| docs/PRD/22-contributor-guide.md | prd-reference | 11 | app/.../utils/BackupUtils.kt, app/.../ui/result/ResultViewModel2.kt, library/.../MainAPI.kt, library/.../utils/ExtractorApi.kt, app/.../plugins/RepositoryManager.kt |
| docs/PRD/24-feature-parity-matrix.md | prd-reference | 0 |  |
| docs/PRD/25-data-portability-and-migration.md | prd-reference | 0 |  |
| docs/PRD/26-electron-desktop-requirements.md | prd-reference | 0 |  |
| docs/PRD/27-plugin-and-extension-architecture.md | prd-reference | 1 | manifest.json |
| docs/PRD/28-media-playback-requirements.md | prd-reference | 1 | Torrent.kt |
| docs/PRD/29-platform-compatibility.md | prd-reference | 0 |  |
| docs/PRD/30-migration-test-cases.md | prd-reference | 0 |  |
| docs/PRD/init.md | prd-reference | 0 |  |
| docs/agents/design-system.md | active | 0 |  |
| docs/agents/doc-code-conflicts.md | active | 4 | RepositoryManager.kt, cs3ArchiveLoader.ts, jvmProviderBridge.ts, mpvSurface.ts |
| docs/agents/extensions.md | active | 5 | manifest.json, plugins.json, master/repo.json, builds/repo.json, builds/plugins.json |
| docs/agents/field-notes/extensions.md | field-note | 6 | plugins.json, manifest.json, master/repo.json, builds/repo.json, builds/plugins.json |
| docs/agents/field-notes/media.md | field-note | 0 |  |
| docs/agents/field-notes/metadata.md | field-note | 0 |  |
| docs/agents/field-notes/search.md | field-note | 0 |  |
| docs/agents/field-notes/ui.md | field-note | 0 |  |
| docs/agents/library-and-ui.md | active | 0 |  |
| docs/agents/media.md | active | 0 |  |
| docs/agents/torrents-and-search.md | active | 0 |  |
| docs/audits/2026-10-14-codebase-audit.md | audit | 1 | preload.cjs |
| docs/audits/2026-10-14-cs3-codebase-audit-report.md | audit | 1 | cs3_datastore.json |
| docs/audits/2026-12-end-to-end-audit-requirements.md | audit | 1 | dist-electron/preload.cjs |
| docs/audits/application-reliability-2026-12-06.md | audit | 0 |  |
| docs/doc-status-register.md | active | 11 | causes.json, extractors.json, runtime-stamp.json, cs3-catalogue-cache.json, dist-electron/preload.cjs |
| docs/docs_cs3/README.md | upstream | 0 |  |
| docs/docs_cs3/VERIFICATION.md | upstream | 1 | manifest.json |
| docs/docs_cs3/ai/coding-agent-guide.md | upstream | 0 |  |
| docs/docs_cs3/android/01_executive_summary_and_purpose.md | upstream | 0 |  |
| docs/docs_cs3/android/02_architecture_and_modules.md | upstream | 4 | APIRepository.kt, AuthRepo.kt, MainAPI.kt, BasePlugin.kt |
| docs/docs_cs3/android/03_extension_and_plugin_system.md | upstream | 3 | manifest.json, RepositoryManager.kt, plugins.json |
| docs/docs_cs3/android/04_ui_and_presentation_layer.md | upstream | 11 | AccountSelectActivity.kt, UIHelper.kt, TvChannelUtils.kt, BiometricAuthenticator.kt, HomeFragment.kt |
| docs/docs_cs3/android/05_playback_media_and_torrent_engine.md | upstream | 4 | PlayerActivity.kt, DownloadedPlayerActivity.kt, CastHelper.kt, CastOptionsProvider.kt |
| docs/docs_cs3/android/06_trackers_sync_and_data_persistence.md | upstream | 9 | SafeFile.kt, AccountManager.kt, AccountSelectActivity.kt, BiometricAuthenticator.kt, MALApi.kt |
| docs/docs_cs3/android/07_security_services_and_utilities.md | upstream | 10 | InAppUpdater.kt, PackageInstaller.kt, services/PackageInstallerService.kt, utils/PackageInstaller.kt, VideoDownloadService.kt |
| docs/docs_cs3/android/08_key_files_and_codebase_reference.md | upstream | 26 | library/src/commonMain/kotlin/com/lagradost/cloudstream3/MainAPI.kt, library/src/commonMain/kotlin/com/lagradost/cloudstream3/plugins/BasePlugin.kt, library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/ExtractorApi.kt, library/src/commonMain/kotlin/com/lagradost/cloudstream3/APIHolder.kt, library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/AppUtils.kt |
| docs/docs_cs3/android/09_ci_cd_devops_and_future_roadmap.md | upstream | 6 | .github/workflows/prerelease.yml, .github/workflows/build_to_archive.yml, .github/workflows/update_locales.yml, .github/workflows/generate_dokka.yml, .github/workflows/instrumented-tests.yml |
| docs/docs_cs3/android/VERIFICATION_REPORT.md | upstream | 23 | plugins.json, AccountSelectActivity.kt, UIHelper.kt, PlayerActivity.kt, DownloadedPlayerActivity.kt |
| docs/docs_cs3/architecture/api-services.md | upstream | 4 | cs3_datastore.json, cs3-provider-analytics.json, cs3-diagnostics.json, cs3-extension-issues.json |
| docs/docs_cs3/architecture/caching.md | upstream | 12 | cs3-detail-cache.json, page-snapshots.json, cs3-discovery-cache.json, cs3-catalogue-cache.json, cs3-repository-listings.json |
| docs/docs_cs3/architecture/core-concepts.md | upstream | 3 | repo.json, plugins.json, repos.json |
| docs/docs_cs3/architecture/downloading.md | upstream | 0 |  |
| docs/docs_cs3/architecture/extensions.md | upstream | 3 | manifest.json, cs3-provider-registry.json, runtime-stamp.json |
| docs/docs_cs3/architecture/overview.md | upstream | 2 | cs3_datastore.json, cs3-provider-registry.json |
| docs/docs_cs3/architecture/persistence.md | upstream | 7 | cs3_datastore.json, page-snapshots.json, saved-searches.json, dht-nodes.json, runtime-stamp.json |
| docs/docs_cs3/architecture/player.md | upstream | 0 |  |
| docs/docs_cs3/architecture/providers.md | upstream | 1 | plugins.json |
| docs/docs_cs3/architecture/repositories.md | upstream | 3 | repo.json, plugins.json, cs3-repository-listings.json |
| docs/docs_cs3/architecture/search.md | upstream | 5 | saved-searches.json, cs3-catalogue-cache.json, cs3-ratings-cache.json, cs3-related-media-cache.json, cs3-metadata-cache.json |
| docs/docs_cs3/architecture/streaming.md | upstream | 1 | cs3-provider-registry.json |
| docs/docs_cs3/debugging/overview.md | upstream | 3 | cs3-diagnostics.json, cs3-extension-issues.json, cs3-provider-analytics.json |
| docs/docs_cs3/debugging/troubleshooting.md | upstream | 1 | cs3-extension-issues.json |
| docs/docs_cs3/development/conventions.md | upstream | 0 |  |
| docs/docs_cs3/development/setup.md | upstream | 0 |  |
| docs/docs_cs3/development/testing.md | upstream | 0 |  |
| docs/docs_cs3/ui/components.md | upstream | 1 | BulkActionBar.tsx |
| docs/docs_cs3/ui/overview.md | upstream | 0 |  |
| docs/docs_cs3/ui/screens.md | upstream | 0 |  |
| docs/docs_cs3/ui/wireframes.md | upstream | 0 |  |
| docs/done/2026-10-051-App-updates-prd-info.md | built-prd | 0 |  |
| docs/done/2026-10-052-Fast Application Startup and Persistent Extension Data Cache.md | built-prd | 0 |  |
| docs/done/2026-10-052-Multi-Source Media Ratings in Details View.md | built-prd | 0 |  |
| docs/done/2026-10-052-hide only the NSFW-adult related extensions.md | built-prd | 0 |  |
| docs/done/2026-10-06-On-Demand Movie Reviews, Explanations and Related Media.md | built-prd | 0 |  |
| docs/done/2026-10-Advanced Metadata Search for Actors-Directors-Writers-Producers-and-Studios.md | built-prd | 0 |  |
| docs/done/2026-10-Comprehensive NSFW Content Privacy and Visibility Protection.md | built-prd | 0 |  |
| docs/done/2026-10-extensions-profile-misc-updates.md | built-prd | 0 |  |
| docs/done/2026-10-search-sources-CS3 Source Profiles.md | built-prd | 0 |  |
| docs/done/31-cs3-dropin-compatibility.md | built-prd | 8 | library/src/jvmMain/kotlin/com/lagradost/api/Log.kt, library/src/jvmMain/kotlin/com/lagradost/api/ContextHelper.jvm.kt, library/src/jvmMain/kotlin/com/lagradost/cloudstream3/network/WebViewResolver.jvm.kt, library/src/jvmMain/kotlin/com/lagradost/cloudstream3/utils/Coroutines.jvm.kt, library/src/jvmMain/kotlin/com/lagradost/cloudstream3/utils/SubtitleHelperPlatform.jvm.kt |
| docs/done/32-cs3-desktop-feature-additions.md | built-prd | 2 | cs3_datastore.json, cs3_datastore_snapshot.json |
| docs/done/33-cs3-desktop-current-architecture-and-implementation.md | built-prd | 4 | cs3_datastore.json, nativeProviders/stremio.ts, runtime-stamp.json, cs3_datastore_snapshot.json |
| docs/done/34-torrent-search-streaming-and-download-architecture.md | built-prd | 1 | electron/torrent/indexers/directSources.ts |
| docs/done/35-phase1-translation-spike-results.md | built-prd | 1 | org.json |
| docs/done/36-enabling-provider-execution.md | built-prd | 2 | WebViewResolver.jvm.kt, repo.json |
| docs/done/37-universal-media-compatibility-and-adaptive-playback-engine.md | built-prd | 1 | UpdatedMatroskaExtractor.kt |
| docs/done/46-extended-metadata-and-multi-source-title-enrichment.md | built-prd | 2 | src/components/CastList.tsx, src/components/TriviaSection.tsx |
| docs/done/47-native-providers-and-ott-platform-catalog-engine.md | built-prd | 3 | nativeProviders/stremio.ts, manifest.json, cs3_datastore.json |
| docs/done/48-multi-engine-download-and-verified-resume-subsystem.md | built-prd | 0 |  |
| docs/done/49-security-anti-bot-challenge-and-session-interception.md | built-prd | 1 | cs3_datastore.json |
| docs/done/50-runtime-provisioning-sidecar-lifecycle-and-extension-recovery.md | built-prd | 1 | runtime-stamp.json |
| docs/done/51-push-search-multi-profile-scope-and-aggregation-engine.md | built-prd | 1 | cs3_datastore.json |
| docs/done/52-custom-repositories.md | built-prd | 4 | electron/customRepositories.test.mts, electron/cs3/customRepositories.ts, customRepositories.test.mts, cs3/customRepositories.ts |
| docs/done/52-incognito-mode-private-streaming.md | built-prd | 0 |  |
| docs/done/54-regional-content-onboarding.md | built-prd | 1 | plugins.json |
| docs/issues/2026-11-11-28-prd-settings-navigation-and-user-experience.md | issue | 0 |  |
| docs/issues/2026-11-11-29-prd-subtitle-module-ux-interactive-controls.md | issue | 0 |  |
| docs/issues/2026-11-23-30-prd-trailer-experience-source-discovery-automatic-source.md | issue | 0 |  |
| docs/issues/2026-12-05-31-comprehensive-application-audit-bug-hunting-reliability-and.md | issue | 0 |  |
| docs/issues/2026-12-06-32-web-server-deployment-browser-first-architecture-vps.md | issue | 0 |  |
| docs/issues/2026-12-06-33-end-to-end-application-audit-requirements-17-domain.md | issue | 0 |  |
| docs/issues/2026-12-06-34-source-discovery-consistency-player-source-panel-ux-multi.md | issue | 0 |  |
| docs/issues/2026-12-08-35-comprehensive-application-wide-audit-quality-assurance-and.md | issue | 0 |  |
| docs/issues/2026-12-12-36-prd-application-observability-sentry-integration-and-google.md | issue | 0 |  |
| docs/issues/2026-12-12-37-cross-platform-binary-downloads-apple-silicon-packaging.md | issue | 0 |  |
| docs/issues/2026-12-12-38-application-analytics-community-feedback-and-provider.md | issue | 0 |  |
| docs/issues/2026-12-14-39-task-optimize-player-seeking-timeline-navigation-and.md | issue | 0 |  |
| docs/issues/2026-12-14-40-issue-is-trailer-player-video.md | issue | 0 |  |
| docs/issues/2026-12-15-41-extension-management-screen-complete-ui-ux.md | issue | 0 |  |
| docs/issues/2026-12-15-42-cs3-desktop-extensions-manager.md | issue | 0 |  |
| docs/issues/2026-12-15-43-extensions-updates-download-in-a.md | issue | 0 |  |
| docs/issues/2026-12-16-44-feat-in-player-choose-source-to-play-stream-current.md | issue | 0 |  |
| docs/issues/2026-12-16-45-in-appplayer-show-internet-speed-and-downlaoded-content.md | issue | 0 |  |
| docs/issues/2026-12-16-46-prd-unified-bulk-downloader-and-intelligent-episode.md | issue | 0 |  |
| docs/issues/2026-12-16-47-automatic-provider-discovery-through-infinite.md | issue | 0 |  |
| docs/issues/2026-12-16-48-optional-least-priority-https-e15-extraflix.md | issue | 0 |  |
| docs/issues/2026-12-16-49-audit-raw-torrent.md | issue | 0 |  |
| docs/issues/2026-12-16-50-stop-and-resume-search-featre-currently-when-user-stop.md | issue | 0 |  |
| docs/issues/2026-12-16-51-download-sarched-sources-to-csv-and-md-file-contains-list.md | issue | 0 |  |
| docs/issues/2026-12-16-52-volume-consistency-ui.md | issue | 0 |  |
| docs/issues/2026-12-16-53-need-to-fix-this.md | issue | 0 |  |
| docs/issues/2026-12-16-54-bypass-auth-and-bot-gaurds-by-cookies-and-user.md | issue | 0 |  |
| docs/issues/2026-12-16-56-extension-management-bulk-installation-user-exclusions.md | issue | 0 |  |
| docs/issues/2026-12-21-01 Diagnose Window Focus Issue.md | issue | 0 |  |
| docs/issues/2026-12-22-provider-notice-too-many-requests.md | issue | 0 |  |
| docs/issues/2026-12-16-57-progress-dialog-extension-installation.md | issue | 0 |  |
| docs/issues/2026-12-18-64-media-format-compatibility-gap-analysis.md | issue | 0 |  |
| docs/issues/2026-12-18-80-source-auto-resolution.md | issue | 0 |  |
| docs/issues/2026-12-19-95-prd-live-tv-and-live-streaming.md | issue | 0 |  |
| docs/issues/2026-12-24-103-prd-audio-player-sidebar-services-live-ux.md | issue | 0 |  |
| docs/issues/2026-12-24-104-intelligent-chapters-intro-outro-skipping.md | issue | 0 |  |
| docs/issues/2026-12-25-108-universal-cross-agent-ai-collaboration-module.md | issue | 0 |  |
| docs/issues/2026-12-26-109-navigation-improvements-and-context-preservation.md | issue | 0 |  |
| docs/issues/2026-12-26-110-download-organisation-naming-restart-bulk-actions.md | issue | 0 |  |
| docs/issues/2026-12-27-111-comprehensive-application-audit-research-and-roadmap.md | issue | 0 |  |
| docs/audits/2026-12-27-discovery-to-playback-audit.md | audit | 0 |  |
| docs/release/distribution.md | active | 2 | CS3-sbom.cdx.json, runtime-stamp.json |
| docs/roadmap/2026-12-27-handoff.md | active | 0 |  |
| docs/roadmap/2026-12-27-simpler-analytics-relay.md | proposal | 2 |  |
| docs/roadmap/2026-10- Intelligent Content Validation, Source Verification, and Provider Reliability System.md | proposal | 0 |  |
| docs/roadmap/2026-10- Metadata-Aware Search, People Discovery, and Intelligent Autocomplete.md | proposal | 0 |  |
| docs/roadmap/2026-10-# PRD Simplify and Redesign the Search Source Scope Dialog.md | proposal | 0 |  |
| docs/roadmap/2026-10-052-Franchise and Chronological Movie Navigation.md | proposal | 0 |  |
| docs/roadmap/2026-10-052-Player Buffer Ahead Indicator and VLC Time Toggle.md | proposal | 0 |  |
| docs/roadmap/2026-10-052-subtitle-prd-requirement-tobe-implemeted.md | proposal | 0 |  |
| docs/roadmap/2026-10-21-Extension-Reliability-and-Failure-Roadmap.md | proposal | 2 | cs3-diagnostics.json, cs3-extension-issues.json |
| docs/roadmap/2026-10-29-work-summary-feat-26-10-misc-updates.md | proposal | 2 | causes.json, extractors.json |
| docs/roadmap/2026-10-App-Update-Notifications-Stable-and-Beta-Channels.md | proposal | 0 |  |
| docs/roadmap/2026-10-Content-Validation-Source-Verification-and-Provider-Reliability.md | proposal | 0 |  |
| docs/roadmap/2026-10-Download Progress Stability and Flexible TV Series Batch Downloading.md | proposal | 0 |  |
| docs/roadmap/2026-10-EXT Torrents Integration as a Built-In CS3 Source.md | proposal | 6 | extTo.ts, extToParser.ts, torrent/indexers/extToParser.ts, torrent/indexers/extTo.ts, extToParser.test.mts |
| docs/roadmap/2026-10-High-Performance Search Results and Large-Scale Rendering.md | proposal | 1 | mergebench.mts |
| docs/roadmap/2026-10-Intelligent Provider Fallback, Source Selection Memory, and Next-Episode Continuity.md | proposal | 0 |  |
| docs/roadmap/2026-10-Playback-Source-Resolution-Priority-Match-Verification-and-Viewer-Feedback-2.md | proposal | 8 | electron/cs3/requestScheduler.ts, workMatch.ts, feedbackStore.ts, electron.d.ts, electron/cs3/workMatch.ts |
| docs/roadmap/2026-10-Playback-Source-Resolution-Priority-Match-Verification-and-Viewer-Feedback.md | proposal | 4 | provider-scores.json, electron/cs3/workMatch.ts, electron/cs3/requestScheduler.ts, electron/cs3/feedbackStore.ts |
| docs/roadmap/2026-10-Renderer-Data-Layer-and-Fetch-Patterns.md | proposal | 0 |  |
| docs/roadmap/2026-10-Torrent Streaming Optimization, Storage Management, and Torrent File Export.md | proposal | 0 |  |
| docs/roadmap/2026-10-Torrent and Magnet Link Support, Playback Resolution, and History Persistence.md | proposal | 0 |  |
| docs/roadmap/2026-10-meta-info-search-v2.md | proposal | 0 |  |
| docs/roadmap/2026-10-providers-support-testing.md | proposal | 10 | cs3-extension-issues.json, cs3-provider-analytics.json, cs3-provider-registry.json, cs3-pan-provider-test-matrix.json, cs3-comprehensive-streaming-suite-report.json |
| docs/roadmap/2026-10-search-sources-panel-ui-ux.md | proposal | 0 |  |
| docs/roadmap/2026-11-Enterprise UI and UX Design Standard.md | proposal | 0 |  |
| docs/roadmap/2026-11-desktop-beyond-android.md | proposal | 2 | torrent/indexers/extTo.ts, extToParser.ts |
| docs/roadmap/2026-11-settings-navigation-and-ux-redesign-prd.md | proposal | 3 | settingsRegistry.ts, ContextualSettingsModal.tsx, TopMenuBar.tsx |
| docs/roadmap/2026-11-subtitle-module-ux-redesign-prd.md | proposal | 1 | SubtitleOverlay.tsx |
| docs/roadmap/2026-11-system-native-runtime-and-utility-resolution-prd.md | proposal | 2 | userData/tool-probes.json, src/types/electron.d.ts |
| docs/roadmap/2026-11-unified-movie-and-tv-trailer-discovery-search-and-playback.md | proposal | 3 | trailerSeekAccumulator.ts, desktop/src/views/TrailerSearchView.tsx, TrailerCard.tsx |
| docs/roadmap/2026-12-15 Intelligent Provider Discovery, Persistent Source Cache and Adaptive Search Architecture.md | proposal | 0 |  |
| docs/roadmap/2026-12-15 cs3-extensions-workspace-v2.md | proposal | 3 | SourceTree.tsx, ProvenancePanel.tsx, BulkActionBar.tsx |
| docs/roadmap/2026-12-16 CS3-PRD-Universal-Media-Compatibility.md | proposal | 0 |  |
| docs/roadmap/2026-12-16 cs3-modern-appearance-and-glass-theme-prd.md | proposal | 0 |  |
| docs/roadmap/2026-12-16-session-summary.md | proposal | 0 |  |
| docs/roadmap/2026-12-17-apex-predator-master-prd-review.md | proposal | 0 |  |
| docs/roadmap/2026-12-17-ui-ux-polish-audit.md | proposal | 0 |  |
| docs/roadmap/2026-12-18-source-recovery-handoff.md | proposal | 1 | .test.mts |
| docs/roadmap/2026-12-21 cs3-performance-scalability-prd.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-extensions-wireframes.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-provider-search-plan.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-settings-plan.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-title-on-screen-first-plan.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-any-file-player-plan.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-live-tv-and-radio-plan.md | proposal | 0 |  |
| docs/roadmap/2026-12-23-live-tv-scroll-search-regions.md | proposal | 0 |  |
| docs/roadmap/2026-12-23-reset-restore-and-first-run.md | proposal | 0 |  |
| docs/roadmap/2026-12-23-saved-sources-across-providers.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-torrent-engines-plan.md | proposal | 0 |  |
| docs/roadmap/2026-12-23-usage-and-reliability-analytics-prd.md | proposal | 0 |  |
| docs/roadmap/2026-12-22-viewer-experience-plan.md | proposal | 3 | windowManager.ts, windowPolicy.ts, electron/cs3/exclusions.ts |
| docs/roadmap/2026-12-Community-Source-Ratings-and-Product-Analytics.md | proposal | 4 | provider-ratings.json, .github/workflows/ratings.yml, data/provider-ratings.json, ratings.yml |
| docs/roadmap/2026-12-extensions-manager-redesign-review.md | proposal | 4 | SourceTree.tsx, BulkActionBar.tsx, src/components/extensions/inventoryModel.ts, cs3/extensionIntent.ts |
| docs/roadmap/2026-12-extensions-screen-ux-plan.md | proposal | 1 | InventoryList.tsx |
| docs/roadmap/2026-12-full-app-audit-register.md | proposal | 2 | cs3_datastore.json, .info.json |
| docs/roadmap/2026-12-web-server-deployment-and-supabase-architecture-prd.md | proposal | 1 | docker-compose.yml |
| docs/roadmap/38-multi-provider-streaming-matrix-and-test-spec.md | proposal | 0 |  |
| docs/roadmap/39-native-extension-and-playback-standards.md | proposal | 7 | index.min.json, /manifest.json, settings.json, manifest.json, ctx.json |
| docs/roadmap/40.1-playback-reliability-observability-and-routing-baseline.md | proposal | 0 |  |
| docs/roadmap/41-desktop-extension-platform-and-community-standard.md | proposal | 30 | MainAPI.kt, library/src/commonMain/kotlin/com/lagradost/cloudstream3/MainAPI.kt, repo.json, RepositoryManager.kt, master/repo.json |
| docs/roadmap/42-resume-continuity-and-seekable-sources.md | proposal | 0 |  |
| docs/roadmap/43-source-and-provider-expansion.md | proposal | 3 | repo.json, channels.json, streams.json |
| docs/roadmap/44-user-and-developer-experience-research-and-roadmap.md | proposal | 2 | plugins.json, index.json |
| docs/roadmap/45-new-source-integration-movies-series-documentaries.md | proposal | 2 | channels.json, api.strem.io/addonscollection.json |
| docs/roadmap/53-research-platform-catalogue-discovery.md | proposal | 4 | plugins.json, electron/cs3/platformIndex.ts, platformIndex.test.mts, platformIndex.ts |
| docs/roadmap/55-media-sources-discovery-ux-trailer-and-provider-verification.md | proposal | 17 | electron/metadata/recommendations.ts, DiscoverView.tsx, SearchBar.tsx, electron/navigation/deepLinkClassifier.ts, cs3_datastore.json |
| docs/roadmap/ROADMAP.md | proposal | 1 | provider-ratings.json |
| docs/roadmap/android-parity.md | proposal | 1 | source_priority/QualityDataHelper.kt |
| docs/roadmap/docs-audit-2026-10-20.md | proposal | 5 | cs3ArchiveLoader.ts, jvmProviderBridge.ts, electron/cs3ArchiveLoader.ts, mpvSurface.ts, SettingsLevel.tsx |
| docs/roadmap/product-hardening-backlog.md | proposal | 6 | src/components/Modal.tsx, src/utils/useWindowedRows.ts, src/i18n/en.json, .test.mts, electron/cs3ArchiveLoader.ts |
| docs/roadmap/support_ext_to.md | proposal | 0 |  |
| docs/roadmap/support_libmpv.md | proposal | 0 |  |
| docs/roadmap/universal_playback.md | proposal | 0 |  |
| docs/roadmap/unverified/2026-10-050-errors_need_to_resolve.md | proposal | 2 | cs3-diagnostics.json, cs3-extension-issues.json |
| docs/roadmap/unverified/2026-10-052-session-handoff.md | proposal | 0 |  |
| docs/roadmap/unverified/2026-10-053-PRD-CloudStream.md | proposal | 0 |  |
| docs/roadmap/unverified/2026-10-15-Intelligent Source Discovery Search Priority.md | proposal | 0 |  |
| docs/roadmap/unverified/40-CloudStream 3 Desktop Universal Media Compatibility and Adaptive Playback Engine PRD.md | proposal | 0 |  |
| docs/troubleshooting/chromium-lock-and-cache-errors.md | active | 1 | .cs3-owned.json |
| docs/troubleshooting/completed-media-recovery.md | active | 0 |  |
| sidecar/README.md | active | 1 | manifest.json |
| tools/community/README.md | active | 0 |  |
| tools/dex-spike/README.md | active | 0 |  |
