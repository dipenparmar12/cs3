import { ProviderCooldown } from './cs3/providerCooldown.ts';
import { localOutage } from './cs3/localOutage.ts';
import { ProviderSlots } from './cs3/providerSlots.ts';
import { ProviderSearchQueue } from './cs3/providerSearchQueue.ts';
import { serviceOf, servicesOff } from './cs3/sharedServices.ts';
import fs from 'fs';
// Address helpers live in a pure module so they can be tested; this file
// imports `electron` and cannot be loaded under Node's type stripping.
import {
  buildExtensionUrl,
  looksLikeLinksHandle,
  looksLikePageAddress,
  parseExtensionUrl,
} from './cs3/extensionAddress.ts';

export { buildExtensionUrl, looksLikeLinksHandle, looksLikePageAddress, parseExtensionUrl };
import path from 'path';
import crypto from 'crypto';
import { app } from 'electron';
import type { SitePlugin, PluginData, PluginCompatibilityReport } from '../src/types/plugin';
import type {
  SearchResponse,
  LoadResponse,
  ExtractorLink,
  ProviderCatalog,
  ProviderCatalogPage,
  ProviderCatalogSection,
} from '../src/types/api';
import { PluginCompatibilityAnalyzer } from './pluginAnalyzer';
import { fetchBuffer, fetchJson } from './torrent/http';
import type { DatastoreManager } from './datastore';
import { DisabledSet } from './util/disabledSet';
import { DefaultOffAllowance } from './cs3/defaultOffAllowance.ts';
import { SidecarSupervisor, type CallScope } from './cs3/sidecarSupervisor';
import type { SandboxStatus } from './cs3/extensionSandbox.ts';
import { isTransportFailure, providerLatencyMs, type RpcResult } from './cs3/rpcResult.ts';
import { OFFICIAL_REPOSITORIES, type OfficialRepository } from './officialRepositories';
import { repositoryIdentity } from './cs3/newRepositories.ts';
import { clearRemovedRepository, isRemovedRepository, recordRemovedRepository } from './cs3/repositoryDirectory.ts';
import { exclusionOf, type Exclusion } from './cs3/exclusions.ts';
import { copiesToTry, type ExtensionCopy } from './cs3/extensionCopies.ts';
import { ExtensionFailures, firstThatDownloads } from './cs3/extensionFailures.ts';
import { getIssueLog } from './cs3/extensionIssues';
import { scopedLogger } from './logging/logger';
import { ProviderRegistryCache, type CachedProvider } from './cs3/providerRegistry';
import { ColdLoads } from './cs3/coldLoads.ts';
import type { WorkPriorityCoordinator } from './cs3/workPriority.ts';
import { applySearchOrder } from './cs3/searchOrder.ts';
import { classifyFailure, FAILURE_KIND_LABELS } from './cs3/failureTaxonomy';
import { hasAddress, mapProviderLink } from './cs3/providerLinks';
import { LinkCollector } from './cs3/linkCollector.ts';
import { SharedDiscovery } from './sharedDiscovery.ts';
import { placeArchive, samePath, sideBySidePath, sweepDisplaced } from './cs3/archivePlacement';
import { probeRepositoryCandidates, RepositoryFetchCache } from './cs3/repositoryFetch.ts';
import type { FailureKind } from '../src/types/analytics';
import { isRelevant } from '../src/utils/resultGroups.ts';
import type {
  DiagnosisFact,
  DiagnosisKind,
  SourceDiagnosis,
} from '../src/types/diagnostics';

/**
 * The install and update path, in the per-launch transcript.
 *
 * Added because there was nothing: asked to look at the logs after a failed
 * bulk update, a user's 22,841 records contained not one line from the updater
 * or from `installPlugin`. A feature that has to run unattended in a shipped
 * build and "work every time" has to say what it did.
 */
const logger = scopedLogger('extension');

/** Archives replaced while Windows still held them, deleted once released. */
const DISPLACED_ARCHIVES_KEY = 'extension_displaced_archives';

/**
 * CloudStream extension (`.cs3`) repository and install management.
 *
 * Discovers repositories, parses CloudStream's real repository contract,
 * downloads and SHA-256-verifies `.cs3` archives, records them using Android's
 * install-path grammar, and hands each one to the JVM sidecar to be translated
 * from DEX to JVM bytecode and classified (`docs/done/31`).
 *
 * **What still gates execution.** Translation and analysis work today; running a
 * provider additionally needs `library-jvm.jar`, the upstream provider API,
 * which is published only through JitPack and so is fetched at build time. When
 * it is absent the sidecar says exactly that and every plugin is reported as
 * blocked, naming the missing types.
 *
 * That directness is deliberate. An earlier implementation registered each
 * installed plugin as a fake provider backed by a metadata API and a hardcoded
 * demo video, which made a non-functional extension system look operational.
 */

/** Repository JSON as defined by `RepositoryManager.kt:34-40`. */
interface RepositoryJson {
  iconUrl?: string;
  name: string;
  description?: string;
  manifestVersion?: number;
  /** URLs of plugin-list JSON files — **not** inline plugin objects. */
  pluginLists: string[];
}

import {
  planRecovery,
  isActionable,
  type RecoveryContext,
  type RecoveryOutcome,
  type RecoveryPlan,
} from './cs3/providerRecovery.js';
import { describeError } from '../src/utils/errors.ts';
import {
  allowedExtensionKey,
  allowedProviderKey,
  defaultOffPlatform,
  defaultOffReason,
  extensionHeldOff,
  isDefaultOffExtension,
  providerHeldOffIn,
} from '../src/utils/defaultOff.ts';
import {
  isAdultMedia,
  isSensitiveRow,
  isSensitiveRowLabel,
  isSensitiveTitle,
  providerAdultKind,
  type AdultKind,
} from '../src/utils/adultContent.ts';

export interface RepositoryFetchResult {
  repositoryUrl: string;
  name: string;
  description?: string;
  iconUrl?: string;
  plugins: SitePlugin[];
  /** Non-fatal problems worth showing the user (a dead plugin-list URL, say). */
  warnings: string[];
}

/**
 * Which of a plugin entry's two published artifacts to install.
 *
 * The cross-platform jar wins whenever there is one, and the reason is not
 * "newer is better" — it is that the entire DEX pipeline stops being involved.
 * `DexTranslator`, `KotlinNameRepair`, the hash-keyed translation cache, the
 * concurrent-translation nonce and dropping cached output on a runtime
 * generation bump all disappear for that archive, and **every one of those has
 * been a real defect in this repository at least once** (see AGENTS.md §5).
 * There is nothing to translate, so there is nothing to get wrong.
 *
 * A jar entry with no hash is still preferred. The `.cs3` beside it frequently
 * has no hash either — verification is per-artifact and per-repository, not a
 * property of the lane — so refusing the jar for that would mean declining the
 * safer bytecode on a technicality neither artifact satisfies.
 *
 * The declared size is carried but **never checked**. Rejecting on it would be
 * a second way to refuse a download that the hash already covers exactly; it is
 * here because it is the fastest way to tell a corrupted transfer from an index
 * whose metadata describes a different build, and a mismatch has to say which.
 */
export function chooseArtifact(plugin: SitePlugin): {
  url: string;
  hash?: string;
  lane: 'cs3' | 'jar';
  declaredSize?: number;
} {
  if (plugin.jarUrl) {
    return {
      url: plugin.jarUrl,
      hash: plugin.jarHash,
      lane: 'jar',
      declaredSize: plugin.jarFileSize,
    };
  }
  return { url: plugin.url, hash: plugin.fileHash, lane: 'cs3', declaredSize: plugin.fileSize };
}

/** A URL's host, for a message; never a decision. */
/** Nothing came back at all, as opposed to an answer that was not a repository. */
function hostDidNotAnswer(error: unknown): boolean {
  const cause = error instanceof Error ? describeError(error.cause ?? '') : '';
  return /fetch failed|timed? ?out|abort|ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|EHOSTUNREACH/i.test(`${describeError(error)} ${cause}`);
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** What the sidecar reports back about a translated archive. */
export interface PluginRuntimeReport {
  tier: string;
  reason: string;
  /**
   * Whether the archive was prepared far enough to analyse.
   *
   * Named for the DEX lane it was written for. On the jar lane nothing is
   * translated and this is still true — `lane` is what distinguishes them.
   */
  translated: boolean;
  /**
   * Which pipeline the sidecar put this archive through: `DEX` (translated at
   * install) or `JAR` (JVM bytecode, loaded as-is).
   *
   * Absent when the reply came from a sidecar provisioned before the lane
   * existed, which is why it is optional rather than defaulted — reporting an
   * old runtime's silence as `DEX` would be a claim it never made.
   */
  lane?: 'DEX' | 'JAR';
  classCount?: number;
  dexCount?: number;
  entryClass?: string;
  unresolvedCritical?: string[];
  unresolvedAndroid?: string[];
  failureKind?: string;
}

/** One provider an installed extension registered when it loaded. */
export interface ExtensionProvider {
  /** The provider's own name, and how it is addressed in every RPC. */
  name: string;
  /** Which `.cs3` registered it — one archive commonly registers several. */
  pluginInternalName: string;
  pluginName: string;
  mainUrl?: string;
  lang?: string;
  hasMainPage: boolean;
  hasQuickSearch: boolean;
  supportedTypes: string[];
}

/**
 * One selectable source, and the leaf of the tree.
 *
 * `id` is the provider's name because that *is* its app-wide address: the
 * `cs3ext://` URL scheme, the sidecar RPC, the enable/disable list and the
 * search scope all key on it. Giving the UI a second, synthetic identity would
 * mean two things to keep in step and one more place for a selection to stop
 * matching the provider it names.
 */
export interface ProviderTreeProvider {
  id: string;
  name: string;
  lang?: string;
  supportedTypes: string[];
  /** False when this provider itself is switched off. */
  enabled: boolean;
  /**
   * False when something *above* it is switched off — its extension or its
   * repository — while its own switch is still on.
   *
   * Kept separate from `enabled` because collapsing the two loses the
   * information the user needs to fix it. A provider greyed out because its
   * repository is off must not look like one the user turned off individually:
   * clicking its own toggle would appear to do nothing, since the ancestor gate
   * still wins. The UI shows the reason instead.
   */
  effectivelyEnabled: boolean;
  /** Where this provider came from, so a result can be traced to its source. */
  extensionInternalName: string;
  extensionName: string;
  repositoryId: string;
  repositoryName: string;
  /** Whether the provider declares upstream's NSFW `TvType`. */
  adult: boolean;
  /**
   * Set while it is a video platform the viewer has not turned on
   * (`src/utils/defaultOff.ts`): why its switch is off though nobody turned it off.
   */
  defaultOff?: string;
}

export interface ProviderTreeExtension {
  id: string;
  internalName: string;
  name: string;
  language?: string;
  providers: ProviderTreeProvider[];
  /** False when the user switched this extension off. Archives are kept. */
  enabled: boolean;
  /** False when its repository is switched off, whatever its own state. */
  effectivelyEnabled: boolean;
  /** Set while it is a video platform the viewer has not turned on; the reason, for the switch. */
  defaultOff?: string;
  /** Provenance — who wrote it, what version is on disk, where it came from. */
  version?: number;
  authors?: string[];
  description?: string;
  iconUrl?: string;
  fileSize?: number;
  repositoryId: string;
  repositoryName: string;
  /** Union of the content types its providers declare, for tag filtering. */
  tvTypes: string[];
  /** How many of its providers are answering right now. */
  enabledProviderCount: number;
  /**
   * Why this extension offers nothing to select, when it offers nothing.
   *
   * An extension with no providers is not the same as an extension that is not
   * installed — it is loading, blocked, or lost a name to another extension —
   * and callers that cannot tell the difference end up inventing a placeholder
   * provider to fill the gap. One did exactly that, and selecting the invented
   * name scoped the search to a provider that has never existed.
   */
  unavailableReason?: string;
  /** It has not loaded once yet: it is waiting its turn, or for its switch. */
  notLoaded?: boolean;
}

/** One node of the repository → extension → provider tree. Exactly three levels. */
export interface ProviderTreeRepository {
  id: string;
  url: string;
  name: string;
  extensions: ProviderTreeExtension[];
  /** False when the user switched the whole repository off. Archives are kept. */
  enabled: boolean;
  /**
   * True when this is one of the repositories installed on first launch.
   *
   * Surfaced so the UI can label it rather than hide it. A default the user
   * cannot see the provenance of is a default they cannot make an informed
   * decision about, and every one of these is removable.
   */
  bundled: boolean;
  /** Added by the viewer's own address; no catalogue entry knows it. */
  userAdded: boolean;
  /** Present when the catalogue knows this repository; absent for sideloads. */
  description?: string;
  category?: string;
  language?: string;
  iconUrl?: string;
  /** Whether the catalogue verified this URL returns a document. */
  verified?: boolean;
  /** The project page, when the stored URL is a raw document link. */
  homepageUrl?: string;
  extensionCount: number;
  providerCount: number;
  enabledProviderCount: number;
  /** Union of the content types everything under it declares. */
  tvTypes: string[];
}

/** Repositories are keyed by URL; a sideloaded archive has none. */
const SIDELOADED_REPOSITORY_ID = 'sideloaded';

/**
 * A readable name for a repository we only know by URL.
 *
 * Repository documents carry a `name`, but it is not retained past the install
 * — the plugin records keep the URL and nothing else. The owner/repo segment of
 * a GitHub raw URL is what the user recognises anyway, and is far better than
 * showing them a 90-character raw.githubusercontent.com link.
 */
function repositoryLabel(url: string): string {
  if (!url) return 'Sideloaded';
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    // jsDelivr mirrors a GitHub repository as `/gh/owner/repo@branch/…`.
    if (parsed.hostname.includes('jsdelivr') && segments[0] === 'gh' && segments.length >= 3) {
      return `${segments[1]}/${segments[2].split('@')[0]}`;
    }
    if (
      (parsed.hostname.includes('github') ||
        parsed.hostname.includes('gitlab') ||
        parsed.hostname.includes('disroot') ||
        parsed.hostname.includes('codeberg')) &&
      segments.length >= 2
    ) {
      return `${segments[0]}/${segments[1]}`;
    }
    return parsed.hostname;
  } catch {
    return url;
  }
}

/**
 * The catalogue entry a stored repository URL came from, if any.
 *
 * Matching is not a plain equality check because the two ends hold different
 * URLs by design: the catalogue stores a project page
 * (`https://github.com/owner/repo`) while an install records whichever raw
 * document actually resolved (`.../builds/repo.json`). Comparing them directly
 * finds nothing, which is what left every repository in the tree labelled with a
 * bare hostname and no provenance at all.
 *
 * Both sides are therefore normalised through the same `owner/repo` reduction
 * `repositoryLabel` uses, with an exact match on either URL tried first.
 */
export function findOfficialRepository(repoUrl: string): OfficialRepository | undefined {
  if (!repoUrl) return undefined;
  const exact = OFFICIAL_REPOSITORIES.find(
    (repo) => repo.rawRepoUrl === repoUrl || repo.url === repoUrl
  );
  if (exact) return exact;

  const wanted = repositoryLabel(repoUrl).toLowerCase();
  return OFFICIAL_REPOSITORIES.find(
    (repo) =>
      repositoryLabel(repo.rawRepoUrl).toLowerCase() === wanted ||
      repositoryLabel(repo.url).toLowerCase() === wanted
  );
}

const SETTINGS_KEY_DISABLED_PROVIDERS = 'cs3_disabled_providers';
/**
 * Repositories and extensions the user has switched off.
 *
 * Switching off is deliberately **not** uninstalling, and the two are separate
 * because they answer different questions. Uninstalling a bundled repository
 * used to be the only way to silence it, and it did not even do that: it dropped
 * the URL from `installedRepoUrls` and left every extension it had installed in
 * place, still loaded, still registering providers, still answering searches. A
 * user who turned off a default repository watched it keep producing results.
 *
 * Disabling silences the whole subtree immediately and keeps the archives, so
 * turning it back on costs nothing. Removing still uninstalls — and now cascades
 * to the extensions the repository brought with it, which is what makes the
 * button mean what it says.
 *
 * Keyed by repository id (its URL) and by extension `internalName`, matching the
 * identities the tree already exposes, so a stored decision survives a
 * reinstall of the same extension.
 */
const SETTINGS_KEY_DISABLED_REPOSITORIES = 'cs3_disabled_repositories';
const SETTINGS_KEY_DISABLED_EXTENSIONS = 'cs3_disabled_extensions';
const SETTINGS_KEY_UNINSTALLED_EXTENSIONS = 'cs3_uninstalled_extensions';
const SETTINGS_KEY_BULK_EXCLUDED_EXTENSIONS = 'cs3_bulk_excluded_extensions';
const SETTINGS_KEY_LANGUAGE_OFF_EXTENSIONS = 'cs3_language_off_extensions';
/** Shared with `BootstrapService`; both read the one user decision. */
const SETTINGS_KEY_ADULT_ENABLED = 'cs3_adult_content_enabled';

/**
 * Which extension last registered each provider name.
 *
 * Persisted, and that is the whole point: it is read precisely when the
 * provider is *not* loaded, which is exactly when the live tables cannot answer.
 * A bookmark, a library entry, a cached source or an open detail page addresses
 * `cs3ext://EinschaltenIn/...` long after the extension behind it was disabled,
 * uninstalled or broken by an update — and without this the app can only say
 * that the name is unknown, which is true and useless.
 */
const SETTINGS_KEY_PROVIDER_ORIGINS = 'cs3_provider_origins';

/**
 * Extensions this installation has been *told about*, as opposed to ones it has
 * installed.
 *
 * Written by a backup restore, which is the only thing that knows an extension
 * existed on a machine where it was never installed. Recovery reads it to turn
 * "this title came from Netflix" into "install NetMirror from this repository",
 * which is otherwise unanswerable on a fresh install: the live tables know only
 * what is on disk, and on that machine the answer is nothing.
 *
 * Kept separate from the installed records rather than pre-seeding those. A row
 * here is a claim about another machine and may name an extension that has since
 * been withdrawn from its repository; merging the two would make the extensions
 * screen list archives that do not exist and cannot be made to.
 */
const SETTINGS_KEY_KNOWN_PLUGINS = 'cs3_known_plugins';

/** Uninstalled by the viewer, left out of installs, off for its language, or a video platform turned on. */
export type ExtensionMark = 'uninstalled' | 'leftOut' | 'offForLanguage' | 'allowed';

/** One extension a backup says the user had, and where it came from. */
export interface KnownPlugin {
  internalName: string;
  name: string;
  repositoryUrl: string;
  url?: string;
  version?: number;
}

/**
 * Whether a provider serves adult content.
 *
 * `NSFW` is upstream's own `TvType`, which providers declare themselves, so
 * this catches an adult provider bundled inside an otherwise ordinary
 * repository — which a repository-level flag never would.
 */
function isAdultProvider(provider: ExtensionProvider): boolean {
  return provider.supportedTypes.some((type) => type.toUpperCase() === 'NSFW');
}

/**
 * Whether the adult gate removes a provider entirely.
 *
 * Only a provider that is *nothing but* adult. One declaring NSFW beside
 * general types (9kMovies: `Movie, TvSeries, NSFW`) stays available with adult
 * content off, and its 18+ rows and titles are filtered out instead — see
 * `src/utils/adultContent.ts`. Gating it whole hid its Bollywood, Tamil and
 * Hollywood rows from everyone who had adult content off.
 */
function isAdultOnlyProvider(provider: ExtensionProvider): boolean {
  return providerAdultKind(provider.supportedTypes) === 'adult';
}

/**
 * Provider calls are network-bound scrapes of third-party sites, routinely
 * slower than an API call and occasionally very slow. The sidecar applies its
 * own shorter deadline inside this one so a hung provider is named rather than
 * merely timing out.
 */
const PROVIDER_CALL_TIMEOUT_MS = 60_000;

/** How often the background warm-up re-checks whether a search is still running. */
const WARMUP_YIELD_POLL_MS = 250;

/**
 * How long the warm-up will defer to searches before proceeding anyway.
 *
 * Long enough to cover an ordinary fan-out across a large install including the
 * slowest providers, short enough that a session spent searching continuously
 * still gets warmed up eventually. Past it the warm-up accepts the contention,
 * which is what it did unconditionally before.
 */
const WARMUP_YIELD_LIMIT_MS = 120_000;



/**
 * Branch and filename combinations community repositories actually publish to.
 *
 * There is no convention here, only practice. Measured against the repositories
 * this app ships in its own list: recloudstream/extensions and
 * Bnyro/GermanProviders serve `master/repo.json`,
 * phisher98/cloudstream-extensions-phisher serves `builds/repo.json`, and
 * SaurabhKaperwan/CSX serves `builds/plugins.json` as a bare plugin array.
 * Guessing one shape would have covered a third of them.
 */
const REPO_BRANCHES = ['builds', 'master', 'main', 'refs/heads/main', 'refs/heads/master'];
const REPO_FILENAMES = ['repo.json', 'plugins.json', 'repos.json', 'repo', 'CS.json', 'builds/repo.json', 'builds/plugins.json'];

/**
 * Known mapping of legacy or incorrect owner/repo pairs to their canonical repository location.
 * Legacy Android configurations and community links commonly assumed every repository lived
 * under `recloudstream` on a `builds` branch; this mapping resolves them to their true owner.
 */
const KNOWN_OWNER_MAP = new Map<string, { owner: string; repo: string }>([
  ['recloudstream/megarepo', { owner: 'self-similarity', repo: 'MegaRepo' }],
  ['recloudstream/aniyomicompatextension', { owner: 'CranberrySoup', repo: 'AniyomiCompatExtension' }],
  ['recloudstream/germanproviders', { owner: 'Bnyro', repo: 'GermanProviders' }],
  ['recloudstream/italialnstreaming', { owner: 'DieGon7771', repo: 'ItaliaInStreaming' }],
  ['recloudstream/italiainstreaming', { owner: 'DieGon7771', repo: 'ItaliaInStreaming' }],
  ['recloudstream/re-3arabi', { owner: 'Abodabodd', repo: 're-3arabi' }],
  ['recloudstream/storm-ext', { owner: 'redblacker8', repo: 'storm-ext' }],
  ['recloudstream/csx', { owner: 'SaurabhKaperwan', repo: 'CSX' }],
  ['recloudstream/cuxplug', { owner: 'ycngmn', repo: 'CuxPlug' }],
  ['recloudstream/indostream', { owner: 'TeKuma25', repo: 'IndoStream' }],
  ['recloudstream/luna712-cloudstream-extensions', { owner: 'Luna712', repo: 'Luna712-CloudStream-Extensions' }],
  ['recloudstream/cartoonyrepo', { owner: 'med1245', repo: 'cartoonyrepo' }],
  ['recloudstream/cinephile', { owner: 'rockhero1234', repo: 'cinephile' }],
  ['recloudstream/redowan-cloudstream', { owner: 'redowan99', repo: 'Redowan-CloudStream' }],
  ['recloudstream/cloudstream-extensions-uk', { owner: 'CakesTwix', repo: 'cloudstream-extensions-uk' }],
  ['recloudstream/reflexrepo', { owner: 'Reflex755', repo: 'ReflexRepo' }],
  ['recloudstream/pitipitii', { owner: 'sarapcanagii', repo: 'Pitipitii' }],
  ['recloudstream/cs-karma', { owner: 'Kraptor123', repo: 'cs-Karma' }],
  ['recloudstream/cs-kraptor', { owner: 'Kraptor123', repo: 'cs-kraptor' }],
  ['recloudstream/dogiorshadenough', { owner: 'doGior', repo: 'doGiorsHadEnough' }],
  ['recloudstream/cloudstream-extensions-phisher', { owner: 'phisher98', repo: 'cloudstream-extensions-phisher' }],
  ['recloudstream/skillshare-repo', { owner: 'techtanic', repo: 'SkillShare-Repo' }],
  ['recloudstream/italianprovider', { owner: 'Gian-Fr', repo: 'ItalianProvider' }],
  ['recloudstream/raghav', { owner: 'KSHITIJ8473', repo: 'raghav' }],
  ['recloudstream/cloudstream-frenchrepo', { owner: 'mouradchaouche', repo: 'cloudstream-frenchrepo' }],
  ['recloudstream/allforu-repo', { owner: 'RVRBEAST76', repo: 'allforu-repo' }],
  ['recloudstream/ayu-cloudstream-games', { owner: 'errorcode26', repo: 'Ayu-CloudStream-Games' }],
  ['recloudstream/flummox-repo', { owner: 'FlummoxGamer', repo: 'FLUMMOX-Repo' }],
  ['recloudstream/desi', { owner: 'Faisal0786', repo: 'Desi' }],
]);

/**
 * Turns a project page or raw document URL into candidate raw URLs it might publish.
 *
 * Handles raw.githubusercontent.com as well as github.com, gitlab.com, and Gitea/Forgejo.
 * Maps legacy recloudstream repository links to their true owner and probes alternate branches and files.
 */
function rawDocumentCandidates(url: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return [];
  let owner = segments[0];
  let repo = segments[1].replace(/\.git$/, '');

  const mapKey = `${owner}/${repo}`.toLowerCase();
  const mapped = KNOWN_OWNER_MAP.get(mapKey);
  if (mapped) {
    owner = mapped.owner;
    repo = mapped.repo;
  }

  const build = (branch: string, file: string): string | null => {
    if (parsed.hostname === 'github.com' || parsed.hostname === 'raw.githubusercontent.com') {
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file}`;
    }
    if (parsed.hostname === 'gitlab.com') {
      return `https://gitlab.com/${owner}/${repo}/-/raw/${branch}/${file}`;
    }
    // Gitea and Forgejo instances (git.disroot.org among them) use this form.
    return `${parsed.origin}/${owner}/${repo}/raw/branch/${branch}/${file}`;
  };

  const candidates: string[] = [];
  for (const file of REPO_FILENAMES) {
    for (const branch of REPO_BRANCHES) {
      const candidate = build(branch, file);
      if (candidate && candidate !== url && !candidates.includes(candidate)) {
        candidates.push(candidate);
      }
    }
  }
  return candidates;
}

/** A document is only a repository if it is a plugin array or has `pluginLists`. */
function looksLikeRepository(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => entry && typeof entry === 'object' && 'internalName' in entry);
  }
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray((value as RepositoryJson).pluginLists)
  );
}

/**
 * Fetches a repository document, resolving a project page to its raw JSON.
 *
 * The direct URL is tried first and unconditionally: a user who pasted an exact
 * raw address must not have it second-guessed, and it is one request rather
 * than nine. Candidates are only probed when that fails or returns something
 * that is not a repository — which is precisely the HTML case.
 */
async function resolveRepositoryDocument(
  repoUrl: string,
  resolvedHint?: string
): Promise<{ url: string; document: RepositoryJson | SitePlugin[] }> {
  const trimmed = repoUrl.trim();
  const known = OFFICIAL_REPOSITORIES.find(
    (r) =>
      r.id.toLowerCase() === trimmed.toLowerCase() ||
      r.shortcode?.toLowerCase() === trimmed.toLowerCase() ||
      r.internalName.toLowerCase() === trimmed.toLowerCase()
  );
  if (known) {
    repoUrl = known.rawRepoUrl;
  }

  // Fast path: if we already resolved this project page earlier in the session,
  // try the cached raw URL directly in a single RTT before re-probing.
  if (resolvedHint && resolvedHint !== repoUrl) {
    try {
      const document = await fetchJson<RepositoryJson | SitePlugin[]>(resolvedHint, {
        timeoutMs: 12_000,
        retries: 0,
      });
      if (looksLikeRepository(document)) return { url: resolvedHint, document };
    } catch {
      // Fall through to full resolution if the repository moved.
    }
  }

  const allCandidates = rawDocumentCandidates(repoUrl);
  let directError: unknown;
  try {
    const document = await fetchJson<RepositoryJson | SitePlugin[]>(repoUrl, {
      timeoutMs: 15_000,
      // When fallback raw candidates exist (e.g. a GitHub project page), do not
      // burn a retry before probing the raw document URLs.
      ...(allCandidates.length > 0 ? { retries: 0 } : {}),
    });
    if (looksLikeRepository(document)) return { url: repoUrl, document };
    directError = new Error(
      'Not a CloudStream repository: the document is neither a plugin array nor an object with a "pluginLists" array.'
    );
  } catch (error) {
    directError = error;
  }

  // No answer at all is the host's, not the address's: its other addresses
  // would each wait out their own timeout (minutes, during first set-up).
  const silentHost = hostDidNotAnswer(directError) ? hostOf(repoUrl) : null;
  // On raw.githubusercontent.com, `/refs/heads/main` and `/refs/heads/master`
  // are exact aliases of `/main` and `/master`, so probing both doubles misses.
  const probeTargets = allCandidates.filter((candidate) => {
    if (silentHost && hostOf(candidate) === silentHost) return false;
    if (
      candidate.startsWith('https://raw.githubusercontent.com/') &&
      candidate.includes('/refs/heads/')
    ) {
      return false;
    }
    return true;
  });

  const resolved = await probeRepositoryCandidates<RepositoryJson | SitePlugin[]>(
    probeTargets,
    async (candidate, signal) => {
      const document = await fetchJson<RepositoryJson | SitePlugin[]>(candidate, {
        // Short, and no retry: most candidates are expected 404s and the point
        // of the walk is to get past them quickly, not to insist on each one.
        timeoutMs: 8_000,
        retries: 0,
        signal,
      });
      return looksLikeRepository(document) ? document : null;
    },
    { concurrency: 6 }
  );
  if (resolved) return resolved;

  throw directError instanceof Error ? directError : new Error(String(directError));
}

/** What one provider had to say about one query. */
export interface ProviderSearchOutcome {
  /** The registered provider name, which is its identity everywhere else. */
  provider: string;
  results: SearchResponse[];
  latencyMs: number;
  /** Set when this provider failed; the others are unaffected. */
  error?: string;
  /** Not asked: paused after repeated transient failures (`cs3/providerCooldown.ts`). */
  cooling?: boolean;
}

/**
 * How many provider searches are in flight at once. See `searchEach`.
 *
 * The default is a compromise, which is why it is adjustable. The sidecar
 * dispatches each RPC onto a bounded pool sized to the core count, so raising
 * this past that only moves the queue from here to there — but on a many-core
 * machine with thirty providers installed, the extra parallelism is real.
 * Lowering it helps a slow connection, where thirty simultaneous scrapes
 * contend for bandwidth and every one of them gets slower.
 *
 * 15 since 2026-12-22: of 30 asked (634 installed, 12 cores), 20 had answered
 * after 2.3 s, against 5.0 to 5.6 s with 8, and 1.8 to 4.0 s with 24.
 */
const DEFAULT_PROVIDER_SEARCH_CONCURRENCY = 15;
const MIN_PROVIDER_SEARCH_CONCURRENCY = 1;
const MAX_PROVIDER_SEARCH_CONCURRENCY = 32;
const SETTINGS_KEY_SEARCH_CONCURRENCY = 'cs3_provider_search_concurrency';

/**
 * Turns one provider's raw reply into search rows.
 *
 * `apiName` is forced to the registered provider name rather than whatever the
 * provider called itself. That name is the app's identity for this source —
 * the scope picker selects it, `cs3ext://` addresses it, the results filter
 * groups by it — and a provider that answers under a different label would
 * appear in the results as a source the user cannot find in the picker.
 */
/**
 * `allowUnnamed` is for catalogue rows only. A search result with no name is
 * useless in a list of text matches, but a home-page row is often posters
 * alone, and dropping those emptied every row NetMirror publishes.
 */
function mapProviderResults(
  providerName: string,
  raw: unknown,
  options: { allowUnnamed?: boolean; isAdultProvider?: boolean; isAdultRow?: boolean } = {}
): SearchResponse[] {
  if (!Array.isArray(raw)) return [];

  const out: SearchResponse[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    if (!item?.url) continue;
    if (!item.name && !options.allowUnnamed) continue;
    const name = item.name ? String(item.name) : '';
    const rawType = item.type ? String(item.type) : undefined;
    const isAdult =
      Boolean(options.isAdultProvider) ||
      Boolean(options.isAdultRow) ||
      rawType?.toUpperCase() === 'NSFW' ||
      isSensitiveTitle(name);
    out.push({
      name,
      url: buildExtensionUrl(providerName, String(item.url)),
      apiName: providerName,
      type: rawType as SearchResponse['type'],
      ...(isAdult ? { adult: true } : {}),
      posterUrl: item.posterUrl ? String(item.posterUrl) : undefined,
      posterHeaders: item.posterHeaders as Record<string, string> | undefined,
      quality: item.quality ? String(item.quality) : undefined,
      year: typeof item.year === 'number' ? item.year : undefined,
    });
  }
  return out;
}

/**
 * Somewhere to send failures, without depending on the whole diagnostics store.
 *
 * Structural rather than a concrete type so this module stays usable in a test
 * or a tool that has no Electron app around it.
 */
export interface DiagnosticsSink {
  record(entry: {
    /** `info` records what worked, which is what makes a failure reproducible. */
    level: 'error' | 'warn' | 'info';
    stage: 'search' | 'detail' | 'links' | 'sources' | 'playback' | 'runtime' | 'install';
    source?: string;
    query?: string;
    title?: string;
    url?: string;
    message: string;
    detail?: string;
  }): void;
}

/**
 * Somewhere to send measurements, on the same terms as {@link DiagnosticsSink}.
 *
 * Separate from diagnostics on purpose even though both are fed from the same
 * call sites. Diagnostics answers "what went wrong just now, in enough detail
 * to reproduce it" and keeps queries, titles and URLs to do so. This answers
 * "which providers are worth asking" and keeps none of that — only counts. One
 * file is meant to be pasted into a bug report; the other never leaves the
 * machine unless the user exports it.
 */
/** Progress of the one-time load of every installed extension. */
export interface ProviderLoadProgress {
  /** Archives whose `load()` has been attempted. */
  loaded: number;
  /** Archives that will be attempted in this pass. */
  total: number;
  /** True while a pass is in flight. */
  running: boolean;
  /** Providers registered so far, which is what the scope picker can offer. */
  providers: number;
  /** The archive currently being loaded, for a progress line worth reading. */
  current?: string;
}

export interface AnalyticsSink {
  observe(input: {
    provider: string;
    stage: 'search' | 'detail' | 'links' | 'playback' | 'download';
    outcome: 'success' | 'empty' | 'failure';
    produced?: number;
    latencyMs?: number;
    error?: string;
  }): void;
  describe(
    provider: string,
    provenance: {
      repositoryId?: string;
      repositoryName?: string;
      extensionInternalName?: string;
      extensionName?: string;
    }
  ): void;
}

/** Told how reading a repository, or installing an extension from it, ended (`telemetry/usageReporter.ts`). */
export interface SourceObserver {
  repository(url: string, end: { ms: number; extensions: number; error?: string }): void;
  installed(
    target: { internalName: string; repositoryUrl?: string; version?: number; update: boolean },
    end: { ok: boolean; message?: string; ms: number }
  ): void;
}

/**
 * One sentence naming the provider and the cause, for the failure kinds that
 * have a plain-language reading.
 *
 * Kept short deliberately. The detail belongs in `facts`, which the debug copy
 * collects; a message that tries to be a report ends up being neither.
 */
function summarizeLinkFailure(provider: string, kind: DiagnosisKind, raw: string): string {
  switch (kind) {
    case 'blocked':
      return `The file host refused ${provider}'s request for this item.`;
    case 'not-found':
      return `${provider}'s source for this item is gone.`;
    case 'expired':
      return `${provider}'s link for this item had already expired.`;
    case 'server-error':
      return `The file host returned an error to ${provider}.`;
    case 'network':
      return `${provider} could not reach the file host.`;
    case 'timeout':
      return `${provider} did not answer in time.`;
    case 'unsupported-operation':
      return `${provider} does not resolve playable links — it is a catalogue, not a source.`;
    case 'unreadable-reply':
      return `${provider} could not read the page it was given; the site has probably changed.`;
    default:
      return raw.length <= 160 ? raw : `${provider} failed while resolving this item.`;
  }
}

/** The bridge's replies arrive as JSON strings; a malformed one is not fatal. */
function safeParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The sidecar's raw `load` reply, as the shape the registry stores.
 *
 * One conversion, used by both the load path and the activation path, because
 * what gets written to the cache and what gets registered in memory have to be
 * the same thing — a hydrated launch replays exactly what a loading launch saw,
 * and any divergence here would show up as providers that appear only on cold
 * starts.
 */
function describeRegistered(raw: unknown): CachedProvider[] {
  if (!Array.isArray(raw)) return [];
  const out: CachedProvider[] = [];
  for (const entry of raw as Array<Record<string, unknown>>) {
    const name = entry?.name ? String(entry.name) : null;
    if (!name) continue;
    out.push({
      name,
      mainUrl: entry.mainUrl ? String(entry.mainUrl) : undefined,
      lang: entry.lang ? String(entry.lang) : undefined,
      hasMainPage: Boolean(entry.hasMainPage),
      hasQuickSearch: Boolean(entry.hasQuickSearch),
      supportedTypes: Array.isArray(entry.supportedTypes) ? (entry.supportedTypes as string[]) : [],
    });
  }
  return out;
}

export interface StagedPluginArtifact {
  plugin: SitePlugin;
  repoUrl: string;
  artifact: {
    url: string;
    hash?: string;
    lane: 'jar' | 'cs3';
    declaredSize?: number;
  };
  buffer: Buffer;
  digest: string;
}

export class PluginManager {
  private pluginsDir: string;
  private analyzer = new PluginCompatibilityAnalyzer();
  private datastore: DatastoreManager;
  private sidecar: SidecarSupervisor;

  private installedRepoUrls = new Set<string>();
  private installedPlugins = new Map<string, PluginData & { meta: SitePlugin }>();
  private runtimeReports = new Map<string, PluginRuntimeReport>();
  private previousPluginRecords = new Map<string, PluginData & { meta: SitePlugin }>();

  /**
   * Where provider failures are recorded, when the host supplies a log.
   *
   * Optional so this class stays constructible in tests and tools without one.
   * Recording happens here rather than at the call sites because this is the
   * only layer that knows which provider was being asked.
   */
  private diagnostics: DiagnosticsSink | null = null;

  /** Where provider outcomes are counted, when the host supplies a store. */
  private analytics: AnalyticsSink | null = null;
  private sourceObserver: SourceObserver | null = null;
  /** What could not be installed, kept until it is, or until a new file is published. */
  public readonly failures: ExtensionFailures;
  /** Every listed copy of an extension that may be installed now, from the lists read last. */
  private copySource: ((internalName: string) => ExtensionCopy[]) | null = null;
  /** Short-lived in-memory dedupe & TTL cache for repository fetches (30s). */
  private readonly repositoryFetchCache = new RepositoryFetchCache<RepositoryFetchResult>({
    ttlMs: 30_000,
  });
  private repositoryListingObserver:
    | ((requestedUrl: string, result: RepositoryFetchResult) => void)
    | null = null;
  /** Latest sidecar linkage verdict per archive path, reused by verifyInstalledPlugin. */
  private readonly verifiedArchives = new Map<
    string,
    { filePath: string; tier: string; reason: string }
  >();
  private tempFileSeq = 0;
  /** New versions placed beside the one in use and not taken over yet: no sweep may delete one. */
  private readonly arriving = new Set<string>();
  /** How many loads of each extension anything but an update has asked for; see `swapIn`. */
  private readonly loadsAsked = new Map<string, number>();

  /** Providers registered by loaded plugins, keyed by provider name. */
  /**
   * The three levels of the enable cascade, each an exception list.
   *
   * Stored as *disabled* rather than enabled so a newly installed extension
   * works without anyone opting it in — see `util/disabledSet.ts` for why the
   * bulk form is the primitive.
   */
  private readonly disabledProviders: DisabledSet;
  private readonly disabledRepositories: DisabledSet;
  private readonly disabledExtensions: DisabledSet;
  private readonly uninstalledExtensions: DisabledSet;
  private readonly bulkExcludedExtensions: DisabledSet;
  /** Of the extensions that are off, those setup turned off for their language. */
  private readonly languageOffExtensions: DisabledSet;
  /** Video platforms the viewer turned on; everything else of that kind is off (`defaultOff.ts`). */
  private readonly defaultOffAllowed: DefaultOffAllowance;

  private providers = new Map<string, ExtensionProvider>();

  /** The site a provider reads, as it names it itself. */
  public siteOfProvider(name: string): string | undefined {
    return this.providers.get(name)?.mainUrl;
  }

  /** What the viewer's visit to a source's site left, for that source's calls; set by `main.ts`. */
  public siteVisit: (provider: string) => Promise<string | undefined> = async () => undefined;

  /** Names an extension tried to register that another extension already held. */
  private providerNameClashes = new Map<string, string[]>();

  /** Provider name to the extension that registered it. See the key's comment. */
  private providerOrigins = new Map<string, { internalName: string; pluginName: string }>();
  /** True once the installed archives have been read from disk. Loading them may still be running. */
  private providersLoaded = false;
  /** Installed archives that have not loaded once yet, and the pass that loads them. */
  private readonly cold = new ColdLoads({
    isOn: (name) => this.isExtensionOn(name),
    startRuntime: () => this.startRuntime(),
    load: (name) => this.loadInBackground(name),
    beforeLoad: () => this.priority?.waitForBackgroundTurn() ?? Promise.resolve(),
    progress: ({ current, ...rest }) =>
      this.emitLoadProgress({
        ...rest,
        current: current && (this.installedPlugins.get(current)?.meta?.name ?? current),
      }),
  });
  /** Why the extension runtime will not start, while it will not. */
  private runtimeProblem: string | null = null;
  private priority: WorkPriorityCoordinator | null = null;
  /** How often a provider has been used, supplied by `main.ts`: what is used most loads first. */
  private providerUsage: (providerName: string) => number = () => 0;

  /**
   * What each archive registered last time, so a launch does not have to ask.
   *
   * Loading all 124 installed archives into the JVM was measured at 66.8s on
   * the development machine, paid on the first search of every launch, and
   * ~97% of it is JVM class loading of the 56-jar runtime classpath rather than
   * anything the plugins do — see the header of `providerRegistry.ts` for the
   * three experiments that established that and ruled out the alternatives.
   */
  private registry: ProviderRegistryCache | null = null;

  /**
   * Plugins whose code is actually live inside the JVM.
   *
   * Distinct from `providers`, which is populated from the registry cache and
   * describes providers that are addressable but not yet running. Conflating
   * the two is the whole bug this split avoids: the app needs descriptions to
   * draw a scope picker and needs a live object only to make a call.
   */
  private readonly liveInJvm = new Set<string>();
  /** The sidecar process `liveInJvm` describes (`SidecarSupervisor.currentRun`). */
  private liveRun = 0;

  /**
   * Who the fan-out asks first, supplied by `main.ts` from the ranking.
   *
   * A sink rather than a dependency, on the same terms as `analytics` and
   * `diagnostics`: this class must stay constructible in a tool or a test with
   * no ranking around it, and an absent order is simply the registry's own,
   * which is what it was before. See `cs3/searchOrder.ts`.
   */
  private searchOrder: ((names: string[], type?: string) => string[]) | null = null;
  /** Whether measured scores, not just the viewer's pins, order a search. Off by default. */
  private searchOrderScored: () => boolean = () => false;

  /**
   * How many searches are running, so the warm-up can stay out of their way.
   *
   * The background warm-up is deliberately serial because concurrency
   * mis-attributes providers, but serial is not the same as out of the way: it
   * still loads a 56-jar classpath continuously, and a search starting eight
   * seconds after launch contends with it for the sidecar's bounded pool for
   * every one of those loads. The warm-up exists to make searches faster; it
   * should not be the reason one is slow.
   */
  private liveSearches = 0;
  readonly searchQueue = new ProviderSearchQueue(() => this.searchConcurrency());

  /** In-flight activations, so two concurrent searches load a plugin once. */
  private readonly activating = new Map<string, Promise<boolean>>();

  /**
   * How far the one-time provider load has got.
   *
   * Loading runs DEX translation and each plugin's own `load()`, serially,
   * across every installed archive — on a bootstrapped install that is a
   * hundred and seventy of them and it takes minutes. Nothing reported that,
   * so every consumer of the provider list looked frozen, and the search scope
   * picker in particular appeared to be permanently empty until the user
   * happened to run a search and wait long enough for the same load to finish
   * underneath it. The work was always fine; its silence was the bug.
   */
  private loadProgress: ProviderLoadProgress = {
    loaded: 0,
    total: 0,
    running: false,
    providers: 0,
  };
  private loadProgressListeners = new Set<(progress: ProviderLoadProgress) => void>();

  public getSidecar(): SidecarSupervisor {
    return this.sidecar;
  }

  constructor(datastore: DatastoreManager, sidecar?: SidecarSupervisor) {
    this.datastore = datastore;
    this.failures = new ExtensionFailures(datastore);
    this.disabledProviders = new DisabledSet(datastore, SETTINGS_KEY_DISABLED_PROVIDERS);
    this.disabledRepositories = new DisabledSet(datastore, SETTINGS_KEY_DISABLED_REPOSITORIES);
    this.disabledExtensions = new DisabledSet(datastore, SETTINGS_KEY_DISABLED_EXTENSIONS);
    this.uninstalledExtensions = new DisabledSet(datastore, SETTINGS_KEY_UNINSTALLED_EXTENSIONS);
    this.bulkExcludedExtensions = new DisabledSet(datastore, SETTINGS_KEY_BULK_EXCLUDED_EXTENSIONS);
    this.languageOffExtensions = new DisabledSet(datastore, SETTINGS_KEY_LANGUAGE_OFF_EXTENSIONS);
    this.defaultOffAllowed = new DefaultOffAllowance(datastore);
    this.sidecar = sidecar ?? new SidecarSupervisor();
    this.pluginsDir = app
      ? path.join(app.getPath('userData'), 'extensions')
      : path.join(process.cwd(), 'extensions');
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    this.sidecar.setExtensionsDir(this.pluginsDir);
    /**
     * Keyed to the runtime generation the sidecar will actually use, not to a
     * constant compiled in here. The shim and the bridge decide what a plugin
     * can register, so a cached answer recorded under a different runtime is
     * not an answer about this one.
     */
    this.registry = new ProviderRegistryCache({
      file: path.join(path.dirname(this.pluginsDir), 'cs3-provider-registry.json'),
      generation: this.sidecar.getProvisioner().generation,
    });
    this.restore();
  }

  private restore(): void {
    const repos = this.datastore.getObject<string[]>('installed_repositories_urls', []);
    if (Array.isArray(repos)) for (const url of repos) this.installedRepoUrls.add(url);

    const plugins = this.datastore.getObject<Array<PluginData & { meta: SitePlugin }>>(
      'installed_plugins_list',
      []
    );
    if (Array.isArray(plugins)) {
      for (const plugin of plugins) {
        if (plugin?.internalName) this.installedPlugins.set(plugin.internalName, plugin);
      }
    }
  }

  /** Saves the install records. Public for the updater, which fills in their missing details. */
  public persist(): void {
    this.datastore.setObject('installed_repositories_urls', [...this.installedRepoUrls]);
    this.datastore.setObject('installed_plugins_list', [...this.installedPlugins.values()]);
  }

  // --- install path grammar ------------------------------------------------

  /**
   * Reproduces Android's `sanitizeFilename` + `hashCode` install path so an
   * install tree is recognisable across platforms:
   *   `<extensions>/<sanitize(repoUrl)>.<hash(repoUrl)>/<sanitize(name)>.<hash(name)>.cs3`
   * (`PluginManager.kt` / doc 27 §1.3.)
   */
  private static sanitize(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, '').trim();
  }

  /** Java `String.hashCode()` — 32-bit signed with wraparound. */
  private static javaHashCode(input: string): number {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      hash = Math.imul(31, hash) + input.charCodeAt(i);
      hash |= 0; // force 32-bit signed overflow, exactly as the JVM does
    }
    return hash;
  }

  private installPathFor(repoUrl: string, internalName: string): string {
    const repoDir = `${PluginManager.sanitize(repoUrl)}.${PluginManager.javaHashCode(repoUrl)}`;
    const file = `${PluginManager.sanitize(internalName)}.${PluginManager.javaHashCode(internalName)}.cs3`;
    return path.join(this.pluginsDir, repoDir, file);
  }

  /**
   * The archive kept aside so a bad update can be undone.
   *
   * One generation only. Two would be a version history nobody asked for, and
   * the question this answers is narrow: the extension worked five minutes ago
   * and does not now, so put back the one that worked.
   */
  /**
   * The installed archive for a plugin. Public so the updater can verify it.
   *
   * The record's path first: an update that found the old archive locked is
   * placed beside it (see `archivePlacement.ts`), and verifying the canonical
   * path after that would judge the *previous* version.
   */
  public archivePathFor(repoUrl: string, internalName: string): string {
    const recorded = this.installedPlugins.get(internalName)?.filePath;
    return recorded && fs.existsSync(recorded) ? recorded : this.installPathFor(repoUrl, internalName);
  }

  private backupPathFor(repoUrl: string, internalName: string): string {
    return `${this.installPathFor(repoUrl, internalName)}.previous`;
  }

  /**
   * Copies the currently-installed archive aside before it is overwritten.
   *
   * Returns whether there was anything to preserve — a first install has no
   * previous version, and that is not a failure.
   */
  public preserveInstalledVersion(repoUrl: string, internalName: string): boolean {
    const current = this.archivePathFor(repoUrl, internalName);
    if (!fs.existsSync(current)) return false;
    const backup = this.backupPathFor(repoUrl, internalName);
    try {
      if (fs.existsSync(backup)) {
        try {
          fs.chmodSync(backup, 0o666);
        } catch {
          // Ignore if chmod fails
        }
      }
      fs.copyFileSync(current, backup);
      const existing = this.installedPlugins.get(internalName);
      if (existing) {
        this.previousPluginRecords.set(internalName, { ...existing });
      }
      return true;
    } catch (error) {
      console.warn('[plugins] could not preserve the previous version:', error);
      return false;
    }
  }

  public hasPreviousVersion(repoUrl: string, internalName: string): boolean {
    return fs.existsSync(this.backupPathFor(repoUrl, internalName));
  }

  /**
   * Puts the preserved archive back and reloads from it.
   *
   * The update is undone on disk *and* in the running sidecar: leaving the new
   * bytes loaded while the old file sits on disk would mean the rollback
   * appeared to work and changed nothing until a restart, which is the most
   * confusing possible outcome for someone already dealing with a broken
   * extension.
   */
  public async rollbackPlugin(
    repoUrl: string,
    internalName: string
  ): Promise<{ ok: boolean; message: string }> {
    const backup = this.backupPathFor(repoUrl, internalName);
    const target = this.installPathFor(repoUrl, internalName);

    if (!fs.existsSync(backup)) {
      return {
        ok: false,
        message: 'There is no previous version of this extension to go back to.',
      };
    }

    if (this.isInUse(internalName)) {
      const tempPath = `${target}.${process.pid}.${Date.now()}.${++this.tempFileSeq}.tmp`;
      try {
        await fs.promises.copyFile(backup, tempPath);
      } catch (error) {
        return { ok: false, message: `The previous version could not be restored: ${describeError(error)}` };
      }
      const digest = crypto.createHash('sha256').update(await fs.promises.readFile(tempPath)).digest('hex');
      const record = (this.previousPluginRecords.get(internalName) ?? this.installedPlugins.get(internalName))!;
      const swapped = await this.swapIn(internalName, tempPath, target, digest, (filePath) => ({ ...record, filePath }));
      return swapped.ok
        ? { ok: true, message: 'The previous version has been restored and loaded.' }
        : { ok: false, message: `The previous version ${swapped.message}, so nothing was changed.` };
    }

    await this.releaseArchive(internalName);

    // Through a temp file and the same placement an install uses, so a rollback
    // onto an archive Windows still holds lands beside it instead of failing.
    const current = this.installedPlugins.get(internalName)?.filePath;
    const tempPath = `${target}.${process.pid}.${Date.now()}.tmp`;
    let restoredPath: string;
    try {
      fs.copyFileSync(backup, tempPath);
      const digest = crypto.createHash('sha256').update(fs.readFileSync(tempPath)).digest('hex');
      restoredPath = await this.putInPlace(internalName, tempPath, target, digest, current);
    } catch (error) {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // A stale .tmp is harmless because it is never loaded.
      }
      return {
        ok: false,
        message: `The previous version could not be restored: ${
          describeError(error)
        }`,
      };
    }

    const prev = this.previousPluginRecords.get(internalName) ?? this.installedPlugins.get(internalName);
    if (prev) {
      this.installedPlugins.set(internalName, { ...prev, filePath: restoredPath });
      this.persist();
      this.sweepDisplacedArchives();
    }

    /**
     * The restored archive is loaded before this reports success, so "rolled
     * back" means "and it works" rather than "and the file is in place".
     */
    const verification = await this.verifyInstalledPlugin(internalName, restoredPath);
    if (!verification.ok) {
      return {
        ok: false,
        message: `The previous version was restored but still does not load: ${verification.message}`,
      };
    }

    await this.reloadInstalledExtension(internalName);

    return { ok: true, message: 'The previous version has been restored and loaded.' };
  }

  /**
   * Asks the sidecar whether an archive actually runs.
   *
   * This is the check §10 turns on: an update that downloads, verifies its hash
   * and writes cleanly can still be built against a provider API this runtime
   * does not have, and the first anyone knows is that every provider from that
   * extension has vanished. Loading it is the only way to find out, and it is
   * the same load the app would do on next launch — brought forward to a moment
   * where the previous version is still recoverable.
   *
   * A `T4_BLOCKED` tier counts as a failure. Anything else does not: `T3_DEGRADED`
   * means the extension runs with some non-critical Android API missing, which
   * is the normal state of a large part of the corpus and emphatically not a
   * reason to refuse an update.
   */
  public async verifyInstalledPlugin(
    internalName: string,
    archivePath: string
  ): Promise<{ ok: boolean; message: string; tier?: string }> {
    try {
      const cached = this.verifiedArchives.get(internalName);
      if (cached && samePath(cached.filePath, archivePath)) {
        if (cached.tier === 'T4_BLOCKED') {
          return {
            ok: false,
            tier: cached.tier,
            message:
              cached.reason ||
              'the extension runtime cannot load it (missing classes or an incompatible API)',
          };
        }
        return { ok: true, tier: cached.tier, message: 'loads' };
      }

      const report = await this.inspect(internalName, archivePath);

      /**
       * A null report is the sidecar being unreachable, which is a different
       * condition from the plugin being broken (DROP-34) — and rolling an
       * update back because the JVM had not started yet would be its own bug.
       */
      if (!report) return { ok: true, message: 'the extension runtime is unavailable; not judged' };

      if (report.tier === 'T4_BLOCKED') {
        return {
          ok: false,
          tier: report.tier,
          message:
            report.reason ||
            'the extension runtime cannot load it (missing classes or an incompatible API)',
        };
      }
      return { ok: true, tier: report.tier, message: 'loads' };
    } catch (error) {
      return {
        ok: false,
        message: describeError(error),
      };
    }
  }

  /** Called whenever a repository is freshly fetched over the network. */
  public setRepositoryListingObserver(
    observer: ((requestedUrl: string, result: RepositoryFetchResult) => void) | null
  ): void {
    this.repositoryListingObserver = observer;
  }

  // --- repositories --------------------------------------------------------

  /**
   * Fetches a repository and every plugin list it references.
   *
   * Deduplicates concurrent callers and serves fresh listings from a short-lived
   * 30s in-memory cache so update checks, directory syncs, and bulk installs do
   * not re-download the same repository JSON and plugin lists repeatedly.
   */
  public async fetchRepository(
    repoUrl: string,
    options: { remember?: boolean; fresh?: boolean } = {}
  ): Promise<RepositoryFetchResult> {
    const started = Date.now();
    const remember = options.remember !== false;
    try {
      const result = await this.repositoryFetchCache.getOrFetch(
        repoUrl,
        () => this.readRepository(repoUrl),
        (res) => res.repositoryUrl,
        { fresh: options.fresh }
      );
      if (remember) {
        let changed = false;
        if (result.repositoryUrl !== repoUrl && this.installedRepoUrls.delete(repoUrl)) {
          changed = true;
        }
        if (!this.installedRepoUrls.has(result.repositoryUrl)) {
          this.installedRepoUrls.add(result.repositoryUrl);
          changed = true;
        }
        if (changed) this.persist();
      }
      this.sourceObserver?.repository(repoUrl, { ms: Date.now() - started, extensions: result.plugins.length });
      return result;
    } catch (error) {
      this.sourceObserver?.repository(repoUrl, { ms: Date.now() - started, extensions: 0, error: describeError(error) });
      throw error;
    }
  }

  private async readRepository(
    repoUrl: string
  ): Promise<RepositoryFetchResult> {
    const warnings: string[] = [];
    const hint = this.repositoryFetchCache.resolveAlias(repoUrl);
    const resolved = await resolveRepositoryDocument(repoUrl, hint !== repoUrl ? hint : undefined);
    const repo = resolved.document;
    const finalUrl = resolved.url;
    if (finalUrl !== repoUrl) {
      warnings.push(`Resolved to ${finalUrl}.`);
      this.repositoryFetchCache.rememberAlias(repoUrl, finalUrl);
    }

    // Some repositories publish the plugin array directly instead of wrapping it
    // in a repo.json with `pluginLists` — CSX is one. Both are in the wild and
    // both are worth accepting; rejecting the bare array would drop a working
    // repository for a purely cosmetic difference.
    if (Array.isArray(repo)) {
      const plugins = repo.filter((p) => p?.internalName && p.url);
      if (plugins.length !== repo.length) {
        warnings.push(`${repo.length - plugins.length} entries lacked an internalName or url.`);
      }
      const result: RepositoryFetchResult = {
        repositoryUrl: finalUrl,
        name: 'Plugin list',
        description: 'This URL is a plugin list rather than a repository document.',
        plugins,
        warnings,
      };
      this.repositoryListingObserver?.(repoUrl, result);
      return result;
    }

    if (!repo || typeof repo !== 'object' || !Array.isArray(repo.pluginLists)) {
      throw new Error(
        'Not a CloudStream repository: the document is neither a plugin array nor an object with a "pluginLists" array.'
      );
    }

    const lists = await Promise.allSettled(
      repo.pluginLists.map((listUrl) =>
        fetchJson<SitePlugin[]>(listUrl, { timeoutMs: 15_000 })
      )
    );

    const plugins: SitePlugin[] = [];
    lists.forEach((result, index) => {
      if (result.status === 'rejected') {
        warnings.push(
          `Plugin list ${repo.pluginLists[index]} could not be read: ${
            describeError(result.reason)
          }`
        );
        return;
      }
      if (!Array.isArray(result.value)) {
        warnings.push(`Plugin list ${repo.pluginLists[index]} was not a JSON array.`);
        return;
      }
      for (const plugin of result.value) {
        if (plugin?.internalName && plugin.url) plugins.push(plugin);
      }
    });

    const result: RepositoryFetchResult = {
      repositoryUrl: finalUrl,
      name: repo.name || 'Unnamed repository',
      description: repo.description,
      iconUrl: repo.iconUrl,
      plugins,
      warnings,
    };
    this.repositoryListingObserver?.(repoUrl, result);
    return result;
  }

  public getInstalledRepositories(): string[] {
    return [...this.installedRepoUrls];
  }

  /**
   * Adds a repository on its own, without installing anything from it.
   *
   * There was no way to do this, and the extensions screen said so in a comment
   * rather than as a gap: "the main process has no standalone concept of adding
   * a repository — a URL joins the installed set when an extension is installed
   * *from* it — so an Add button would create a row that vanishes on the next
   * read." That is an accurate description of the old behaviour and it is the
   * wrong behaviour. A user who wants a repository's extensions available has
   * to keep its URL somewhere outside the app and paste it back every time they
   * want to browse, and the four bundled repositories are the only ones that
   * ever appear in their list.
   *
   * The URL is **verified before it is kept**. Storing an unreachable one would
   * produce a permanent row that fails every time it is opened, which is worse
   * than refusing it — the failure would be attributed to the extensions rather
   * than to the address. So the plugin list is fetched first and the repository
   * joins the set only if a document came back.
   *
   * Nothing is installed. That is the point of separating this from
   * {@link installRepository}: adding is cheap and reversible, installing forty
   * archives is neither, and folding them together means a user who wanted to
   * look at a repository has committed to its whole catalogue.
   */
  public async addRepository(
    repoUrl: string
  ): Promise<{ ok: boolean; message: string; name?: string; plugins?: number }> {
    const url = repoUrl.trim();
    if (!url) return { ok: false, message: 'No repository address was given.' };

    let result: RepositoryFetchResult;
    try {
      result = await this.fetchRepository(url);
    } catch (error) {
      return {
        ok: false,
        message: `That repository could not be read: ${
          describeError(error)
        }`,
      };
    }

    if (result.plugins.length === 0) {
      return {
        ok: false,
        message:
          result.warnings[0] ??
          'That address did not return a plugin list. Check the URL, or open the project page to find the right one.',
      };
    }

    this.installedRepoUrls.add(result.repositoryUrl);
    clearRemovedRepository(this.datastore, result.repositoryUrl);
    this.persist();
    return {
      ok: true,
      message: `Added ${result.name} — ${result.plugins.length} extensions available.`,
      name: result.name,
      plugins: result.plugins.length,
    };
  }

  /**
   * Adds repositories whose lists were read already, so nothing is fetched
   * again. One the viewer had removed is theirs again. `asked` is the address
   * it was read at, which gives way to the one it resolved to.
   */
  public keepRepositories(repositories: ReadonlyArray<{ asked: string; url: string }>): void {
    for (const { asked, url } of repositories) {
      if (asked !== url) this.installedRepoUrls.delete(asked);
      this.installedRepoUrls.add(url);
      clearRemovedRepository(this.datastore, url);
    }
    if (repositories.length > 0) this.persist();
  }

  /**
   * Installs a repository's extensions in one action.
   *
   * The catalogue could be browsed and extensions installed one at a time, and
   * for a repository publishing eighty of them that is eighty clicks with a
   * download and a DEX translation between each. `BootstrapService` already had
   * this loop for the four bundled repositories; this is the same operation
   * made available for the other twenty-five, which is what "let users enable
   * extra repos if they want to" actually requires.
   *
   * `limit` defaults to unlimited, unlike bootstrap's cap of 12 per repository.
   * The cap exists there because first-run install time sits in front of a user
   * who has not seen the app work yet; here the user has explicitly asked for
   * this repository and can watch it progress.
   *
   * **The adult gate is applied here too**, not only at search time. It would
   * be honoured either way — `enabledProviderNames` is the enforcement point
   * and nothing bypasses it — but downloading adult archives onto the disk of
   * someone who has the setting off is not something to do and then filter.
   */
  public async installRepository(
    repoUrl: string,
    options: { limit?: number; adultAllowed?: boolean } = {}
  ): Promise<{ ok: boolean; message: string; installed: number; failed: number; skipped: number }> {
    const plan = await this.planRepositoryInstall(repoUrl, options);
    if (!plan.ok) return { ok: false, message: plan.message, installed: 0, failed: 0, skipped: 0 };

    let installed = 0;
    let failed = 0;
    for (const plugin of plan.plugins) {
      try {
        const outcome = await this.installPlugin(plugin, plan.repositoryUrl);
        if (outcome.ok) installed++;
        else failed++;
      } catch {
        // One archive that will not install must not end the batch — the
        // remaining thirty are unaffected and the user asked for those too.
        failed++;
      }
    }

    return {
      ok: true,
      message:
        `${plan.name}: installed ${installed}` +
        (failed > 0 ? `, ${failed} failed` : '') +
        (plan.skipped > 0 ? `, ${plan.skipped} adult extensions skipped` : ''),
      installed,
      failed,
      skipped: plan.skipped,
    };
  }

  /**
   * What installing a whole repository would download, without downloading it.
   *
   * The repository is kept as soon as it is read, so it appears in the list
   * while its extensions are still arriving. The background job queue turns the
   * plan into one job per extension — which is what lets them download side by
   * side, and lets one that fails be retried without re-running the other
   * forty.
   */
  public async planRepositoryInstall(
    repoUrl: string,
    options: { limit?: number; adultAllowed?: boolean } = {}
  ): Promise<{
    ok: boolean;
    message: string;
    name: string;
    repositoryUrl: string;
    plugins: SitePlugin[];
    skipped: number;
    alreadyInstalled: number;
    userExcluded: number;
    /** Video platforms left out because the viewer has not turned them on (`defaultOff.ts`). */
    defaultOff: number;
  }> {
    let result: RepositoryFetchResult;
    try {
      result = await this.fetchRepository(repoUrl);
    } catch (error) {
      return {
        ok: false,
        message: `That repository could not be read: ${describeError(error)}`,
        name: repoUrl,
        repositoryUrl: repoUrl,
        plugins: [],
        skipped: 0,
        alreadyInstalled: 0,
        userExcluded: 0,
        defaultOff: 0,
      };
    }

    if (this.disabledRepositories.has(repoUrl) || this.disabledRepositories.has(result.repositoryUrl)) {
      return {
        ok: true,
        message: `${result.name}: skipped because this repository is turned off`,
        name: result.name,
        repositoryUrl: result.repositoryUrl,
        plugins: [],
        skipped: 0,
        alreadyInstalled: 0,
        userExcluded: result.plugins.length,
        defaultOff: 0,
      };
    }

    const adultAllowed = options.adultAllowed ?? false;
    const wanted = result.plugins.filter(
      (plugin) => adultAllowed || providerAdultKind(plugin.tvTypes) !== 'adult'
    );
    const skipped = result.plugins.length - wanted.length;
    const targets = options.limit ? wanted.slice(0, options.limit) : wanted;
    // Already installed is not a failure and not work: re-downloading an
    // archive the user already has would make "install the rest of this
    // repository" cost as much as installing all of it.
    const notInstalled = targets.filter((plugin) => !this.installedPlugins.has(plugin.internalName));
    const alreadyInstalled = targets.length - notInstalled.length;
    // Asked for by name, so no longer a repository the viewer removed.
    clearRemovedRepository(this.datastore, result.repositoryUrl);
    const why = notInstalled.map((plugin) => this.exclusionOf(plugin, result.repositoryUrl));
    const wantedPlugins = notInstalled.filter((_, index) => !why[index]);
    const defaultOff = why.filter((reason) => reason === 'video-platform').length;
    const userExcluded = notInstalled.length - wantedPlugins.length - defaultOff;

    this.installedRepoUrls.add(result.repositoryUrl);
    this.persist();

    return {
      ok: true,
      message: `${result.name}: ${wantedPlugins.length} to install`,
      name: result.name,
      repositoryUrl: result.repositoryUrl,
      plugins: wantedPlugins,
      skipped,
      alreadyInstalled,
      userExcluded,
      defaultOff,
    };
  }

  /**
   * Removes a repository *and* the extensions it installed.
   *
   * The cascade is the whole point. This used to delete the URL and stop, which
   * left every archive the repository had installed on disk, loaded in the
   * sidecar, and answering searches — so "remove" removed a row from a list and
   * changed nothing a user could observe. That was the concrete shape of "I
   * cannot turn off the default repositories": the button reported success and
   * the providers kept working.
   *
   * Returns the extensions it uninstalled so the caller can say what actually
   * happened rather than claiming a bare success.
   *
   * To silence a repository without losing its archives, use
   * {@link setRepositoryEnabled} — that is the reversible operation, and it is
   * the one the UI offers first.
   *
   * `byViewer` false is setup dropping an empty repository, which is no decision.
   */
  public removeRepository(repoUrl: string, byViewer = true): string[] {
    const urls = new Set<string>([repoUrl, ...rawDocumentCandidates(repoUrl)]);
    for (const url of urls) this.installedRepoUrls.delete(url);

    const removed: string[] = [];
    for (const record of [...this.installedPlugins.values()]) {
      const origin = record.meta?.repositoryUrl;
      if (origin && urls.has(origin) && this.uninstallPlugin(record.internalName)) {
        removed.push(record.internalName);
      }
    }

    // A repository that is gone cannot stay in the disabled set: re-adding it
    // later would otherwise arrive silently switched off, with nothing on
    // screen explaining why none of its providers answer.
    if (this.getDisabledRepositories().some((id) => urls.has(id))) {
      this.setRepositoriesEnabled([...urls], true);
    }

    // One decision, for the repository: automatic work leaves it out, and adding
    // it back brings its extensions with it. Marked one by one, they stayed out.
    if (byViewer) recordRemovedRepository(this.datastore, repoUrl);
    if (removed.length > 0) this.uninstalledExtensions.set(removed, true);

    // `uninstallPlugin` persists per plugin; this covers the URL removal when
    // the repository had no installed extensions at all.
    this.persist();
    return removed;
  }

  // --- plugin install ------------------------------------------------------

  /**
   * Downloads and verifies a `.cs3`, then records it.
   *
   * Verification follows Android: when the repository supplies `fileHash`, a
   * SHA-256 mismatch aborts the install and deletes the temporary file. The
   * archive is written to a temp path and atomically renamed so an interrupted
   * download can never leave a loadable partial plugin.
   */
  private installProgressListeners = new Set<(progress: {
    internalName: string;
    name: string;
    step: 'downloading' | 'verifying' | 'analyzing' | 'complete' | 'error';
    downloadedBytes?: number;
    totalBytes?: number;
    percent: number;
    message?: string;
  }) => void>();

  public onInstallProgress(
    listener: (progress: {
      internalName: string;
      name: string;
      step: 'downloading' | 'verifying' | 'analyzing' | 'complete' | 'error';
      downloadedBytes?: number;
      totalBytes?: number;
      percent: number;
      message?: string;
    }) => void
  ): () => void {
    this.installProgressListeners.add(listener);
    return () => this.installProgressListeners.delete(listener);
  }

  private notifyInstallProgress(data: {
    internalName: string;
    name: string;
    step: 'downloading' | 'verifying' | 'analyzing' | 'complete' | 'error';
    downloadedBytes?: number;
    totalBytes?: number;
    percent: number;
    message?: string;
  }): void {
    for (const listener of this.installProgressListeners) {
      try {
        listener(data);
      } catch (err) {
        console.warn('[PluginManager] Install progress error:', err);
      }
    }
  }

  /**
   * The tail of the last install that entered the serialised section.
   *
   * Installs used to be serial only because every caller happened to issue them
   * one at a time. The extension job queue runs several at once so their
   * downloads overlap, and the half after the download — rename into place,
   * translate, load into the JVM — must still run one at a time: providers
   * self-register into a global and `diffProviders` attributes them by list
   * length, so two overlapping loads claim each other's providers (measured
   * once at 176 mis-attributed). A failure releases the next waiter; it never
   * poisons the chain.
   */
  private installChain: Promise<unknown> = Promise.resolve();

  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.installChain.then(work, work);
    this.installChain = turn.catch(() => undefined);
    return turn;
  }

  /**
   * Downloads and verifies an extension archive without touching disk or the
   * JVM, so downloads can run concurrently and even ahead of installation.
   */
  public async downloadPluginArtifact(
    plugin: SitePlugin,
    repositoryUrl?: string
  ): Promise<{ ok: true; staged: StagedPluginArtifact } | { ok: false; message: string }> {
    if (!plugin.url) return { ok: false, message: 'Plugin has no download URL.' };

    const repoUrl = repositoryUrl ?? plugin.repositoryUrl ?? 'unknown-repository';

    try {
      this.notifyInstallProgress({
        internalName: plugin.internalName,
        name: plugin.name,
        step: 'downloading',
        percent: 5,
        message: `Downloading ${plugin.name}...`,
      });

      let artifact = chooseArtifact(plugin);
      let buffer: Buffer;
      const emitDownloadProgress = (() => {
        let lastSentAt = 0;
        let lastPercent = -1;
        return (downloaded: number, total: number, percent: number) => {
          const now = Date.now();
          if (percent < 100 && lastPercent >= 0 && percent - lastPercent < 5 && now - lastSentAt < 100) {
            return;
          }
          lastSentAt = now;
          lastPercent = percent;
          const sizeStr =
            total > 0
              ? ` (${(downloaded / 1024).toFixed(0)} KB / ${(total / 1024).toFixed(0)} KB)`
              : '';
          this.notifyInstallProgress({
            internalName: plugin.internalName,
            name: plugin.name,
            step: 'downloading',
            downloadedBytes: downloaded,
            totalBytes: total,
            percent,
            message: `Downloading ${plugin.name}${sizeStr}... ${percent}%`,
          });
        };
      })();

      try {
        buffer = await fetchBuffer(artifact.url, { timeoutMs: 60_000 }, emitDownloadProgress);
      } catch (dlError) {
        // If jar download failed (e.g. 404 or dead link), try cs3 lane if available
        if (artifact.lane === 'jar' && plugin.url && plugin.url !== artifact.url) {
          logger.warn('extension_jar_download_failed_fallback_cs3', {
            plugin: plugin.internalName,
            jarUrl: artifact.url,
            cs3Url: plugin.url,
            reason: describeError(dlError),
          });
          artifact = { url: plugin.url, hash: plugin.fileHash, lane: 'cs3', declaredSize: plugin.fileSize };
          buffer = await fetchBuffer(artifact.url, { timeoutMs: 60_000 }, emitDownloadProgress);
        } else {
          throw dlError;
        }
      }

      this.notifyInstallProgress({
        internalName: plugin.internalName,
        name: plugin.name,
        step: 'verifying',
        percent: 85,
        message: `Verifying package integrity...`,
      });

      let digest = crypto.createHash('sha256').update(buffer).digest('hex');

      // The hash checked is the one published for *the artifact downloaded*.
      // Verifying a jar against `fileHash` — the `.cs3`'s hash — would fail
      // every cross-platform install, and taking the mismatch as permission to
      // skip verification would be worse than not checking at all.
      if (artifact.hash) {
        let expected = artifact.hash.replace(/^sha256-/i, '').toLowerCase();
        if (expected !== digest) {
          // If jar hash mismatched, try fallback to .cs3 lane if available
          if (artifact.lane === 'jar' && plugin.url && plugin.url !== artifact.url) {
            logger.warn('extension_jar_hash_mismatch_fallback_cs3', {
              plugin: plugin.internalName,
              jarUrl: artifact.url,
              cs3Url: plugin.url,
            });
            const fallbackArtifact = {
              url: plugin.url,
              hash: plugin.fileHash,
              lane: 'cs3' as const,
              declaredSize: plugin.fileSize,
            };
            try {
              const cs3Buffer = await fetchBuffer(fallbackArtifact.url, { timeoutMs: 60_000 });
              const cs3Digest = crypto.createHash('sha256').update(cs3Buffer).digest('hex');
              let cs3Valid = true;
              if (fallbackArtifact.hash) {
                const cs3Expected = fallbackArtifact.hash.replace(/^sha256-/i, '').toLowerCase();
                if (cs3Expected !== cs3Digest) {
                  cs3Valid = false;
                }
              }
              if (cs3Valid) {
                artifact = fallbackArtifact;
                buffer = cs3Buffer;
                digest = cs3Digest;
                expected = artifact.hash ? artifact.hash.replace(/^sha256-/i, '').toLowerCase() : '';
              }
            } catch {
              // cs3 fallback failed; fall through to mismatch error reporting
            }
          }

          if (expected && expected !== digest) {
            const publisher = hostOf(plugin.repositoryUrl) ?? 'the repository';
            const sizes =
              artifact.declaredSize && artifact.declaredSize !== buffer.length
                ? ` It also declared ${artifact.declaredSize} bytes and ${buffer.length} arrived, so the index describes a different build.`
                : '';
            const message =
              `SHA-256 mismatch — ${hostOf(artifact.url) ?? 'the download'} did not match the hash ` +
              `${publisher} published for it.${sizes} Install aborted.`;
            this.notifyInstallProgress({
              internalName: plugin.internalName,
              name: plugin.name,
              step: 'error',
              percent: 0,
              message: `SHA-256 mismatch`,
            });
            return { ok: false, message };
          }
        }
      }

      return {
        ok: true,
        staged: { plugin, repoUrl, artifact, buffer, digest },
      };
    } catch (error) {
      this.notifyInstallProgress({
        internalName: plugin.internalName,
        name: plugin.name,
        step: 'error',
        percent: 0,
        message: `Download failed`,
      });
      return {
        ok: false,
        message: describeError(error),
      };
    }
  }

  /**
   * Places a previously downloaded & verified archive into place, analyses it
   * and loads it into the JVM. Serialised via `oneAtATime` so provider
   * registration never overlaps.
   */
  public async installStagedPlugin(
    staged: StagedPluginArtifact
  ): Promise<{ ok: boolean; message: string; report?: PluginCompatibilityReport }> {
    const { plugin, repoUrl, buffer, digest } = staged;
    const target = this.installPathFor(repoUrl, plugin.internalName);
    // Unique, because a temp file left by a failed attempt can itself be held
    // by an antivirus scan, and a fixed name would then fail every retry.
    const tempPath = `${target}.${process.pid}.${Date.now()}.${++this.tempFileSeq}.tmp`;

    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Write the verified bytes to the unique staging file before entering
      // `oneAtATime` so disk I/O overlaps while another extension loads in JVM.
      await fs.promises.writeFile(tempPath, buffer);

      // Downloads may overlap; placing the archive and loading it may not. See
      // `oneAtATime` — this is what makes the background job queue safe.
      this.notifyInstallProgress({
        internalName: plugin.internalName,
        name: plugin.name,
        step: 'analyzing',
        percent: 90,
        message: `Setting up ${plugin.name}...`,
      });
      if (this.isInUse(plugin.internalName)) {
        return await this.updateInUse(staged, tempPath);
      }
      return await this.oneAtATime(async () => {
        const isUpdate = this.installedPlugins.has(plugin.internalName);
        const previousPath = this.installedPlugins.get(plugin.internalName)?.filePath;
        if (fs.existsSync(target) || (previousPath && fs.existsSync(previousPath))) {
          await this.releaseArchive(plugin.internalName);
        }
        const installedPath = await this.putInPlace(
          plugin.internalName,
          tempPath,
          target,
          digest,
          previousPath
        );

        const report = this.analyzer.analyzePlugin(plugin.name, plugin.internalName, installedPath);

        this.installedPlugins.set(plugin.internalName, this.recordOf(staged, installedPath, report));
        // Installing by hand takes it back in; an update says nothing about that.
        if (!isUpdate) this.takeBackIn([plugin.internalName]);
        this.persist();
        // Only now that the record names the new archive can the old one go.
        this.sweepDisplacedArchives();

        // Translate, load, and classify in one `load` RPC when the extension is
        // switched on: `PluginHost.load` already translates DEX and runs
        // `LinkageAnalyzer`, returning `tier` + `tierReason`. Only fall back to
        // a separate `inspect` RPC if `load` did not succeed (e.g. runtime lacks
        // `library-jvm.jar` or the plugin threw at init and needs linkage tier).
        // One that is off (another language, a video platform) waits for its switch.
        const on = this.isExtensionOn(plugin.internalName);
        let runtimeReason: string | undefined;
        if (on) {
          const loaded = await this.reloadInstalledExtension(plugin.internalName);
          const verified = this.verifiedArchives.get(plugin.internalName);
          if (loaded && verified && samePath(verified.filePath, installedPath)) {
            runtimeReason = verified.reason;
          } else {
            const inspected = await this.inspect(plugin.internalName, installedPath);
            runtimeReason = inspected?.reason;
          }
        } else {
          this.cold.add(plugin.internalName);
        }

        this.notifyInstallProgress({
          internalName: plugin.internalName,
          name: plugin.name,
          step: 'complete',
          percent: 100,
          message: `${plugin.name} installed successfully.`,
        });

        return {
          ok: true,
          report,
          message: `${plugin.name} installed and verified. ${
            !on
              ? 'It is switched off, and loads when you switch it on.'
              : (runtimeReason ?? 'The extension runtime is unavailable, so it could not be analysed.')
          }`,
        };
      });
    } catch (error) {
      this.notifyInstallProgress({
        internalName: plugin.internalName,
        name: plugin.name,
        step: 'error',
        percent: 0,
        message: `Installation failed`,
      });

      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // Best effort; a stale .tmp is harmless because it is never loaded.
      }
      return {
        ok: false,
        message: describeError(error),
      };
    }
  }

  private recordOf(
    { plugin, repoUrl, artifact }: StagedPluginArtifact,
    filePath: string,
    report: PluginCompatibilityReport
  ): PluginData & { meta: SitePlugin } {
    return {
      internalName: plugin.internalName,
      // The artifact actually installed, so the updater re-fetches the same
      // lane rather than silently swapping to the `.cs3` on the next version.
      url: artifact.url,
      isOnline: true,
      filePath,
      version: plugin.version ?? 1,
      tier: report.recommendedTier,
      isEnabled: true,
      // Stamp the originating repository so the updater can re-check this
      // plugin later; a repository's plugin list does not always carry it.
      meta: { ...plugin, repositoryUrl: repoUrl },
    };
  }

  /** On, here, and not known to be broken: a version somebody may be searching with right now. */
  private isInUse(internalName: string): boolean {
    const file = this.installedPlugins.get(internalName)?.filePath;
    return (
      Boolean(file) &&
      fs.existsSync(file!) &&
      this.isExtensionOn(internalName) &&
      !this.registry?.readFailure(internalName, file!)
    );
  }

  /** An update of an extension that may be searched at this moment; see `swapIn`. */
  private async updateInUse(
    staged: StagedPluginArtifact,
    tempPath: string
  ): Promise<{ ok: boolean; message: string; report?: PluginCompatibilityReport }> {
    const { plugin, repoUrl, digest } = staged;
    const target = this.installPathFor(repoUrl, plugin.internalName);
    const report = this.analyzer.analyzePlugin(plugin.name, plugin.internalName, target);
    const swapped = await this.swapIn(plugin.internalName, tempPath, target, digest, (filePath) =>
      this.recordOf(staged, filePath, report)
    );
    this.notifyInstallProgress({
      internalName: plugin.internalName,
      name: plugin.name,
      step: swapped.ok ? 'complete' : 'error',
      percent: swapped.ok ? 100 : 0,
      message: swapped.ok ? `${plugin.name} installed successfully.` : 'Installation failed',
    });
    if (!swapped.ok) {
      return { ok: false, message: `${plugin.name} v${plugin.version ?? 1} ${swapped.message}. The version you had is still in use.` };
    }
    return { ok: true, report, message: `${plugin.name} installed and verified. ${swapped.message}` };
  }

  /**
   * Puts a new version in the place of one that is in use, which goes on
   * answering until the new one has loaded (2027-01-01).
   *
   * It used to go the other way round: unload, replace the file, translate,
   * load. For those one to five seconds a search found the source missing, one
   * already inside it failed, and one that asked for it waited for the update.
   * With updates every day that was every day's first search.
   *
   * 1. The new archive goes *beside* the old one. Nothing is moved over a file
   *    that is open, which Windows refuses, and nothing is lost if the app is
   *    closed half way: the record still names the old one, and the new file is
   *    on the list of files to delete until it is taken over.
   * 2. It is translated and checked, several at a time if need be.
   * 3. It is loaded. The runtime lets it take over in one step and closes the
   *    old version when the last call inside it has ended.
   * 4. Only then does the record name it. One that does not load is deleted,
   *    and the old version never noticed.
   *
   * A failure's message continues a sentence that names the version. "does not
   * load" is a verdict on the file, so it is not tried again until there is
   * another one (`isLastingFailure`); "could not be loaded" may pass.
   */
  private async swapIn(
    internalName: string,
    tempPath: string,
    target: string,
    digest: string,
    recordFor: (filePath: string) => PluginData & { meta: SitePlugin }
  ): Promise<{ ok: boolean; message: string }> {
    const oldPath = this.installedPlugins.get(internalName)?.filePath;
    // Content-addressed: one that is there already holds these very bytes.
    let spot = fs.existsSync(target) ? sideBySidePath(target, digest) : target;
    const same = Boolean(oldPath) && samePath(oldPath!, spot);
    const arrive = (file: string) => {
      this.arriving.delete(spot);
      spot = file;
      this.arriving.add(file);
      this.rememberDisplaced(file);
    };
    try {
      if (!same) arrive(spot);
      if (fs.existsSync(spot)) {
        fs.chmodSync(tempPath, 0o666);
        fs.unlinkSync(tempPath);
      } else {
        const placed = await placeArchive({ tempPath, target: spot, digest });
        if (!samePath(placed.path, spot)) arrive(placed.path);
      }

      const params = { pluginId: internalName, path: spot };
      const runtime = await this.startRuntime();
      if (runtime) {
        const inspected = await this.sidecar.call('inspect', params);
        if (inspected.ok && inspected.result?.tier === 'T4_BLOCKED') {
          return { ok: false, message: `does not load (${String(inspected.result.reason || 'the extension runtime cannot run it')})` };
        }
      }

      return await this.oneAtATime(async () => {
        if (!this.installedPlugins.has(internalName)) return { ok: false, message: 'came after it was uninstalled' };
        const record = recordFor(spot);
        const askedAt = Date.now();
        let response: RpcResult = { ok: false };
        let asked: number | undefined;
        // A search that asks for an extension not loaded yet loads the old
        // version, and may be done after this one. Then this one goes again.
        if (runtime) do {
          await this.activating.get(internalName)?.catch(() => false);
          asked = this.loadsAsked.get(internalName);
          response = await this.sidecar.call('load', params);
        } while (response.ok && asked !== this.loadsAsked.get(internalName));

        if (runtime && !response.ok) {
          const verdict = response.errorKind === 'LINKAGE_FAILED' ? 'does not load' : 'could not be loaded';
          return { ok: false, message: `${verdict} (${response.error ?? 'the extension runtime gave no reason'})` };
        }
        if (!this.installedPlugins.has(internalName)) {
          // Uninstalled while it loaded.
          void this.sidecar.call('unload', { pluginId: internalName });
          return { ok: false, message: 'came after it was uninstalled' };
        }

        this.arriving.delete(spot);
        this.installedPlugins.set(internalName, record);
        if (oldPath && !same) this.rememberDisplaced(oldPath);
        this.persist();
        if (response.ok) {
          this.registry?.recordLoadTime(internalName, Date.now() - askedAt);
          this.cold.remove(internalName);
          this.providerNameClashes.delete(internalName);
          this.adoptLoaded(record, response);
        } else {
          // No runtime to judge it by, or to use the old one. It loads when there is one.
          this.forgetLoadedExtension(internalName);
          this.cold.add(internalName);
        }
        return {
          ok: true,
          message:
            this.verifiedArchives.get(internalName)?.reason ??
            'The extension runtime is unavailable, so it could not be analysed.',
        };
      });
    } catch (error) {
      return { ok: false, message: `could not be put in place (${describeError(error)})` };
    } finally {
      this.arriving.delete(spot);
      // The old archive when this went well, the new one when it did not.
      this.sweepDisplacedArchives();
    }
  }

  /** `newest`: part of a run on many, so the best copy listed anywhere is taken, not the one named. */
  public installPlugin(
    plugin: SitePlugin,
    repositoryUrl?: string,
    options: { newest?: boolean } = {}
  ): Promise<{ ok: boolean; message: string; report?: PluginCompatibilityReport }> {
    return this.fetchAndInstall(plugin, repositoryUrl, { newest: options.newest });
  }

  /** Where other copies of an extension are looked up: main's stored lists, minus what is excluded. */
  public setCopySource(source: (internalName: string) => ExtensionCopy[]): void {
    this.copySource = source;
  }

  public copiesOf(internalName: string): ExtensionCopy[] {
    return this.copySource?.(internalName) ?? [];
  }

  /**
   * Downloads the best copy there is and installs it.
   *
   * A list naming a file that is gone, or another file than it describes, is
   * common (82 of 1,495 on 2026-12-25), and another repository often has it.
   * The extension is filed under the repository its file came from, so its
   * updates come from there too. `arrived` runs when the download is here and
   * before it is put in place.
   */
  private async fetchAndInstall(
    plugin: SitePlugin,
    repositoryUrl: string | undefined,
    options: { newest?: boolean; arrived?: () => void } = {}
  ): Promise<{ ok: boolean; message: string; report?: PluginCompatibilityReport }> {
    const started = Date.now();
    const update = this.installedPlugins.has(plugin.internalName);
    const asked: ExtensionCopy = { plugin, repositoryUrl: repositoryUrl ?? plugin.repositoryUrl ?? 'unknown-repository' };
    const copies = copiesToTry(asked, this.copiesOf(plugin.internalName), { newestFirst: options.newest === true });

    const { found, tried, gone, message } = await firstThatDownloads(copies, (copy) =>
      this.downloadPluginArtifact(copy.plugin, copy.repositoryUrl)
    );
    const used = found?.copy ?? copies[0];
    let outcome: { ok: boolean; message: string; report?: PluginCompatibilityReport } = { ok: false, message };
    if (found) {
      options.arrived?.();
      const { staged } = found.result;
      outcome = await this.installStagedPlugin(
        gone.length > 0 ? { ...staged, plugin: { ...staged.plugin, unavailableBuilds: gone } } : staged
      );
    }

    if (outcome.ok) {
      if (used.repositoryUrl !== asked.repositoryUrl) {
        // In use from now on, or its updates would never be looked for.
        this.installedRepoUrls.add(used.repositoryUrl);
        this.persist();
        if (tried.length > 1) {
          outcome = {
            ...outcome,
            message: `${outcome.message} It came from ${repositoryIdentity(used.repositoryUrl)}, because the copy listed first could not be downloaded.`,
          };
        }
      }
      this.failures.clear([plugin.internalName]);
    } else {
      this.failures.record(update ? 'update' : 'install', copies[0].plugin, {
        message: outcome.message,
        tried,
        repositoryUrl: copies[0].repositoryUrl,
      });
    }
    this.sourceObserver?.installed(
      { internalName: plugin.internalName, repositoryUrl: used.repositoryUrl, version: used.plugin.version, update },
      { ok: outcome.ok, message: outcome.message, ms: Date.now() - started }
    );
    return outcome;
  }

  /**
   * Installs one the viewer had excluded, or a video platform, and switches it
   * on. Only once the download is here: one that fails, or is never reached,
   * leaves their choice as it was.
   */
  public installAndSwitchOn(
    plugin: SitePlugin,
    repositoryUrl?: string,
    options: { newest?: boolean } = {}
  ): Promise<{ ok: boolean; message: string; report?: PluginCompatibilityReport }> {
    return this.fetchAndInstall(plugin, repositoryUrl, {
      newest: options.newest,
      arrived: () => {
        if (isDefaultOffExtension(plugin)) this.setDefaultOffAllowed([allowedExtensionKey(plugin.internalName)], true);
        else this.setExtensionsEnabled([plugin.internalName], true);
      },
    });
  }

  /**
   * Uninstall as a background job: under the same lock as an install's place-
   * and-load step, so an `unload` never lands in the middle of another
   * extension's `load` (providers self-register into one global).
   */
  public uninstallPluginExclusive(internalName: string): Promise<{ ok: boolean; message: string }> {
    return this.oneAtATime(async () => {
      if (!this.installedPlugins.has(internalName)) {
        return { ok: false, message: 'It is not installed any more.' };
      }
      const removed = this.uninstallPlugin(internalName);
      return removed
        ? { ok: true, message: 'Uninstalled' }
        : { ok: false, message: 'Could not be uninstalled.' };
    });
  }

  public uninstallPlugin(internalName: string): boolean {
    const record = this.installedPlugins.get(internalName);
    if (!record) return false;

    try {
      if (record.filePath && fs.existsSync(record.filePath)) fs.unlinkSync(record.filePath);
    } catch {
      // Removing the record matters more than removing the file. A loaded
      // archive is held until the `unload` below lands, so it is left for the
      // sweep rather than on disk for good.
      if (record.filePath) this.rememberDisplaced(record.filePath);
    }
    this.installedPlugins.delete(internalName);
    this.failures.clear([internalName]);
    this.uninstalledExtensions.set([internalName], false);
    this.persist();

    // An uninstalled extension must not keep a stored "disabled" decision.
    // Reinstalling it later would otherwise bring it back silently switched
    // off, showing zero providers with nothing on screen to explain it.
    if (this.getDisabledExtensions().includes(internalName)) {
      this.setExtensionsEnabled([internalName], true);
    }

    // Clean up provider registrations for uninstalled extension.
    //
    // The cached description goes with them. A row survives restarts, so
    // leaving one behind would re-advertise the providers of an extension the
    // user has removed, on every launch, with nothing installed to serve them.
    this.registry?.forget(internalName);
    this.liveInJvm.delete(internalName);
    this.providersLoaded = false;
    this.dropProviders(internalName);
    void this.sidecar.call('unload', { pluginId: internalName });
    return true;
  }

  /**
   * Drops everything this process believes about an extension's *loaded* state.
   *
   * Called whenever an archive on disk is replaced — an update, a rollback, a
   * reinstall over the top. The sidecar is told to `unload` at those moments,
   * and until this existed nothing on this side of the boundary was told
   * anything: `liveInJvm` still held the name, so the next `activate` returned
   * `true` without loading, and the providers stayed gone until the app was
   * restarted. That is the "I updated the extension and now it finds nothing"
   * report, and it is invisible from here because every layer reports success.
   *
   * Four things go, and all four matter. The live claim, or nothing reloads.
   * The registry row, because it describes bytes that are no longer on disk and
   * would hydrate the *old* provider set on next launch. The provider entries,
   * because an extension that dropped a provider in the new version would keep
   * answering for it. And the runtime report, because a failure recorded
   * against the previous archive is not evidence about this one.
   *
   * Deliberately not `providersLoaded = false`: the caller reactivates this one
   * archive, and re-running hydration for the other hundred and twenty is the
   * cost that made updating twenty extensions take minutes.
   */
  private forgetLoadedExtension(internalName: string): void {
    this.liveInJvm.delete(internalName);
    this.registry?.forget(internalName);
    this.runtimeReports.delete(internalName);
    this.verifiedArchives.delete(internalName);
    this.providerNameClashes.delete(internalName);
    this.dropProviders(internalName);
  }

  /** Forgets what an extension registered, except the names in `keep`. */
  private dropProviders(internalName: string, keep: CachedProvider[] = []): void {
    for (const [name, provider] of this.providers) {
      if (provider.pluginInternalName !== internalName) continue;
      if (!keep.some((entry) => entry.name === name)) this.providers.delete(name);
    }
  }

  /**
   * Gets the JVM to let go of an extension's archive before it is replaced.
   *
   * A load already running for it is waited out first. Unloading underneath
   * it lets the load finish afterwards, mark the extension live and register
   * the old providers — and the reload after the update then sees it live and
   * never loads the new bytes.
   */
  private async releaseArchive(internalName: string): Promise<void> {
    const wasActivating = this.activating.has(internalName);
    await this.activating.get(internalName)?.catch(() => false);
    if (this.liveInJvm.has(internalName) || wasActivating) {
      try {
        await this.sidecar.call('unload', { pluginId: internalName });
      } catch {
        // Safe if the sidecar is not running or the plugin was never loaded.
      }
    }
    /*
     * Paired with the `unload` rather than placed after the rename: a rename
     * that fails still leaves the old copy dropped from the JVM, and a live
     * claim surviving that would be a provider this process thinks is loaded
     * and nothing can call. Before `inspect` runs, too — that records a fresh
     * runtime report and clearing it afterwards would throw the new one away.
     */
    this.forgetLoadedExtension(internalName);
  }

  /**
   * Moves a verified archive into place, and returns where it went.
   *
   * Usually the canonical Android path. When Windows still holds the old
   * archive it is the path beside it, and the install record has to name
   * whichever one this returns — see `archivePlacement.ts`.
   */
  private async putInPlace(
    internalName: string,
    tempPath: string,
    target: string,
    digest: string,
    previousPath?: string
  ): Promise<string> {
    const placed = await placeArchive({ tempPath, target, digest });
    if (placed.lockedTarget) {
      this.rememberDisplaced(target);
      logger.warn('extension_archive_locked', {
        plugin: internalName,
        locked: target,
        installedAt: placed.path,
      });
    }
    // A record that named some other file — an earlier side-by-side install,
    // or a directory spelled from an older form of the repository URL — names a
    // copy nothing will load again. Remembered, not deleted: the caller sweeps
    // once the record names the new file, or a failure between here and there
    // would leave the record pointing at an archive that is gone.
    if (previousPath && !samePath(previousPath, placed.path) && !samePath(previousPath, target)) {
      this.rememberDisplaced(previousPath);
    }
    return placed.path;
  }

  private rememberDisplaced(file: string): void {
    const pending = this.datastore.getObject<string[]>(DISPLACED_ARCHIVES_KEY, []) ?? [];
    if (pending.some((entry) => samePath(entry, file))) return;
    this.datastore.setObject(DISPLACED_ARCHIVES_KEY, [...pending, file]);
  }

  /**
   * Deletes archives displaced while something held them.
   *
   * Cheap, and safe at any time: a file still held stays on the list for next
   * time, and a file an install record names is never deleted.
   */
  public sweepDisplacedArchives(): void {
    const pending = this.datastore.getObject<string[]>(DISPLACED_ARCHIVES_KEY, []) ?? [];
    if (pending.length === 0) return;
    const recorded = [...this.installedPlugins.values()]
      .map((record) => record.filePath)
      .filter((file): file is string => Boolean(file));
    const arriving = pending.filter((file) => this.arriving.has(file));
    const remaining = [
      ...arriving,
      ...sweepDisplaced(
        pending.filter((file) => !this.arriving.has(file)),
        (file) => recorded.some((current) => samePath(current, file))
      ),
    ];
    if (remaining.length !== pending.length) {
      this.datastore.setObject(DISPLACED_ARCHIVES_KEY, remaining);
    }
  }

  /**
   * Reloads one replaced archive into the JVM, and only that one.
   *
   * The install path used to clear `providersLoaded` and call `loadProviders()`
   * — a whole-catalogue pass — after every single install. On "update all" over
   * twenty extensions that is twenty passes, each re-reading every installed
   * archive's registration, and the user watches a progress bar that has
   * nothing to do with the work being done. Loading the archive that actually
   * changed is the same outcome for a fraction of the cost, and it is the only
   * one that is correct after `forgetLoadedExtension` has dropped the row this
   * extension would otherwise have hydrated from.
   */
  private async reloadInstalledExtension(internalName: string): Promise<boolean> {
    try {
      return await this.activate(internalName);
    } catch (error) {
      console.warn(`[pluginManager] could not reload ${internalName} after install:`, error);
      return false;
    }
  }

  public getInstalledPlugins(): SitePlugin[] {
    return [...this.installedPlugins.values()].map((p) => p.meta);
  }

  /**
   * Install records rather than repository metadata.
   *
   * The updater needs the version that is actually on disk, which is the
   * install record's. `meta` is the repository's description of the plugin at
   * the moment it was fetched, so after an update it can disagree.
   */
  public getInstalledPluginRecords(): Array<PluginData & { meta: SitePlugin }> {
    return [...this.installedPlugins.values()];
  }

  /** The version on disk, for naming which one an outcome belongs to. */
  public installedVersion(internalName: string | undefined): number | undefined {
    return internalName ? this.installedPlugins.get(internalName)?.version : undefined;
  }

  /** What an installed extension's repository says about it. */
  public installedMeta(internalName: string): SitePlugin | undefined {
    return this.installedPlugins.get(internalName)?.meta;
  }

  public analyzePlugin(plugin: SitePlugin): PluginCompatibilityReport {
    const record = this.installedPlugins.get(plugin.internalName);
    return this.analyzer.analyzePlugin(
      plugin.name,
      plugin.internalName,
      record?.filePath ?? plugin.url
    );
  }

  // --- runtime -------------------------------------------------------------

  /**
   * Asks the sidecar to translate and classify an installed archive.
   *
   * Returns `null` only when the sidecar itself is unreachable, which is a
   * different condition from "the plugin does not work" and is reported
   * differently to the user (DROP-34).
   */
  public async inspect(internalName: string, filePath: string): Promise<PluginRuntimeReport | null> {
    const started = await this.sidecar.ensureStarted();
    if (!started) return null;

    const response = await this.sidecar.call('inspect', { pluginId: internalName, path: filePath });

    /**
     * The runtime never answered, so there is no verdict to record.
     *
     * `null` here means exactly what it means two lines above when the process
     * has not started: nothing was learned. Recording `T4_BLOCKED` instead —
     * which is what this did — states that the archive *cannot be loaded*, and
     * two things downstream act on that: `verifyInstalledPlugin` fails, so
     * `ExtensionUpdater` rolls back an update that had already downloaded,
     * verified its SHA-256 and written cleanly; and the report is cached, so
     * the extensions screen shows a working extension as blocked until
     * something re-inspects it.
     *
     * A timeout is the realistic case, not a hypothetical one: a bulk update
     * unloads, translates and reloads each archive in turn against a JVM
     * holding a hundred-plus plugins, and the call deadline is 60s.
     */
    if (isTransportFailure(response)) {
      logger.warn('extension_inspect_unreachable', {
        plugin: internalName,
        errorKind: response.errorKind,
        reason: response.error,
      });
      return null;
    }

    if (!response.ok) {
      const report: PluginRuntimeReport = {
        tier: 'T4_BLOCKED',
        reason: response.error ?? 'The extension runtime could not analyse this plugin.',
        translated: false,
        failureKind: response.errorKind,
      };
      this.runtimeReports.set(internalName, report);
      this.verifiedArchives.set(internalName, {
        filePath,
        tier: report.tier,
        reason: report.reason,
      });
      return report;
    }

    const r = response.result ?? {};
    const report: PluginRuntimeReport = {
      tier: String(r.tier ?? 'T4_BLOCKED'),
      reason: String(r.reason ?? ''),
      translated: Boolean(r.translated),
      lane: r.lane === 'JAR' || r.lane === 'DEX' ? r.lane : undefined,
      classCount: typeof r.classCount === 'number' ? r.classCount : undefined,
      dexCount: typeof r.dexCount === 'number' ? r.dexCount : undefined,
      entryClass: r.entryClass ? String(r.entryClass) : undefined,
      unresolvedCritical: Array.isArray(r.unresolvedCritical)
        ? (r.unresolvedCritical as string[])
        : undefined,
      unresolvedAndroid: Array.isArray(r.unresolvedAndroid)
        ? (r.unresolvedAndroid as string[])
        : undefined,
      failureKind: r.failureKind ? String(r.failureKind) : undefined,
    };
    this.runtimeReports.set(internalName, report);
    this.verifiedArchives.set(internalName, {
      filePath,
      tier: report.tier,
      reason: report.reason,
    });
    return report;
  }

  public getRuntimeReport(internalName: string): PluginRuntimeReport | null {
    return this.runtimeReports.get(internalName) ?? null;
  }

  /**
   * Whether any installed plugin can actually execute.
   *
   * Requires both a live sidecar and the provider API on its classpath; either
   * one alone is not enough, and the UI is told which is missing.
   */
  public async getRuntimeStatus(): Promise<{
    available: boolean;
    installedCount: number;
    reason: string;
    javaVersion?: string;
    sandboxGaps: string[];
    sandbox: SandboxStatus | null;
  }> {
    const status = await this.sidecar.status();
    return {
      available: status.running && status.canExecute,
      installedCount: this.installedPlugins.size,
      reason: status.running
        ? status.canExecute
          ? 'The extension runtime is running and can execute installed extensions.'
          : (status.reason ??
            'The extension runtime is running but the CloudStream provider API is not on its classpath, so extensions cannot be executed.')
        : (status.reason ?? 'The extension runtime is not available.'),
      javaVersion: status.javaVersion,
      sandboxGaps: status.sandboxGaps,
      sandbox: status.sandbox,
    };
  }

  /**
   * Starts the extension runtime again, for a change that only applies at
   * start (the sandbox switch). Archives are loaded again on next use.
   */
  public async restartRuntime(): Promise<boolean> {
    this.sidecar.stop();
    this.liveInJvm.clear();
    return this.sidecar.ensureStarted();
  }

  public shutdown(): void {
    // Written before the JVM goes, or a session that loaded new archives throws
    // its registrations away and pays the full cold load again next launch —
    // which is exactly the cost this cache exists to remove, reappearing on
    // precisely the runs that had just done the work.
    this.registry?.flush();
    this.sidecar.stop();
  }

  /** Wired by `main.ts`; failures are recorded from this class onwards. */
  public setDiagnostics(sink: DiagnosticsSink): void {
    this.diagnostics = sink;
  }

  /**
   * Whether the provider registry has an answer: false until the install
   * records are read, and on a first run until something has registered.
   *
   * Lets a caller tell "no providers" from "not asked yet", which is the whole
   * difference between an empty source list and a loading one.
   */
  public providersReady(): boolean {
    return this.providersLoaded && (this.providers.size > 0 || !this.cold.running);
  }

  /**
   * True when another extension has finished loading and brought providers;
   * false when none is left to wait for, `ms` has passed or `signal` aborts.
   */
  public whenMoreProviders(ms: number, signal: AbortSignal): Promise<boolean> {
    if (!this.cold.running || signal.aborted || ms <= 0) return Promise.resolve(false);
    const before = this.providers.size;
    return new Promise((resolve) => {
      const settle = (more: boolean) => {
        stop();
        clearTimeout(timer);
        signal.removeEventListener('abort', giveUp);
        resolve(more);
      };
      const giveUp = () => settle(false);
      const stop = this.onProviderLoadProgress((progress) => {
        if (progress.providers > before) settle(true);
        else if (!progress.running) settle(false);
      });
      const timer = setTimeout(giveUp, ms);
      signal.addEventListener('abort', giveUp);
    });
  }

  public getProviderLoadProgress(): ProviderLoadProgress {
    return { ...this.loadProgress, providers: this.providers.size };
  }

  public onProviderLoadProgress(
    listener: (progress: ProviderLoadProgress) => void
  ): () => void {
    this.loadProgressListeners.add(listener);
    return () => {
      this.loadProgressListeners.delete(listener);
    };
  }

  private emitLoadProgress(patch: Partial<ProviderLoadProgress>): void {
    this.loadProgress = {
      ...this.loadProgress,
      ...patch,
      providers: this.providers.size,
    };
    const snapshot = this.getProviderLoadProgress();
    for (const listener of this.loadProgressListeners) {
      try {
        listener(snapshot);
      } catch {
        // A listener that throws must not stop the load it is watching.
      }
    }
  }

  /**
   * Wired by `main.ts`; decides which providers a search reaches first.
   *
   * Never which providers a search reaches — `applySearchOrder` refuses any
   * ordering that is not the same set, because a reordering that quietly drops
   * a provider makes a search ask less than the user selected and call the
   * difference "no results".
   */
  public setSearchOrder(order: (names: string[], type?: string) => string[]): void {
    this.searchOrder = order;
  }

  /** Wired by `main.ts`; provider outcomes are counted from here onwards. */
  public setAnalytics(sink: AnalyticsSink): void {
    this.analytics = sink;
    this.publishProvenance();
  }

  public setSourceObserver(observer: SourceObserver): void {
    this.sourceObserver = observer;
  }

  /**
   * Tells the analytics store which extension and repository each provider
   * came from.
   *
   * This class is the only layer that knows. A provider reports its own name
   * and nothing about its ancestry, so without this a poor score is a bare
   * string — and the point of ranking is to be able to say whose code and
   * whose repository is behind it.
   */
  private publishProvenance(onlyProviders?: Iterable<string>): void {
    if (!this.analytics) return;
    if (onlyProviders) {
      for (const name of onlyProviders) {
        if (this.providers.has(name)) {
          this.analytics.describe(name, this.provenanceOf(name));
        }
      }
      return;
    }
    for (const provider of this.providers.values()) {
      this.analytics.describe(provider.name, this.provenanceOf(provider.name));
    }
  }

  /**
   * Where a provider came from: repository ▸ extension ▸ provider.
   *
   * A provider knows its own name and nothing about its ancestry, and this
   * class is the only layer holding the mapping. Everything that needs to
   * attribute a result — a bookmark, a poor ranking, a failure report — needs
   * this, so it is one method rather than three near-copies.
   */
  public provenanceOf(providerName: string): {
    provider: string;
    repositoryId?: string;
    repositoryName?: string;
    extensionInternalName?: string;
    extensionName?: string;
  } {
    const provider = this.providers.get(providerName);
    if (!provider) return { provider: providerName };
    const record = this.installedPlugins.get(provider.pluginInternalName);
    const repoUrl = record?.meta?.repositoryUrl;
    return {
      provider: provider.name,
      repositoryId: repoUrl || SIDELOADED_REPOSITORY_ID,
      repositoryName: repoUrl
        ? (findOfficialRepository(repoUrl)?.name ?? repositoryLabel(repoUrl))
        : 'Sideloaded',
      extensionInternalName: provider.pluginInternalName,
      extensionName: record?.meta?.name ?? provider.pluginInternalName,
    };
  }

  public getProvidersList(): string[] {
    return [...this.providers.keys()];
  }

  private readonly revisions = new WeakMap<ExtensionProvider, { record: PluginData | undefined; id: string }>();

  /** Stable across launches. Installation and hydration replace the record or provider. */
  public providerRevision(name: string): string {
    const provider = this.providers.get(name);
    if (!provider) return '';
    const record = this.installedPlugins.get(provider.pluginInternalName);
    const known = this.revisions.get(provider);
    if (known && known.record === record) return known.id;
    const id = crypto.createHash('sha256').update(JSON.stringify([
      this.sidecar.getProvisioner().generation, name, provider.pluginInternalName, provider.mainUrl,
      record?.meta?.repositoryUrl, record?.version, record?.meta?.fileHash, record?.meta?.jarHash,
    ])).digest('hex');
    this.revisions.set(provider, { record, id });
    return id;
  }

  /** Everything known about the providers installed extensions registered. */
  public getProviders(): ExtensionProvider[] {
    this.ensureProvidersLoaded();
    return [...this.providers.values()];
  }

  /**
   * The repository → extension → provider tree, as the UI needs to draw it.
   *
   * Built here rather than in the renderer because only this class knows which
   * archive a provider came from and which repository that archive came from —
   * a provider reports its own name and nothing about its ancestry.
   *
   * Exactly three levels, always. There is no fourth entity in the CloudStream
   * model: a repository ships archives, an archive registers providers, and a
   * provider is what search actually asks. A tree that appears to nest deeper
   * is a rendering artefact of the common case where an archive registers one
   * provider named after itself, not a real extra level.
   *
   * An extension that registered no providers is still listed, with a reason.
   * It is loading, blocked, or lost its name to another extension, and hiding
   * it would make a failed extension indistinguishable from one that was never
   * installed.
   *
   * Indexed rather than scanned: the corpus runs to hundreds of extensions and
   * hundreds of providers, and filtering the whole registry once per extension
   * made this quadratic in the exact case it has to stay fast for.
   */
  public getProviderTree(): ProviderTreeRepository[] {
    this.ensureProvidersLoaded();
    const disabled = new Set(this.getDisabledProviders());
    const disabledExtensions = new Set(this.getDisabledExtensions());
    const disabledRepositories = new Set(this.getDisabledRepositories());
    const allowAdult = this.adultAllowed();
    const allowedByViewer = this.defaultOffAllowed.snapshot();

    const byExtension = new Map<string, ExtensionProvider[]>();
    for (const provider of this.providers.values()) {
      const bucket = byExtension.get(provider.pluginInternalName);
      if (bucket) bucket.push(provider);
      else byExtension.set(provider.pluginInternalName, [provider]);
    }

    const byRepo = new Map<string, ProviderTreeRepository>();

    for (const record of this.installedPlugins.values()) {
      const repoUrl = record.meta?.repositoryUrl ?? '';
      const repoId = repoUrl || SIDELOADED_REPOSITORY_ID;
      let repo = byRepo.get(repoId);
      if (!repo) {
        // The catalogue is what turns a bare URL into something a user can
        // judge — who publishes it, what it covers, whether the link was ever
        // confirmed to resolve. A sideloaded archive has no entry and gets
        // none of it, which is itself worth showing.
        const catalogued = findOfficialRepository(repoUrl);
        repo = {
          id: repoId,
          url: repoUrl,
          name: catalogued?.name ?? repositoryLabel(repoUrl),
          extensions: [],
          enabled: !disabledRepositories.has(repoId),
          bundled: catalogued?.bundled === true,
          userAdded: !catalogued && repoId !== SIDELOADED_REPOSITORY_ID,
          description: catalogued?.description,
          category: catalogued?.category,
          language: catalogued?.language,
          iconUrl: catalogued?.iconUrl,
          verified: catalogued?.verified,
          homepageUrl: catalogued?.url,
          extensionCount: 0,
          providerCount: 0,
          enabledProviderCount: 0,
          tvTypes: [],
        };
        byRepo.set(repoId, repo);
      }

      const extensionIdentity = { internalName: record.internalName, name: record.meta?.name };
      const extensionHeld = extensionHeldOff(extensionIdentity, allowedByViewer);
      const extensionEnabled = !disabledExtensions.has(record.internalName) && !extensionHeld;
      const extensionEffective = extensionEnabled && repo.enabled;

      const providers: ProviderTreeProvider[] = (byExtension.get(record.internalName) ?? []).map(
        (provider) => {
          const held = providerHeldOffIn(extensionIdentity, provider.name, allowedByViewer);
          const ownEnabled = !disabled.has(provider.name) && !held;
          const adult = isAdultProvider(provider);
          return {
            id: provider.name,
            name: provider.name,
            lang: provider.lang,
            supportedTypes: provider.supportedTypes,
            enabled: ownEnabled,
            // Mirrors `enabledProviderNames` exactly, including the adult gate.
            // If these two ever disagree the screen is lying about what a
            // search will ask, which is the failure this whole tree exists to
            // prevent.
            effectivelyEnabled:
              ownEnabled && extensionEffective && (allowAdult || !isAdultOnlyProvider(provider)),
            extensionInternalName: record.internalName,
            extensionName: record.meta?.name ?? record.internalName,
            repositoryId: repoId,
            repositoryName: repo.name,
            adult,
            ...(held
              ? {
                  defaultOff: defaultOffReason(
                    defaultOffPlatform(record.internalName, record.meta?.name, provider.name)
                  ),
                }
              : {}),
          };
        }
      );
      providers.sort((a, b) => a.name.localeCompare(b.name));

      const tvTypes = [
        ...new Set(providers.flatMap((provider) => provider.supportedTypes)),
      ].sort();

      repo.extensions.push({
        id: record.internalName,
        internalName: record.internalName,
        name: record.meta?.name ?? record.internalName,
        language: record.meta?.language,
        providers,
        enabled: extensionEnabled,
        effectivelyEnabled: extensionEffective,
        ...(extensionHeld
          ? { defaultOff: defaultOffReason(defaultOffPlatform(record.internalName, record.meta?.name)) }
          : {}),
        version: record.version ?? record.meta?.version,
        authors: record.meta?.authors,
        description: record.meta?.description,
        iconUrl: record.meta?.iconUrl,
        fileSize: record.meta?.fileSize,
        repositoryId: repoId,
        repositoryName: repo.name,
        tvTypes,
        enabledProviderCount: providers.filter((provider) => provider.effectivelyEnabled).length,
        ...(providers.length > 0
          ? {}
          : this.notLoadedYet(record.internalName) && (this.cold.running || !extensionEffective)
            ? { notLoaded: true }
            : { unavailableReason: this.explainNoProviders(record.internalName) }),
      });
    }

    // With 18+ off, adult-only content is hidden rather than greyed out: an
    // adult-only provider, an extension made only of them, and a repository
    // left with nothing else. Mixed repositories and mixed extensions stay,
    // with their adult-only extensions/providers hidden and 18+ rows screened
    // downstream. An extension with no providers yet falls back to its declared
    // tvTypes — absence of evidence is not an adult verdict.
    if (!allowAdult) {
      for (const [repoId, repo] of byRepo) {
        const had = repo.extensions.length;
        repo.extensions = repo.extensions.flatMap((ext) => {
          if (ext.providers.length === 0) {
            const meta = this.installedPlugins.get(ext.internalName)?.meta;
            return providerAdultKind(meta?.tvTypes) === 'adult' ? [] : [ext];
          }
          const shown = ext.providers.filter((p) => providerAdultKind(p.supportedTypes) !== 'adult');
          if (shown.length === 0) return [];
          if (shown.length === ext.providers.length) return [ext];
          const tvTypes = [...new Set(shown.flatMap((p) => p.supportedTypes))].sort();
          const enabledProviderCount = shown.filter((provider) => provider.effectivelyEnabled).length;
          return [{ ...ext, providers: shown, tvTypes, enabledProviderCount }];
        });
        const catalogued = findOfficialRepository(repo.url);
        if ((had > 0 && repo.extensions.length === 0) || (had === 0 && catalogued?.adult === true)) {
          byRepo.delete(repoId);
        }
      }
    }

    const repositories = [...byRepo.values()];
    for (const repo of repositories) {
      repo.extensions.sort((a, b) => a.name.localeCompare(b.name));
      repo.extensionCount = repo.extensions.length;
      repo.providerCount = repo.extensions.reduce((n, ext) => n + ext.providers.length, 0);
      repo.enabledProviderCount = repo.extensions.reduce(
        (n, ext) => n + ext.enabledProviderCount,
        0
      );
      repo.tvTypes = [...new Set(repo.extensions.flatMap((ext) => ext.tvTypes))].sort();
    }
    repositories.sort((a, b) => a.name.localeCompare(b.name));
    return repositories;
  }

  /** Why an installed extension contributed nothing selectable. */
  /**
   * Loads the persisted provider origins on first use.
   *
   * Lazy rather than eager because the common path never needs it: origins are
   * only consulted when a provider is missing, which is the exceptional case.
   */
  private providerOriginsLoaded = false;

  private loadProviderOrigins(): Map<string, { internalName: string; pluginName: string }> {
    if (!this.providerOriginsLoaded) {
      const stored = this.datastore.getObject<Record<string, { internalName: string; pluginName: string }>>(
        SETTINGS_KEY_PROVIDER_ORIGINS,
        {}
      );
      if (stored && typeof stored === 'object') {
        for (const [name, origin] of Object.entries(stored)) {
          if (origin?.internalName) this.providerOrigins.set(name, origin);
        }
      }
      this.providerOriginsLoaded = true;
    }
    return this.providerOrigins;
  }

  private rememberProviderOrigin(name: string, internalName: string, pluginName: string): void {
    const origins = this.loadProviderOrigins();
    const existing = origins.get(name);
    if (existing?.internalName === internalName && existing.pluginName === pluginName) return;
    origins.set(name, { internalName, pluginName });
    this.datastore.setObject(SETTINGS_KEY_PROVIDER_ORIGINS, Object.fromEntries(origins));
  }

  /**
   * The provider-to-extension map, for a backup to carry.
   *
   * This is the half of recovery that cannot be re-derived. A provider name is
   * all a `cs3ext://` address holds, and on a machine where nothing is
   * installed there is no live table that can say which extension registered
   * it — so without this a restored library is a list of addresses naming
   * providers nothing can account for.
   */
  public exportProviderOrigins(): Record<string, { internalName: string; pluginName: string }> {
    return Object.fromEntries(this.loadProviderOrigins());
  }

  /**
   * Takes a backup's origin map.
   *
   * A locally observed origin always wins. What is recorded here is what
   * actually registered the provider *on this machine*, which is the truth;
   * the backup's row is a claim about another one, and an extension that has
   * since changed its provider names would otherwise overwrite a correct entry
   * with a stale one.
   */
  public importProviderOrigins(
    incoming: Record<string, { internalName: string; pluginName: string }>
  ): number {
    const origins = this.loadProviderOrigins();
    let added = 0;
    for (const [name, origin] of Object.entries(incoming ?? {})) {
      if (!origin?.internalName || origins.has(name)) continue;
      origins.set(name, { internalName: origin.internalName, pluginName: origin.pluginName });
      added++;
    }
    if (added > 0) {
      this.datastore.setObject(SETTINGS_KEY_PROVIDER_ORIGINS, Object.fromEntries(origins));
    }
    return added;
  }

  /** Extensions a restore said the user had, keyed by internal name. */
  public getKnownPlugins(): KnownPlugin[] {
    const stored = this.datastore.getObject<Record<string, KnownPlugin>>(
      SETTINGS_KEY_KNOWN_PLUGINS,
      {}
    );
    return Object.values(stored ?? {}).filter((row) => row?.internalName && row?.repositoryUrl);
  }

  /**
   * Records what a backup says was installed elsewhere.
   *
   * Later rows win, because a second restore from a newer backup is the one
   * carrying the current version and repository. An entry naming no repository
   * is dropped rather than stored: recovery's whole job is to fetch the
   * archive, and a row it cannot fetch from is a row that makes the button
   * appear and fail.
   */
  public rememberKnownPlugins(rows: Array<Partial<KnownPlugin>>): number {
    const stored = this.datastore.getObject<Record<string, KnownPlugin>>(
      SETTINGS_KEY_KNOWN_PLUGINS,
      {}
    );
    const known: Record<string, KnownPlugin> = { ...(stored ?? {}) };
    let count = 0;
    for (const row of rows ?? []) {
      if (!row?.internalName || !row?.repositoryUrl) continue;
      known[row.internalName] = {
        internalName: row.internalName,
        name: row.name ?? row.internalName,
        repositoryUrl: row.repositoryUrl,
        url: row.url,
        version: row.version,
      };
      count++;
    }
    if (count > 0) this.datastore.setObject(SETTINGS_KEY_KNOWN_PLUGINS, known);
    return count;
  }

  /**
   * Everything `planRecovery` is allowed to see, gathered in one place.
   *
   * Built rather than passed piecemeal so the planner stays pure and the set
   * of inputs is one readable list. `known` is the only entry that can be
   * non-empty on a machine where nothing is installed, which is the case the
   * whole feature exists for.
   */
  private recoveryContext(providers: readonly string[] = []): RecoveryContext {
    const installed = new Map<string, { name: string; repositoryUrl: string }>();
    for (const plugin of this.getInstalledPlugins()) {
      installed.set(plugin.internalName, {
        name: plugin.name,
        repositoryUrl: plugin.repositoryUrl ?? '',
      });
    }

    const registered = new Map<
      string,
      { pluginInternalName: string; pluginName: string; adult: boolean }
    >();
    for (const provider of this.providers.values()) {
      registered.set(provider.name, {
        pluginInternalName: provider.pluginInternalName,
        pluginName: provider.pluginName,
        adult: isAdultProvider(provider),
      });
    }

    const known = new Map<string, { name: string; repositoryUrl: string }>();
    for (const row of this.getKnownPlugins()) {
      known.set(row.internalName, { name: row.name, repositoryUrl: row.repositoryUrl });
    }
    // Uninstalled, but a repository the app already lists still has it.
    for (const provider of providers) {
      const origin = this.loadProviderOrigins().get(provider)?.internalName;
      if (!origin || installed.has(origin) || known.has(origin)) continue;
      const [copy] = this.copiesOf(origin);
      if (copy) known.set(origin, { name: copy.plugin.name || origin, repositoryUrl: copy.repositoryUrl });
    }

    return {
      registered,
      installed,
      repositories: new Set(this.getInstalledRepositories()),
      known,
      origins: new Map(this.loadProviderOrigins()),
      disabledProviders: new Set(this.getDisabledProviders()),
      disabledExtensions: new Set(this.getDisabledExtensions()),
      disabledRepositories: new Set(this.getDisabledRepositories()),
      repositoryIdOf: (internalName) => this.repositoryIdOf(internalName),
      adultAllowed: this.adultAllowed(),
      heldOff: (internalName) =>
        extensionHeldOff({ internalName, name: this.installedPlugins.get(internalName)?.meta?.name }, this.defaultOffAllowed),
    };
  }

  /**
   * Whether the viewer said no to a source, itself or through its extension or
   * repository. Search leaves these out without a word. What setup or a
   * default keeps off is not their choice, so that is still offered.
   */
  public isSourceExcluded(name: string): boolean {
    if (this.disabledProviders.has(name)) return true;
    const internalName = this.providers.get(name)?.pluginInternalName ?? this.loadProviderOrigins().get(name)?.internalName;
    if (!internalName) return false;
    const why = this.exclusionOf({ internalName, name: this.installedPlugins.get(internalName)?.meta?.name });
    return why !== null && why !== 'language' && why !== 'video-platform';
  }

  /**
   * "Exclude" in Search. An extension that is not installed is left out of
   * installs as well, so nothing brings the source back; otherwise it is the
   * source alone, and its extension's others go on answering.
   */
  public excludeSources(names: readonly string[]): void {
    const extensions = new Set<string>();
    const sources: string[] = [];
    for (const name of names) {
      const internalName = this.providers.get(name)?.pluginInternalName ?? this.loadProviderOrigins().get(name)?.internalName;
      if (internalName && !this.installedPlugins.has(internalName)) extensions.add(internalName);
      else sources.push(name);
    }
    this.addBulkExcluded([...extensions]);
    if (sources.length > 0) this.setProvidersEnabled(sources, false);
  }

  /** What it would take to make `provider` answer, without doing any of it. */
  public planProviderRecovery(provider: string): RecoveryPlan {
    return this.explained(planRecovery(provider, this.recoveryContext([provider])));
  }

  /**
   * The same, for a list.
   *
   * One call rather than one per provider, because the case that motivated it
   * is a scope warning naming *seventy* — and seventy IPC round trips, each
   * rebuilding the same context from the same datastore reads, to render one
   * checklist. The context is built once here and shared across every plan.
   */
  public planProviderRecoveryBulk(providers: string[]): RecoveryPlan[] {
    const context = this.recoveryContext(providers);
    return providers.map((provider) => ({
      ...this.explained(planRecovery(provider, context)),
      excluded: this.isSourceExcluded(provider),
    }));
  }

  /** No switch to flip and still not answering: it says why, or the window would offer a button that does nothing. */
  private explained(plan: RecoveryPlan): RecoveryPlan {
    if (plan.blocked || plan.steps.length > 0 || this.isProviderEnabled(plan.provider)) return plan;
    return { ...plan, blocked: this.explainMissingProvider(plan.provider) };
  }

  /**
   * Does it.
   *
   * The plan is recomputed rather than taken from the caller. A renderer that
   * held a plan across a reload — or across another window installing the same
   * extension — would otherwise ask for an install that has already happened,
   * and `installPlugin` would spend the download to find out.
   *
   * Steps run in order and stop at the first failure, because they depend on
   * each other: enabling an extension that failed to install reports success
   * for a switch on nothing. What already succeeded is kept, since a repository
   * added before the archive failed to download is still worth having.
   */
  public async runProviderRecovery(provider: string): Promise<RecoveryOutcome> {
    const plan = this.planProviderRecovery(provider);
    const done: RecoveryOutcome['done'] = [];

    if (plan.blocked) {
      return { ok: false, provider, done, error: plan.blocked };
    }
    if (!isActionable(plan)) {
      return {
        ok: true,
        provider,
        done,
        error: undefined,
      };
    }

    for (const step of plan.steps) {
      try {
        switch (step.kind) {
          case 'add-repository': {
            const result = await this.addRepository(step.target);
            if (!result?.ok) throw new Error(result?.message ?? 'The repository could not be read.');
            break;
          }
          case 'install-extension': {
            const repositoryUrl = plan.extension?.repositoryUrl;
            if (!repositoryUrl) throw new Error('No repository is recorded for this extension.');
            // The stored lists first: forty sources are forty reads of a few lists otherwise.
            const listed = this.copiesOf(step.target);
            const copy = listed.find((candidate) => candidate.repositoryUrl === repositoryUrl) ?? listed[0];
            const entry =
              copy?.plugin ??
              (await this.fetchRepository(repositoryUrl)).plugins.find(
                (candidate) => candidate.internalName === step.target
              );
            if (!entry) {
              /*
               * The extension is gone from the repository it used to be in.
               * Said plainly rather than as a download failure: the archive is
               * not coming back and the user's next move is to find the title
               * elsewhere, not to retry.
               */
              throw new Error(
                `${step.target} is no longer published by that repository. ` +
                  'It may have been renamed or withdrawn.'
              );
            }
            const result = await this.installPlugin(entry, copy?.repositoryUrl ?? repositoryUrl, { newest: true });
            if (!result.ok) throw new Error(result.message);
            break;
          }
          case 'enable-repository':
            this.setRepositoryEnabled(step.target, true);
            break;
          case 'enable-extension':
            this.setExtensionEnabled(step.target, true);
            break;
          case 'enable-provider':
            this.setProviderEnabled(step.target, true);
            break;
        }
        done.push({ kind: step.kind, target: step.target, ok: true });
      } catch (error) {
        const message = describeError(error);
        done.push({ kind: step.kind, target: step.target, ok: false, error: message });
        return { ok: false, provider, done, error: message };
      }
    }

    /*
     * Verified, not assumed. Every step reporting success and the provider
     * still not answering is precisely the bug this replaced — so the claim is
     * checked against the one predicate the rest of the app uses, rather than
     * inferred from the steps having run.
     */
    const enabled = await this.listEnabledProviders(provider);
    if (!enabled.includes(provider)) {
      return {
        ok: false,
        provider,
        done,
        error: this.explainMissingProvider(provider),
      };
    }

    await this.ensureProviderActive(provider);
    return { ok: true, provider, done };
  }

  /**
   * Why a provider name the app is still using no longer answers.
   *
   * The reported failure was a raw runtime exception reaching the screen —
   * `IllegalArgumentException: No loaded provider is named "EinschaltenIn".
   * Loaded: [Aniworld, Serienstream, …]` — a hundred provider names offered as
   * the explanation for one that did not work. It named the one thing the
   * reader already knew and none of the things they could act on.
   *
   * Every branch below is a different action, which is the reason they are told
   * apart at all: turn it back on, reinstall it, wait for the runtime, or stop
   * expecting this address to work and search again.
   */
  public explainMissingProvider(name: string): string {
    if (!this.providersLoaded) {
      return `The extension runtime has not finished loading providers, so ${name} could not be asked yet.`;
    }

    /**
     * Registered but gated off. This is the case a bare "not loaded" hides
     * worst: the extension is installed and working, and one switch — possibly
     * on its repository rather than on it — is why nothing happens.
     */
    const known = this.providers.get(name);
    if (known) {
      if (this.getDisabledProviders().includes(name)) {
        return `${name} is switched off. Turn it back on in Extensions to open this again.`;
      }
      if (this.getDisabledExtensions().includes(known.pluginInternalName)) {
        return `${name} comes from ${known.pluginName}, which is switched off. Turn that extension back on in Extensions.`;
      }
      const repositoryId = this.repositoryIdOf(known.pluginInternalName);
      if (this.getDisabledRepositories().includes(repositoryId)) {
        return `${name} comes from ${known.pluginName}, whose repository is switched off. Turn that repository back on in Extensions.`;
      }
      if (isAdultOnlyProvider(known) && !this.adultAllowed()) {
        return `${name} is an adult-content provider and adult content is turned off in Settings.`;
      }
      return `${name} is installed but the extension runtime does not have it loaded. Restarting the app usually restores it.`;
    }

    /** A name another extension took. The tree reports this; the address cannot. */
    for (const [internalName, clashes] of this.providerNameClashes.entries()) {
      if (clashes.some((entry) => entry.startsWith(`${name} (`))) {
        const record = this.installedPlugins.get(internalName);
        return `${name} is registered by more than one extension, and ${record?.meta?.name ?? internalName} lost the name. Uninstall one of them to use this address.`;
      }
    }

    /**
     * Not registered at all — so the live tables know nothing, and the stored
     * origin is the only thing that can name the extension responsible.
     */
    const origin = this.loadProviderOrigins().get(name);
    if (origin) {
      const record = this.installedPlugins.get(origin.internalName);
      if (!record) {
        return `${name} came from ${origin.pluginName}, which is no longer installed. Reinstall it in Extensions, or search again to find this title elsewhere.`;
      }
      const report = this.runtimeReports.get(origin.internalName);
      if (report?.reason) {
        return `${name} comes from ${origin.pluginName}, which did not load: ${report.reason}`;
      }
      if (this.notLoadedYet(origin.internalName)) {
        if (!this.isExtensionOn(origin.internalName)) {
          return `${name} comes from ${origin.pluginName}, which is switched off. Turn it back on in Extensions.`;
        }
        return this.cold.running
          ? `${name} comes from ${origin.pluginName}, which is still getting ready. Try again in a moment.`
          : `${name} comes from ${origin.pluginName}, which did not load: ${this.explainNoProviders(origin.internalName)}`;
      }
      return `${name} comes from ${origin.pluginName}, which loaded but no longer registers it — the extension has probably changed. Search again to find this title elsewhere.`;
    }

    return `No installed extension provides ${name} any more. Search again to find this title elsewhere.`;
  }

  private explainNoProviders(internalName: string): string {
    const clashes = this.providerNameClashes.get(internalName);
    if (clashes && clashes.length > 0) {
      return `Its provider name is already registered by another extension: ${clashes.join(', ')}.`;
    }
    const report = this.runtimeReports.get(internalName);
    if (report?.reason) return report.reason;
    return this.notLoadedYet(internalName)
      ? (this.runtimeProblem ??
          'The extension runtime stopped answering before this extension loaded. Restart the app to try again.')
      : 'This extension loaded but registered no providers.';
  }

  /** Installed, but nobody knows yet what it provides: it waits, or is loading now. */
  private notLoadedYet(internalName: string): boolean {
    return this.cold.has(internalName) || this.activating.has(internalName);
  }

  // --- provider execution --------------------------------------------------

  /**
   * Makes every installed provider *addressable*, which is not the same as
   * loading it.
   *
   * This used to load all 124 archives into the JVM, in series, on the first
   * search of every launch — measured at **66.8 seconds**, of which ~97% is JVM
   * class loading of the shared 56-jar runtime rather than anything the plugins
   * do. `providerRegistry.ts` carries the three experiments that established
   * that, and rules out the two obvious fixes: caching translation saves 1.4s
   * of it, and loading concurrently saves 1.4x while mis-attributing 176
   * providers to the wrong extension.
   *
   * So it is now in two halves:
   *
   *  1. **Hydrate**, here, at once. Every archive whose registration is already
   *     recorded is described from disk. No sidecar, no JVM, no class loading.
   *     This is enough for the scope picker, the extensions tree, the enable
   *     cascade, `cs3ext://` addressing and the adult gate, which is almost
   *     everything the app does with providers. One recorded under an earlier
   *     runtime is described the same way, and loaded again behind.
   *  2. **Load what is not recorded**, behind (`coldLoads.ts`). A first run, a
   *     new install or a runtime upgrade still pays the real cost — once, only
   *     for what is switched on, and with nobody waiting for it: a first run
   *     used to hold every search and the Extensions screen for the whole pass
   *     (816 s for 798 extensions on one PC, 2026-12-22).
   *
   * Making a *call* is what needs a live plugin, and {@link activate} does that
   * on demand for the handful a search actually asks. The sidecar is not even
   * started when everything hydrates.
   */
  private ensureProvidersLoaded(): void {
    if (this.providersLoaded) return;
    this.providersLoaded = true;
    // Recomputed from scratch each time: an uninstall can resolve a clash,
    // and a stale entry would keep blaming an extension that is now fine.
    this.providerNameClashes.clear();

    const cold: string[] = [];
    for (const record of this.installedPlugins.values()) {
      const { internalName, filePath } = record;
      /**
       * An installed record whose archive is not on disk any more.
       *
       * These used to be filtered out and nothing else, so the extension simply
       * ceased to exist with no report anywhere — and every saved reference to
       * its providers then failed with "no loaded provider is named …", naming
       * a provider rather than the missing file that actually caused it. The
       * archive goes missing for ordinary reasons: a half-finished uninstall, a
       * cleaned `%APPDATA%`, an install copied between machines.
       */
      if (!filePath || !fs.existsSync(filePath)) {
        this.runtimeReports.set(internalName, {
          tier: 'T4_BLOCKED',
          reason: filePath
            ? `Its archive is missing from disk (${filePath}). Reinstall the extension.`
            : 'No archive is recorded for this extension. Reinstall it.',
          translated: false,
          failureKind: 'ARCHIVE_MISSING',
        });
        continue;
      }
      // A load that failed for reasons of its own is reported from the record
      // rather than paid for again — see `ProviderRegistryCache.recordFailure`.
      const failed = this.registry?.readFailure(internalName, filePath);
      if (failed) {
        this.runtimeReports.set(internalName, {
          tier: 'T4_BLOCKED',
          reason: failed.reason,
          translated: false,
          failureKind: failed.kind,
        });
        continue;
      }
      const recorded = this.registry?.read(internalName, filePath);
      if (!recorded) cold.push(internalName);
      const described = recorded ?? this.registry?.readPrevious(internalName, filePath);
      if (described) this.registerProviders(record, described);
    }

    this.cold.reset(this.inLoadOrder(cold));
    this.publishProvenance();
    void this.cold.start();
    // Said when nothing loads, too: the sidebar and the Extensions screen re-read on it.
    if (!this.cold.running) this.emitLoadProgress({ loaded: 0, total: 0, running: false, current: undefined });
  }

  /** Most used first. One known to be slow goes last: it holds up everything behind it. */
  private inLoadOrder(internalNames: string[]): string[] {
    const used = new Map<string, number>();
    for (const [provider, { internalName }] of this.loadProviderOrigins()) {
      used.set(internalName, Math.max(used.get(internalName) ?? 0, this.providerUsage(provider)));
    }
    const slow = (name: string) => Number(this.registry?.isSlow(name) ?? false);
    return internalNames.sort((a, b) => slow(a) - slow(b) || (used.get(b) ?? 0) - (used.get(a) ?? 0));
  }

  /** Starts the extension runtime, and keeps the reason when it will not start. */
  private async startRuntime(): Promise<boolean> {
    const started = await this.sidecar.ensureStarted();
    this.runtimeProblem = started
      ? null
      : ((await this.sidecar.status()).reason ??
        'The extension runtime is not available, so providers cannot be loaded.');
    return started;
  }

  /**
   * Puts one archive's providers into the registry the app addresses.
   *
   * Shared by hydration and by a real load, deliberately: the two must agree on
   * clash resolution and on provenance, and a second copy of this loop is a
   * second place for "which extension owns this name" to be decided
   * differently. The input is the same shape either way — that is what the
   * registry cache stores.
   */
  private registerProviders(
    record: PluginData & { meta: SitePlugin },
    providers: CachedProvider[]
  ): void {
    const pluginName = record.meta?.name ?? record.internalName;
    for (const provider of providers) {
      const name = provider.name;
      if (!name) continue;

      /**
       * A provider name is the app-wide address for a provider — `cs3ext://`
       * URLs, the scope and the enable/disable list all key on it — so two
       * extensions cannot both hold one. The first keeps it, because that is
       * stable across reloads in a way "whichever loaded last" is not.
       *
       * The loser is recorded rather than dropped: without this it shows up in
       * the tree as an extension that registered nothing, which reads as a
       * translation failure and sends whoever investigates to the wrong place
       * entirely.
       */
      const owner = this.providers.get(name);
      if (owner && owner.pluginInternalName !== record.internalName) {
        const clashes = this.providerNameClashes.get(record.internalName) ?? [];
        clashes.push(`${name} (held by ${owner.pluginName})`);
        this.providerNameClashes.set(record.internalName, clashes);
        continue;
      }

      this.rememberProviderOrigin(name, record.internalName, pluginName);
      this.providers.set(name, {
        name,
        pluginInternalName: record.internalName,
        pluginName,
        mainUrl: provider.mainUrl,
        lang: provider.lang,
        hasMainPage: provider.hasMainPage,
        hasQuickSearch: provider.hasQuickSearch,
        supportedTypes: provider.supportedTypes,
      });
    }
  }

  /**
   * Makes a hydrated provider callable, loading its plugin if it is not live.
   *
   * The counterpart to hydration: `ensureProvidersLoaded` makes providers
   * *addressable* from a cached description, and this is what turns one of them
   * into something the JVM can actually run. A search of eight providers loads
   * eight plugins, not a hundred and twenty-four.
   *
   * Returns whether the provider can now be called. `false` is not an error to
   * throw on — the caller reports it through the existing provider-missing
   * path, which knows how to explain *why* a provider is absent.
   */
  private markLive(internalName: string): void {
    const run = this.sidecar.currentRun();
    if (run !== this.liveRun) {
      this.liveInJvm.clear();
      this.liveRun = run;
    }
    this.liveInJvm.add(internalName);
  }

  public setPriorityCoordinator(priority: WorkPriorityCoordinator | null): void {
    this.priority = priority;
  }

  public async ensureProviderActive(providerName: string): Promise<boolean> {
    this.ensureProvidersLoaded();
    const provider = this.providers.get(providerName);
    if (!provider) return false;
    return this.activate(provider.pluginInternalName, { urgent: true });
  }

  /**
   * Loads the extension behind a provider now, ahead of the pass, when it has
   * not loaded once yet: a saved title can name one on a first run.
   */
  private async loadOwnerIfCold(providerName: string): Promise<void> {
    this.ensureProvidersLoaded();
    if (this.providers.has(providerName)) return;
    const owner = this.loadProviderOrigins().get(providerName)?.internalName;
    if (owner && this.notLoadedYet(owner) && this.isExtensionOn(owner)) await this.activate(owner, { urgent: true });
  }

  /**
   * Loads one archive into the JVM, at most once, however many callers ask.
   *
   * The in-flight map is not an optimisation. A search fans out to eight
   * providers at once and several routinely come from one archive, so without
   * it that archive is loaded eight times concurrently — which is precisely the
   * overlapping-load case that mis-attributes providers, arriving through the
   * front door. `PluginHost.registrationLock` is the backstop; this is the fix.
   */
  private async activate(internalName: string, options: { urgent?: boolean } = {}): Promise<boolean> {
    /*
     * A restarted JVM (after a crash, or a sandbox change) holds none of what
     * the last one loaded. Without this, archives loaded before stayed "live",
     * nothing restarted the runtime, and every call answered that it was not
     * running, or that the provider was missing, until the app restarted.
     */
    if (this.sidecar.currentRun() !== this.liveRun) this.liveInJvm.clear();
    if (this.liveInJvm.has(internalName)) return true;

    const inFlight = this.activating.get(internalName);
    if (inFlight) return inFlight;

    const record = this.installedPlugins.get(internalName);
    if (!record?.filePath) return false;
    // Recorded as broken for these bytes; the report already says why.
    if (this.registry?.readFailure(internalName, record.filePath)) return false;

    this.loadsAsked.set(internalName, (this.loadsAsked.get(internalName) ?? 0) + 1);
    const run = (async (): Promise<boolean> => {
      if (!(await this.startRuntime())) {
        // Not this archive's doing: it waits, and loads once the runtime is back.
        this.cold.add(internalName);
        return false;
      }
      this.cold.remove(internalName);

      const askedAt = Date.now();
      const response = await this.sidecar.call(
        'load',
        {
          pluginId: internalName,
          path: record.filePath,
        },
        undefined,
        { urgent: Boolean(options.urgent) }
      );
      this.registry?.recordLoadTime(internalName, Date.now() - askedAt);

      if (!response.ok) {
        const reason = response.error ?? 'The extension runtime could not load this plugin.';
        this.runtimeReports.set(internalName, {
          tier: 'T4_BLOCKED',
          reason,
          translated: false,
          failureKind: response.errorKind,
        });
        getIssueLog()?.recordPluginFailure({
          plugin: record.meta?.name ?? internalName,
          reason,
          kind: response.errorKind,
          tier: 'T4_BLOCKED',
        });
        /**
         * The cached claim is replaced by the failure, not merely withdrawn.
         *
         * A row says "this archive registered these providers last time". An
         * archive that will no longer load has stopped being evidence for that,
         * and leaving the row would advertise dead providers on every launch.
         * Withdrawing it was the old answer, and it made the archive *cold* —
         * loaded again on the next launch, on the path searches wait for. The
         * failure is recorded instead, so it is reported without being re-paid.
         *
         * Unless the runtime never answered. A timeout or a crash says nothing
         * about this archive (`rpcResult.ts`), and the row it already has stays.
         */
        if (!isTransportFailure(response)) {
          this.registry?.recordFailure(internalName, record.filePath, {
            reason,
            kind: response.errorKind,
          });
          this.dropProviders(internalName);
          this.publishProvenance();
        }
        return false;
      }

      this.adoptLoaded(record, response);
      return true;
    })();

    this.activating.set(internalName, run);
    try {
      return await run;
    } finally {
      this.activating.delete(internalName);
    }
  }

  /** What a load that went well says about the extension. */
  private adoptLoaded(record: PluginData & { meta: SitePlugin }, response: RpcResult): void {
    this.runtimeReports.delete(record.internalName);
    this.markLive(record.internalName);
    if (typeof response.result?.tier === 'string') {
      this.verifiedArchives.set(record.internalName, {
        filePath: record.filePath,
        tier: response.result.tier,
        reason:
          typeof response.result.tierReason === 'string'
            ? response.result.tierReason
            : 'Loaded by the extension runtime.',
      });
    }

    /**
     * Re-recorded from the live answer, which may differ from the cached one.
     *
     * A provider the archive no longer registers has to disappear from the
     * registry, and one it has started registering has to appear. Hydration
     * is an optimistic replay; this is the authoritative version, and writing
     * it back is what stops the two drifting apart across launches.
     */
    const described = describeRegistered(response.result?.providers);
    this.registry?.write(record.internalName, record.filePath, described);
    this.dropProviders(record.internalName, described);
    this.registerProviders(record, described);
    this.publishProvenance(described.map((entry) => entry.name));
  }

  /**
   * One load of the background pass (`coldLoads.ts`). Through `activate`, so a
   * search that asks for the same archive joins the load instead of starting a
   * second. False only when the runtime gave no answer.
   */
  private async loadInBackground(internalName: string): Promise<boolean> {
    try {
      return (await this.activate(internalName)) || !this.wentUnanswered(internalName);
    } catch (error) {
      logger.warn('extension_cold_load_failed', { plugin: internalName, error: describeError(error) });
      return true;
    }
  }

  /** Whether the last load failed because the runtime did not answer, not because it refused. */
  private wentUnanswered(internalName: string): boolean {
    const errorKind = this.runtimeReports.get(internalName)?.failureKind;
    return Boolean(errorKind) && isTransportFailure({ ok: false, errorKind });
  }

  /**
   * Loads everything, in the background, so a later search does not have to.
   *
   * The cold cost is unavoidable and mostly one-off — 57s of JVM class loading
   * across a 124-archive install, of which a reload in the same process costs
   * 2.4s. Paying it while the user is reading the home screen is strictly
   * better than paying it when they press search, and it is the same work
   * either way.
   *
   * Deliberately serial and deliberately unhurried. Concurrency was measured at
   * 1.4x for 176 mis-attributed providers, and this runs beside whatever the
   * user is actually doing — a warm-up that competes with a live search for the
   * sidecar's worker pool has made things worse, not better.
   */
  public async warmProviders(options: { signal?: AbortSignal } = {}): Promise<void> {
    const { signal } = options;
    // A new process holds none of the archives the last one displaced.
    this.sweepDisplacedArchives();
    this.ensureProvidersLoaded();
    // What that pass loads is warm already, and two at once would slow each other.
    await this.cold.start();

    /**
     * Only what a search could actually ask, most-used first.
     *
     * This used to warm every installed archive, in install order — switched
     * off, adult-gated and all. On a 468-archive install that is hundreds of
     * loads nobody can reach, and the provider someone searches with every
     * day waited behind them. An archive none of whose providers is enabled is
     * skipped; it loads on demand if it is ever switched back on.
     */
    const enabled = new Set(this.enabledProviderNames());
    const byArchive = new Map<string, number>();
    for (const provider of this.providers.values()) {
      if (!enabled.has(provider.name)) continue;
      const score = this.providerUsage(provider.name);
      byArchive.set(
        provider.pluginInternalName,
        Math.max(byArchive.get(provider.pluginInternalName) ?? 0, score)
      );
    }
    const queue = [...byArchive.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);

    let transportFailures = 0;
    for (const internalName of queue) {
      if (signal?.aborted) return;
      if (this.liveInJvm.has(internalName)) continue;
      // Between archives, not during one: a load that has started must finish
      // or the provider is left half-registered.
      await this.waitForSearchesToFinish(signal);
      if (signal?.aborted) return;
      const loaded = await this.activate(internalName);
      /**
       * A runtime that has stopped answering is not warmed further.
       *
       * Each call into a wedged JVM costs its full deadline, so pressing on is
       * a minute per archive spent proving the same thing — measured at
       * fourteen minutes on the install that found it. Whatever a search asks
       * for still loads on demand once the runtime recovers.
       */
      if (!loaded && (this.runtimeProblem || this.wentUnanswered(internalName))) {
        transportFailures += 1;
        if (transportFailures >= 3) return;
      } else if (loaded) {
        transportFailures = 0;
      }
      // Yield to the event loop between provider archives so background class
      // loading does not starve the main thread or cause UI stutter.
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /**
   * Holds the warm-up while a search is running.
   *
   * The warm-up exists so a later search does not pay the class-loading cost.
   * Paying it *during* a search is the one case where it makes things worse,
   * and being serial does not prevent that — it still keeps the sidecar's
   * bounded pool busy with a 56-jar classpath while eight scrapes queue behind
   * it. Waiting costs the warm-up nothing: it has no deadline, and the searched
   * providers are being loaded by the search anyway.
   *
   * Bounded, because a search that never settles must not stop the warm-up for
   * the rest of the session. Past the cap it proceeds and accepts the
   * contention, which is exactly the behaviour that existed before.
   */
  private async waitForSearchesToFinish(signal?: AbortSignal): Promise<void> {
    if (this.priority) {
      await this.priority.waitForBackgroundTurn(signal);
      if (signal?.aborted) return;
    }
    const deadline = Date.now() + WARMUP_YIELD_LIMIT_MS;
    while ((this.liveSearches > 0 || Boolean(this.priority?.isForegroundBusy())) && Date.now() < deadline) {
      if (signal?.aborted) return;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, WARMUP_YIELD_POLL_MS);
        timer.unref?.();
      });
    }
  }

  /**
   * Providers the user has left switched on; all of them by default.
   *
   * On a first run extensions are still loading, and this answers with those
   * that have. `needed` is a provider the caller cannot do without: its
   * extension is loaded first when it has not been yet.
   */
  public async listEnabledProviders(needed?: string): Promise<string[]> {
    this.ensureProvidersLoaded();
    if (needed) await this.loadOwnerIfCold(needed);
    return this.enabledProviderNames();
  }

  /**
   * The same list without waiting: `undefined` until providers have loaded.
   *
   * For answers that must not block, such as a card's Ready mark; an empty
   * list before loading would read as "every provider is off".
   */
  public enabledProvidersIfLoaded(): string[] | undefined {
    return this.providersReady() ? this.enabledProviderNames() : undefined;
  }

  private adultGate: (() => boolean) | null = null;
  /** Per-launch backoff for providers that keep answering "not now". */
  private readonly cooldown = new ProviderCooldown(Date.now, localOutage);
  /** Services switched off among the built-in providers (`cs3/sharedServices.ts`). */
  private serviceGate: (() => Set<string>) | null = null;

  public setAdultGate(gate: () => boolean): void {
    this.adultGate = gate;
  }

  public setServiceGate(gate: () => Set<string>): void {
    this.serviceGate = gate;
  }

  /** Services an extension provider switch has turned off, for the built-in side. */
  public switchedOffServices(): Set<string> {
    return servicesOff(this.getDisabledProviders());
  }

  public listAdultOnlyProviderNames(): string[] {
    return [...this.providers.values()]
      .filter((provider) => isAdultOnlyProvider(provider))
      .map((provider) => provider.name);
  }

  /**
   * Adult content is opt-in, and the gate lives here on purpose.
   *
   * Every path that reaches a provider — search, the scope picker, source
   * discovery, playback, downloads — funnels through `enabledProviderNames`.
   * Filtering at each of those call sites would mean five places to forget;
   * filtering here means an adult provider is invisible to the app until the
   * user has turned adult content on, whatever repository it arrived in and
   * whether or not that repository was flagged.
   */
  private adultAllowed(): boolean {
    if (this.adultGate) return this.adultGate();
    return this.datastore.getBool(SETTINGS_KEY_ADULT_ENABLED, false);
  }

  /** Whether adult content is allowed right now — for callers that filter rows. */
  public adultContentAllowed(): boolean {
    return this.adultAllowed();
  }

  /** `none`, `mixed` or `adult`, from what the provider declares. */
  public providerAdultKind(name: string): AdultKind {
    const provider = this.providers.get(name);
    return provider ? providerAdultKind(provider.supportedTypes) : 'none';
  }

  /** Whether an installed extension provides only 18+ adult content. */
  public isAdultOnlyExtension(internalName: string): boolean {
    let hasProviders = false;
    for (const provider of this.providers.values()) {
      if (provider.pluginInternalName !== internalName) continue;
      hasProviders = true;
      if (!isAdultOnlyProvider(provider)) return false;
    }
    if (hasProviders) return true;
    const record = this.installedPlugins.get(internalName);
    return providerAdultKind(record?.meta?.tvTypes) === 'adult';
  }

  /**
   * Explicit 18+ titles, removed while adult content is off.
   *
   * - Adult-only provider: returns nothing.
   * - Mixed provider (e.g. 9kMovies): strips explicit 18+ titles mixed into general rows.
   * - General provider: drops only definitively adult items (`adult: true`, `NSFW` type,
   *   adult-only platforms); ambiguous title words are kept visible and blurred in the UI.
   */
  private withoutAdultTitles<T extends { name: string; type?: string; adult?: boolean }>(
    provider: string,
    items: T[]
  ): T[] {
    if (this.adultAllowed()) return items;
    const kind = this.providerAdultKind(provider);
    if (kind === 'adult') return [];
    if (kind === 'mixed') {
      return items.filter(
        (item) =>
          !item.adult &&
          String(item.type ?? '').toUpperCase() !== 'NSFW' &&
          !isSensitiveTitle(item.name)
      );
    }
    return items.filter((item) => !isAdultMedia(item));
  }

  /**
   * Every gate, applied in one place.
   *
   * A provider answers only when nothing above it is switched off: not the
   * provider, not the extension that registered it, not the repository that
   * supplied that extension — and the adult gate on top. Search, the scope
   * picker, source discovery, playback and downloads all funnel through here, so
   * a single decision covers all of them; enforcing the cascade at each call
   * site would be five places to forget it.
   */
  private enabledProviderNames(only?: string[]): string[] {
    const names = only ? [...new Set(only)] : [...this.providers.keys()];
    return names.filter((name) => this.isProviderEnabled(name));
  }

  /** Whether an extension may be used at all: its own switch, its repository's, and the adult gate. */
  private isExtensionOn(internalName: string): boolean {
    const meta = this.installedPlugins.get(internalName)?.meta;
    if (this.disabledExtensions.has(internalName)) return false;
    if (this.disabledRepositories.has(this.repositoryIdOf(internalName))) return false;
    if (extensionHeldOff({ internalName, name: meta?.name }, this.defaultOffAllowed)) return false;
    return this.adultAllowed() || providerAdultKind(meta?.tvTypes) !== 'adult';
  }

  /**
   * The repository an extension came from, as the id the tree uses.
   *
   * A sideloaded archive has no repository URL and shares one synthetic id with
   * every other sideloaded archive, which is correct: they are one group in the
   * tree and the user switches them as one.
   */
  public repositoryIdOf(internalName: string): string {
    const record = this.installedPlugins.get(internalName);
    return record?.meta?.repositoryUrl || SIDELOADED_REPOSITORY_ID;
  }

  public getDisabledProviders(): string[] {
    return this.disabledProviders.list();
  }

  public getDisabledRepositories(): string[] {
    return this.disabledRepositories.list();
  }

  public getDisabledExtensions(): string[] {
    return this.disabledExtensions.list();
  }

  /**
   * Switches a whole repository on or off without touching its files.
   *
   * Returns the new disabled-repository list so the renderer re-renders from
   * what was actually stored rather than from what it assumed — the same shape
   * `setProviderEnabled` already returns, and the reason a failed write shows up
   * as the toggle springing back instead of as a lie on screen.
   */
  public setRepositoryEnabled(repositoryId: string, enabled: boolean): string[] {
    return this.setRepositoriesEnabled([repositoryId], enabled);
  }

  public setRepositoriesEnabled(repositoryIds: string[], enabled: boolean): string[] {
    const stored = this.disabledRepositories.set(repositoryIds, enabled);
    if (enabled) {
      const ids = new Set(repositoryIds);
      this.cold.loadFirst([...this.installedPlugins.keys()].filter((name) => ids.has(this.repositoryIdOf(name))));
    }
    return stored;
  }

  /**
   * One extension's own switch. Turning a video platform on here is the
   * viewer's allowance for it (`defaultOff.ts`): it sticks, and nothing that
   * works on many items at once can give or take it.
   */
  public setExtensionEnabled(internalName: string, enabled: boolean): string[] {
    if (enabled) {
      const record = this.installedPlugins.get(internalName);
      if (isDefaultOffExtension({ internalName, name: record?.meta?.name })) {
        this.defaultOffAllowed.set([allowedExtensionKey(internalName)], true);
      }
      this.takeBackIn([internalName]);
    }
    return this.setExtensionsEnabled([internalName], enabled);
  }

  /**
   * Many at once — Enable all, a region reset. Never turns a video platform
   * on: those stay off until switched on one by one (`defaultOff.ts`).
   */
  public setExtensionsEnabled(internalNames: string[], enabled: boolean): string[] {
    const stored = this.disabledExtensions.set(internalNames, enabled);
    this.languageOffExtensions.set(internalNames, true);
    if (enabled) this.cold.loadFirst(internalNames);
    return stored;
  }

  /** Off because they speak none of the viewer's languages; adding one turns them on. */
  public setOffForLanguage(internalNames: string[]): void {
    this.setExtensionsEnabled(internalNames, false);
    this.languageOffExtensions.set(internalNames, false);
  }

  /**
   * Once per profile: older versions stored setup's language switches with the
   * viewer's own. Setup's are the ones never installed, and the installed ones
   * in a language that was not chosen.
   */
  public separateLanguageOff(speaksChosen: (plugin: SitePlugin) => boolean): void {
    if (this.datastore.getString(SETTINGS_KEY_LANGUAGE_OFF_EXTENSIONS)) return;
    const fromSetup = this.disabledExtensions.list().filter((name) => {
      const meta = this.installedPlugins.get(name)?.meta;
      return meta ? !speaksChosen(meta) : !this.uninstalledExtensions.has(name);
    });
    this.languageOffExtensions.set(fromSetup, false);
  }

  public getLanguageOffExtensions(): string[] {
    return this.languageOffExtensions.list();
  }

  /** Clears the marks that keep an extension out of bulk installs. */
  private takeBackIn(internalNames: string[]): void {
    this.uninstalledExtensions.set(internalNames, true);
    this.bulkExcludedExtensions.set(internalNames, true);
  }

  /**
   * Video platforms the viewer has turned on, as `ext:` / `provider:` /
   * `native:` keys (`src/utils/defaultOff.ts`).
   */
  public getDefaultOffAllowed(): string[] {
    return this.defaultOffAllowed.list();
  }

  /**
   * Turns video platforms on or back to their default, by key. For an explicit
   * choice on those items alone (the Excluded tab's Restore, onboarding's
   * review); also lifts the viewer's own off switch for an allowed item, since
   * "turn this on" means on.
   */
  public setDefaultOffAllowed(keys: string[], allowed: boolean): string[] {
    const stored = this.defaultOffAllowed.set(keys, allowed);
    if (allowed) {
      const extensions = keys.filter((key) => key.startsWith('ext:')).map((key) => key.slice(4));
      const providers = keys.filter((key) => key.startsWith('provider:')).map((key) => key.slice(9));
      if (extensions.length > 0) this.setExtensionsEnabled(extensions, true);
      if (providers.length > 0) this.disabledProviders.set(providers, true);
    }
    return stored;
  }

  /** Whether `provider` is a video platform the viewer has not turned on. */
  private heldOffByDefault(provider: ExtensionProvider): boolean {
    return providerHeldOffIn(
      { internalName: provider.pluginInternalName, name: provider.pluginName },
      provider.name,
      this.defaultOffAllowed
    );
  }

  /** Why bulk and automatic actions leave this extension alone, or null (`cs3/exclusions.ts`). */
  public exclusionOf(plugin: { internalName: string; name?: string }, repositoryUrl?: string): Exclusion | null {
    const name = plugin.internalName;
    return exclusionOf({
      repository: this.repositoryExclusion(repositoryUrl ?? this.repositoryIdOf(name)),
      uninstalled: this.uninstalledExtensions.has(name),
      leftOut: this.bulkExcludedExtensions.has(name),
      off: this.disabledExtensions.has(name),
      offForLanguage: this.languageOffExtensions.has(name),
      heldOff: extensionHeldOff(plugin, this.defaultOffAllowed),
    });
  }

  /** The same for a whole repository. */
  public repositoryExclusion(repoUrl: string): 'repository-removed' | 'repository-off' | null {
    if (this.disabledRepositories.has(repoUrl)) return 'repository-off';
    return !this.installedRepoUrls.has(repoUrl) && isRemovedRepository(this.datastore, repoUrl)
      ? 'repository-removed'
      : null;
  }

  /** Remembers extensions the viewer chose to leave out of installs (onboarding's review). */
  public addBulkExcluded(internalNames: string[]): void {
    if (internalNames.length > 0) this.bulkExcludedExtensions.set(internalNames, false);
  }

  /** The viewer's choices about extensions beyond the switches, for a backup. */
  public extensionMarks(): Record<ExtensionMark, string[]> {
    return {
      uninstalled: this.uninstalledExtensions.list(),
      leftOut: this.bulkExcludedExtensions.list(),
      offForLanguage: this.languageOffExtensions.list(),
      allowed: this.defaultOffAllowed.list(),
    };
  }

  /** Writes one kind of those marks as a restore decided it, and nothing beside it. */
  public setExtensionMark(mark: ExtensionMark, names: string[], marked: boolean): void {
    if (mark === 'uninstalled') this.uninstalledExtensions.set(names, !marked);
    else if (mark === 'leftOut') this.bulkExcludedExtensions.set(names, !marked);
    else if (mark === 'offForLanguage') this.languageOffExtensions.set(names, !marked);
    else this.defaultOffAllowed.set(names, marked);
  }

  public isProviderEnabled(name: string): boolean {
    const provider = this.providers.get(name);
    if (!provider || this.disabledProviders.has(name)) return false;
    if (this.disabledExtensions.has(provider.pluginInternalName)) return false;
    if (this.heldOffByDefault(provider)) return false;
    if (this.disabledRepositories.has(this.repositoryIdOf(provider.pluginInternalName))) return false;
    if (isAdultOnlyProvider(provider) && !this.adultAllowed()) return false;
    // Off anywhere is off everywhere, including a shared built-in service.
    const service = serviceOf(name);
    if (service && (this.switchedOffServices().has(service) || this.serviceGate?.().has(service))) return false;
    return true;
  }

  public setProviderEnabled(name: string, enabled: boolean): string[] {
    if (enabled) {
      const provider = this.providers.get(name);
      if (provider) {
        // Turning one on by hand is the viewer's allowance for it, and for its
        // extension when that is a video platform (`defaultOff.ts`).
        const allow = [allowedProviderKey(name)];
        if (isDefaultOffExtension({ internalName: provider.pluginInternalName, name: provider.pluginName })) {
          allow.push(allowedExtensionKey(provider.pluginInternalName));
        }
        this.defaultOffAllowed.set(allow, true);
        // Also unblock parent extension and repository if they were disabled
        this.setExtensionsEnabled([provider.pluginInternalName], true);
        const repoId = this.repositoryIdOf(provider.pluginInternalName);
        if (repoId && repoId !== SIDELOADED_REPOSITORY_ID) {
          this.setRepositoriesEnabled([repoId], true);
        }
      }
    }
    return this.disabledProviders.set([name], enabled);
  }

  /**
   * Bulk toggle, so enabling a whole repository is one write not twenty. Like
   * `setExtensionsEnabled`, never turns a video platform on.
   */
  public setProvidersEnabled(names: string[], enabled: boolean): string[] {
    return this.disabledProviders.set(names, enabled);
  }

  /**
   * Loads whatever waits to be loaded, behind the caller: the runtime has just
   * been set up, or adult content switched on.
   *
   * `force` loads everything again. Hydration answers from a cache, so merely
   * clearing `providersLoaded` would re-read the same descriptions and change
   * nothing. The cache and the live set are dropped too, so the JVM is
   * genuinely asked again.
   */
  public loadProviders(force = false): void {
    if (force) {
      this.registry?.clear();
      this.liveInJvm.clear();
      this.providers.clear();
      this.providersLoaded = false;
    }
    this.ensureProvidersLoaded();
    void this.cold.start();
  }

  /**
   * Narrows a requested provider list to what is actually switched on.
   *
   * `undefined` means "every enabled provider"; an empty array means none, and
   * the two must stay distinguishable — a scoped search that resolves to
   * nothing has to search nothing, not everything.
   *
   * A named provider that is disabled is dropped rather than re-enabled, which
   * is what keeps the extensions screen authoritative over the scope picker.
   */
  /** The enabled providers (narrowed to `only`), best first: the order a search asks them in. */
  public setSearchOrderScored(scored: () => boolean): void {
    this.searchOrderScored = scored;
  }

  public setProviderUsage(usage: (providerName: string) => number): void {
    this.providerUsage = usage;
  }

  /** True only when the viewer let analytics shape ranking (Settings); the default is the configured order. */
  public isSearchOrderScored(): boolean {
    try {
      return this.searchOrderScored();
    } catch {
      return false;
    }
  }

  /** `type`: the kind of title looked for, when it is known. */
  public rankForSearch(only?: string[], type?: string): string[] {
    const order = this.searchOrder;
    return applySearchOrder(this.enabledProviderNames(only), order && ((names) => order(names, type)));
  }

  /**
   * Searches extension providers, reporting each one the moment it answers.
   *
   * One RPC per provider, rather than the single batched call this replaced.
   * The batched form asked the sidecar for every provider at once and the
   * sidecar collected the futures in order, so the reply landed at the speed of
   * the slowest provider — with fifteen installed, a scrape that took forty
   * seconds held back fourteen answers that were ready in two. Every result was
   * already known long before the user saw any of them.
   *
   * Concurrency is capped because the sidecar dispatches each RPC onto a
   * bounded worker pool (`Main.pool`, sized to the core count); firing a
   * hundred at once would queue there instead of here, and lose the ability to
   * stop early on cancel. The provider calls themselves run on an unbounded
   * pool inside the sidecar, so the cap costs nothing in throughput.
   */
  public async searchEach(
    query: string,
    only: string[] | undefined,
    onProvider: (outcome: ProviderSearchOutcome) => void | Promise<void>,
    signal?: AbortSignal,
    options: { ignoreCooldown?: boolean; ranked?: boolean; front?: () => boolean; urgent?: boolean } = {}
  ): Promise<void> {
    this.ensureProvidersLoaded();
    if (signal?.aborted) return;

    /*
     * Best-first, so the first screen of results arrives sooner.
     *
     * The set is identical either way — this is a sequence, not a filter — but
     * with eight lanes and thirty providers the sequence decides how long the
     * screen stays empty. A lane spent timing out on a dead provider is a lane
     * not spent on one that answers in three hundred milliseconds, and the app
     * has been measuring which is which all along without using it here.
     */
    const ordered = options.ranked ? this.enabledProviderNames(only) : this.rankForSearch(only);
    // A provider paused after repeated rate limits or timeouts is reported, not
    // asked; an exhaustive search (the viewer's "ask everyone") still asks it.
    const { ask: targets, cooling } = options.ignoreCooldown
      ? { ask: ordered, cooling: [] }
      : this.cooldown.partition(ordered);
    for (const entry of cooling) {
      if (signal?.aborted) return;
      await onProvider({
        provider: entry.provider,
        results: [],
        latencyMs: 0,
        cooling: true,
        error: `Paused after repeated failures; asked again in ${Math.ceil(entry.ms / 60_000)} min.`,
      });
    }
    if (targets.length === 0) return;

    this.liveSearches += 1;
    try {
      await this.searchQueue.each(
        query,
        targets,
        {
          adult: this.adultAllowed(),
          revision: (name) => this.providerRevision(name),
          enabled: (name) => this.isProviderEnabled(name),
          front: options.front,
          urgent: options.urgent,
        },
        async (name, sharedSignal) => {
          const outcome = await this.searchOne(query, name, { urgent: options.urgent, signal: sharedSignal });
          if (outcome && !sharedSignal.aborted) this.cooldown.record(name, outcome.error);
          return outcome;
        },
        onProvider,
        signal,
      );
    } finally {
      // In a `finally`, because a cancelled search still has to release the
      // warm-up — otherwise the first abandoned search stops it for the session.
      this.liveSearches = Math.max(0, this.liveSearches - 1);
    }
  }

  /** How many provider searches this app runs at once. */
  public searchConcurrency(): number {
    const stored = this.datastore.getInt(
      SETTINGS_KEY_SEARCH_CONCURRENCY,
      DEFAULT_PROVIDER_SEARCH_CONCURRENCY
    );
    if (!Number.isFinite(stored) || stored <= 0) return DEFAULT_PROVIDER_SEARCH_CONCURRENCY;
    return Math.min(
      MAX_PROVIDER_SEARCH_CONCURRENCY,
      Math.max(MIN_PROVIDER_SEARCH_CONCURRENCY, Math.floor(stored))
    );
  }

  public setSearchConcurrency(value: number): number {
    const clamped = Math.min(
      MAX_PROVIDER_SEARCH_CONCURRENCY,
      Math.max(MIN_PROVIDER_SEARCH_CONCURRENCY, Math.floor(value) || DEFAULT_PROVIDER_SEARCH_CONCURRENCY)
    );
    this.datastore.setInt(SETTINGS_KEY_SEARCH_CONCURRENCY, clamped);
    return clamped;
  }

  public searchConcurrencyBounds(): { min: number; max: number; def: number } {
    return {
      min: MIN_PROVIDER_SEARCH_CONCURRENCY,
      max: MAX_PROVIDER_SEARCH_CONCURRENCY,
      def: DEFAULT_PROVIDER_SEARCH_CONCURRENCY,
    };
  }

  /** One provider's answer, as an outcome rather than a throw. Null when it was stopped. */
  private async searchOne(query: string, name: string, call: CallScope): Promise<ProviderSearchOutcome | null> {
    const started = Date.now();
    /**
     * Loaded now, if it is not already — this is where the cost is paid.
     *
     * A hydrated provider is addressable but has no code running behind it, and
     * this is the moment that stops being enough. Only the providers a search
     * actually asks are loaded, which is the whole saving: eight archives
     * rather than a hundred and twenty-four.
     *
     * A failure is deliberately not short-circuited. The RPC below answers with
     * `PROVIDER_NOT_LOADED`, and that path already knows how to explain whether
     * the extension is disabled, uninstalled or failing to load — a bare
     * `false` here would replace that explanation with silence.
     */
    await this.ensureProviderActive(name);
    if (!this.isProviderEnabled(name)) return null;
    const response = await this.providerCall(name, 'providerSearch', { query, providers: [name] }, call);
    if (call.signal?.aborted) return null;
    const latencyMs = providerLatencyMs(started, response);

    if (!response.ok) {
      const error = response.error ?? 'The extension runtime did not answer.';
      this.diagnostics?.record({
        level: 'error',
        stage: 'search',
        source: name,
        query,
        message: error,
        detail: response.errorKind,
      });
      this.analytics?.observe({
        provider: name,
        stage: 'search',
        outcome: 'failure',
        latencyMs,
        error: response.errorKind ? `${response.errorKind}: ${error}` : error,
      });
      return { provider: name, results: [], latencyMs, error };
    }

    const byProvider = (response.result?.byProvider ?? {}) as Record<string, string>;
    const parsed = byProvider[name] ? safeParse(byProvider[name]) : null;
    if (!parsed) {
      const error = 'The provider returned no usable answer.';
      this.analytics?.observe({
        provider: name,
        stage: 'search',
        outcome: 'failure',
        latencyMs,
        error,
      });
      return { provider: name, results: [], latencyMs, error };
    }
    if (!parsed.ok) {
      const error =
        typeof parsed.error === 'string' ? parsed.error : 'The provider reported a failure.';
      this.diagnostics?.record({
        level: 'error',
        stage: 'search',
        source: name,
        query,
        message: error,
      });
      this.analytics?.observe({
        provider: name,
        stage: 'search',
        outcome: 'failure',
        latencyMs,
        error,
      });
      return { provider: name, results: [], latencyMs, error };
    }

    const results = this.withoutAdultTitles(
      name,
      mapProviderResults(name, parsed.results, {
        isAdultProvider: this.providerAdultKind(name) === 'adult',
      })
    );
    // Recorded at `info`: knowing a provider answered — and how fast — is what
    // makes a later failure by the same provider diagnosable rather than just
    // annoying.
    this.diagnostics?.record({
      level: 'info',
      stage: 'search',
      source: name,
      query,
      message: `${results.length} result(s) in ${latencyMs}ms`,
    });
    // A clean run with no matches is `empty`, not `failure`. An anime provider
    // that has nothing for "Dune" is behaving correctly, and counting that
    // against it would rank providers by catalogue breadth rather than by
    // whether they work. Rows that are something else count as none: some
    // sites answer every search with their front page.
    this.analytics?.observe({
      provider: name,
      stage: 'search',
      outcome: results.some((row) => isRelevant(row, query)) ? 'success' : 'empty',
      produced: results.length,
      latencyMs,
    });
    return { provider: name, results, latencyMs };
  }

  /**
   * Searches every enabled extension provider and waits for all of them.
   *
   * The batch form, for callers with nothing to do with a partial answer —
   * source discovery, which cannot start a stream from half a result set.
   */
  /**
   * What a provider offers to browse.
   *
   * Cheap on the sidecar — `mainPage` is a declared property, not a request —
   * but it still needs the plugin *loaded*, because the property lives on the
   * provider instance. That is the whole cost of this call and the reason it is
   * separate from {@link loadCatalogPage}: opening a provider's browse screen
   * pays one activation, and every row after that is a fetch.
   */
  public async loadCatalog(providerName: string): Promise<ProviderCatalog> {
    const unavailable = (reason: string): ProviderCatalog => ({
      provider: providerName,
      hasMainPage: false,
      sections: [],
      unavailableReason: reason,
    });

    if (!this.isProviderEnabled(providerName)) {
      return unavailable(this.explainMissingProvider(providerName));
    }

    await this.ensureProviderActive(providerName);
    const response = await this.providerCall(providerName, 'providerMainPageSections', { provider: providerName });

    if (!response.ok) {
      const reason =
        response.errorKind === 'PROVIDER_NOT_LOADED'
          ? this.explainMissingProvider(providerName)
          : (response.error ?? 'The extension runtime did not answer.');
      return unavailable(reason);
    }

    const parsed = safeParse(String(response.result?.json ?? ''));
    if (!parsed?.ok) {
      return unavailable(
        typeof parsed?.error === 'string'
          ? parsed.error
          : 'The provider returned no usable answer.'
      );
    }

    const sections: ProviderCatalogSection[] = Array.isArray(parsed.sections)
      ? (parsed.sections as Array<Record<string, unknown>>)
          .filter((raw) => typeof raw?.name === 'string')
          .map((raw) => ({
            name: String(raw.name),
            data: typeof raw.data === 'string' ? raw.data : '',
            horizontalImages: raw.horizontalImages === true,
          }))
      : [];

    const hasMainPage = parsed.hasMainPage === true;
    return {
      provider: providerName,
      hasMainPage,
      sections,
      unavailableReason:
        hasMainPage && sections.length > 0
          ? undefined
          : `${providerName} does not publish a browsable catalogue — search it instead.`,
    };
  }

  /**
   * One page of one catalogue row.
   *
   * Counted through the analytics like a search, and for the same reason: a
   * provider whose catalogue times out is a provider that will time out when
   * someone tries to play from it. `empty` stays distinct from `failure` here
   * too — a row that has run out of pages has not malfunctioned.
   */
  public async loadCatalogPage(
    providerName: string,
    section: ProviderCatalogSection,
    page: number
  ): Promise<ProviderCatalogPage> {
    const requested = Math.max(1, Math.floor(page) || 1);
    const empty = (error?: string): ProviderCatalogPage => ({
      provider: providerName,
      section: section.name,
      page: requested,
      items: [],
      lists: [],
      hasNext: false,
      error,
      fetchedAt: Date.now(),
    });

    if (!this.isProviderEnabled(providerName)) {
      return empty(this.explainMissingProvider(providerName));
    }

    await this.ensureProviderActive(providerName);
    const started = Date.now();
    const response = await this.providerCall(providerName, 'providerMainPage', {
      provider: providerName,
      section: section.name,
      data: section.data,
      page: requested,
      horizontalImages: section.horizontalImages === true,
    });
    const latencyMs = providerLatencyMs(started, response);

    const fail = (message: string): ProviderCatalogPage => {
      this.diagnostics?.record({
        level: 'error',
        stage: 'search',
        source: providerName,
        query: section.name,
        message,
      });
      this.analytics?.observe({
        provider: providerName,
        stage: 'search',
        outcome: 'failure',
        latencyMs,
        error: message,
      });
      // The reason travels with the page. Returning a bare empty page here made
      // a timeout or a blocked host read as "nothing in this row".
      return empty(message);
    };

    if (!response.ok) return fail(response.error ?? 'The extension runtime did not answer.');

    const parsed = safeParse(String(response.result?.json ?? ''));
    if (!parsed) return fail('The provider returned no usable answer.');
    if (!parsed.ok) {
      return fail(
        typeof parsed.error === 'string' ? parsed.error : 'The provider reported a failure.'
      );
    }

    /**
     * A provider may answer one request with several rows — upstream's
     * `HomePageResponse` carries a list — so the items are flattened onto the
     * row that was asked for. Rendering the provider's sub-rows as though the
     * app had requested them would put rows on screen the user cannot page.
     */
    const items: SearchResponse[] = [];
    const lists: ProviderCatalogPage['lists'] = [];
    const isAdultProvider = this.providerAdultKind(providerName) === 'adult';
    const sectionIsAdult = isSensitiveRow({ name: section.name, data: section.data });
    if (Array.isArray(parsed.sections)) {
      for (const raw of parsed.sections as Array<Record<string, unknown>>) {
        // Unnamed items are kept: a home-page row is often posters only —
        // NetMirror sends 340 items, every one with an empty `name` — and
        // Android draws them as poster cards. The title comes with `load()`.
        const subRowName = typeof raw?.name === 'string' ? raw.name : '';
        const listItems = mapProviderResults(providerName, raw?.items, {
          allowUnnamed: true,
          isAdultProvider,
          isAdultRow: sectionIsAdult || isSensitiveRowLabel(subRowName),
        });
        items.push(...listItems);
        lists.push({
          name: subRowName,
          horizontalImages: raw?.horizontalImages === true,
          items: listItems,
        });
      }
    }

    this.analytics?.observe({
      provider: providerName,
      stage: 'search',
      outcome: items.length > 0 ? 'success' : 'empty',
      produced: items.length,
      latencyMs,
    });

    return {
      provider: providerName,
      section: section.name,
      page: requested,
      items,
      lists,
      hasNext: parsed.hasNext === true && items.length > 0,
      fetchedAt: Date.now(),
    };
  }

  public async searchAll(query: string, only?: string[]): Promise<SearchResponse[]> {
    const out: SearchResponse[] = [];
    await this.searchEach(query, only, (outcome) => { out.push(...outcome.results); });
    return out;
  }

  public async loadMedia(url: string): Promise<LoadResponse | null> {
    let ref = parseExtensionUrl(url);
    if (!ref && (url.startsWith('http://') || url.startsWith('https://'))) {
      for (const p of this.providers.values()) {
        if (p.mainUrl && url.startsWith(p.mainUrl)) {
          ref = { provider: p.name, target: url };
          break;
        }
      }
    }
    if (!ref) return null;

    /**
     * A links handle is not a page address, and asking anyway blames the wrong
     * party.
     *
     * `load()` fetches what it is given. Handed the JSON blob a provider built
     * for its own `loadLinks`, it reaches OkHttp and throws
     * `Expected URL scheme 'http' or 'https'…` — which was recorded against the
     * *provider* at stage `detail`, counted as a provider failure by the ranking,
     * and shown to the viewer as the reason their title would not play. None of
     * that is true: the provider is fine and the call should never have been
     * made. Refusing here keeps the blame where it belongs and lets callers fall
     * back on their own real diagnosis.
     */
    /**
     * …but JSON is also a legitimate *page* handle for part of the corpus.
     * MovieBox Native's catalogue and search rows carry
     * `{"season":0,"isMovie":true,"episode":0,"id":"…"}` as `SearchResponse.url`,
     * and HDO's carry `{"imdbID":…}` — exactly what their `load()` expects.
     * Refusing JSON outright made every one of those posters unopenable
     * (measured 2026-10-02, MovieBox Native "Ice Cream Man"). So a JSON target
     * is asked, and only a reply proving it was a links blob — OkHttp refusing
     * it as a URL — is turned into the handle explanation, unscored.
     */
    const speculative = looksLikeLinksHandle(ref.target);

    await this.loadOwnerIfCold(ref.provider);
    if (!this.isProviderEnabled(ref.provider)) {
      throw new Error(
        `The extension provider "${ref.provider}" is currently disabled. Enable it to view this content.`
      );
    }

    await this.ensureProviderActive(ref.provider);

    const startedAt = Date.now();
    const response = await this.providerCall(
      ref.provider,
      'providerLoad',
      { provider: ref.provider, url: ref.target },
      { urgent: true }
    );
    const latencyMs = providerLatencyMs(startedAt, response);

    /**
     * Every way this can fail says which way it was.
     *
     * It used to return a bare `null` for all of them, which the detail view
     * could only render as "Could not load details for this title." — the same
     * sentence whether the extension runtime was down, the provider threw, the
     * scraped page had changed shape, or the title genuinely no longer exists.
     * Four different problems, three of them actionable, one message.
     */
    /** Records the failure and hands back the error to throw. */
    const fail = (message: string, detail?: string): Error => {
      if (speculative && /no scheme was found|Expected URL scheme|unexpected url/i.test(message)) {
        const handle =
          `That address is a playback handle from ${ref.provider}, not a page it can open. ` +
          'Search for the title again to get a fresh page.';
        // Recorded so a copied report can find it, never scored: the call was our guess.
        this.diagnostics?.record({
          level: 'warn',
          stage: 'detail',
          source: ref.provider,
          url,
          message: handle,
          detail: message,
        });
        return new Error(handle);
      }
      // A provider that is not loaded was never asked, so it is a warning about
      // the app's state rather than an error the provider committed.
      const absent = detail === 'PROVIDER_NOT_LOADED';
      this.diagnostics?.record({
        level: absent ? 'warn' : 'error',
        stage: 'detail',
        source: ref.provider,
        url,
        message,
        detail,
      });
      // Not scored: ranking a provider down for having been switched off is the
      // silently-punitive behaviour the ranking is built to avoid.
      if (!absent) {
        this.analytics?.observe({
          provider: ref.provider,
          stage: 'detail',
          outcome: 'failure',
          latencyMs,
          error: detail ? `${detail}: ${message}` : message,
        });
      }
      return new Error(message);
    };

    if (!response.ok) {
      /**
       * A provider the runtime does not have is the one failure this side can
       * explain better than the runtime can. The runtime knows only that the
       * name is absent; the host knows whether the extension behind it is
       * switched off, uninstalled, blocked at load, or beaten to its own name —
       * and each of those is a different thing for the reader to do.
       */
      if (response.errorKind === 'PROVIDER_NOT_LOADED') {
        throw fail(this.explainMissingProvider(ref.provider), response.errorKind);
      }
      throw fail(response.error ?? 'The extension runtime did not answer.', response.errorKind);
    }

    const parsed = safeParse(String(response.result?.json ?? ''));
    if (!parsed) throw fail(`${ref.provider} returned a reply that could not be read.`);
    if (!parsed.ok) {
      throw fail(
        typeof parsed.error === 'string'
          ? `${ref.provider}: ${parsed.error}`
          : `${ref.provider} could not load this title.`
      );
    }
    if (!parsed.found) throw fail(`${ref.provider} no longer has a page for this title.`);
    if (!parsed.detail) throw fail(`${ref.provider} returned a page with no details on it.`);

    this.analytics?.observe({
      provider: ref.provider,
      stage: 'detail',
      outcome: 'success',
      produced: 1,
      latencyMs,
    });

    const detail = parsed.detail as Record<string, unknown>;
    const episodes = Array.isArray(detail.episodes)
      ? (detail.episodes as Array<Record<string, unknown>>).map((episode) => ({
          name: episode.name ? String(episode.name) : `Episode ${episode.episode ?? ''}`,
          // The episode's `data` is the opaque handle loadLinks must be given
          // back, so it is what the URL has to carry — not the page address.
          url: buildExtensionUrl(ref.provider, String(episode.data ?? '')),
          episode: typeof episode.episode === 'number' ? episode.episode : undefined,
          season: typeof episode.season === 'number' ? episode.season : undefined,
          posterUrl: episode.posterUrl ? String(episode.posterUrl) : undefined,
          rating: typeof episode.rating === 'number' ? episode.rating : undefined,
          description: episode.description ? String(episode.description) : undefined,
          date: episode.date ? String(episode.date) : undefined,
        }))
      : undefined;

    const isAdultProvider = this.providerAdultKind(ref.provider) === 'adult';
    const detailName = String(detail.name ?? '');
    const detailType = detail.type as LoadResponse['type'];
    const isAdultDetail =
      isAdultProvider ||
      String(detailType ?? '').toUpperCase() === 'NSFW' ||
      isSensitiveTitle(detailName);

    return {
      name: detailName,
      url,
      apiName: detail.apiName ? String(detail.apiName) : ref.provider,
      type: detailType,
      ...(isAdultDetail ? { adult: true } : {}),
      posterUrl: detail.posterUrl ? String(detail.posterUrl) : undefined,
      year: typeof detail.year === 'number' ? detail.year : undefined,
      plot: detail.plot ? String(detail.plot) : undefined,
      rating: typeof detail.rating === 'number' ? detail.rating : undefined,
      tags: Array.isArray(detail.tags) ? (detail.tags as string[]) : undefined,
      duration:
        typeof detail.duration === 'number' ? `${detail.duration} min` : undefined,
      episodes,
      actors: Array.isArray(detail.actors) ? (detail.actors as string[]) : undefined,
      /*
       * Related titles, re-addressed exactly like search results.
       *
       * They arrive as whole search responses, and a recommendation is only
       * useful if it can be opened — which means its URL has to carry the
       * provider that produced it, the same way every other row does.
       * `mapProviderResults` is that rule, so it is reused rather than
       * restated; it also drops entries missing a name or url, which providers
       * do emit.
       */
      recommendations: this.withoutAdultTitles(
        ref.provider,
        mapProviderResults(ref.provider, detail.recommendations, { isAdultProvider })
      ),
      // A film has no episode list; its `dataUrl` is the playable handle and is
      // re-addressed the same way an episode's is.
      id: undefined,
      isLive: detail.isLive === true ? true : undefined,
      ...(detail.dataUrl
        ? { dataUrl: buildExtensionUrl(ref.provider, String(detail.dataUrl)) }
        : {}),
    } as LoadResponse & { dataUrl?: string };
  }

  /** Resolves playable links for one movie or episode handle. */
  public async loadLinks(url: string): Promise<ExtractorLink[]> {
    return (await this.loadLinksDetailed(url)).links;
  }

  /**
   * Link resolution, with the reason attached when there is nothing to return.
   *
   * `loadLinks` returning a bare `[]` is why "the extension provider returned
   * no playable links for this item" was the only thing anyone could ever be
   * told. That sentence covers a timeout, a thrown extractor, a blocked host, a
   * provider with no `loadLinks` at all, a title that genuinely has no sources,
   * and a reply full of links with empty URLs — six situations, three of them
   * actionable, one message. The empty list still goes back, because a failed
   * resolve is not an exception at this layer; what changes is that the caller
   * can now say which of the six it was.
   */
  /**
   * @param options.speculative
   *   This call is a guess, so its failure is not evidence about the provider.
   *
   *   `ContentService.extensionSources` tries `loadLinks` before `load` because
   *   many providers' link handle really is a page address — but for the ones
   *   whose handle is their own JSON, that first call throws inside the
   *   provider (`JsonParseException: Unrecognized token 'https'`, seen from
   *   BollyFlix, HDO and CineSimkl in three separate sessions). The retry then
   *   works and the viewer gets their film, while the doomed first call was
   *   logged as "the site has probably changed" and counted against a provider
   *   that did nothing wrong.
   *
   *   Marked rather than skipped: the diagnosis is still produced and still
   *   returned, because when the retry *also* fails it is the only account of
   *   what the viewer asked for. What a guess must never do is move a score.
   * @param options.onLinks
   *   Gets the links found so far, while the site is still being asked.
   * @param options.signal
   *   Stops the request once every caller of it has given up; what the site
   *   had given by then is the answer.
   */
  public async loadLinksDetailed(
    url: string,
    options: CallScope & { speculative?: boolean; onLinks?: (links: ExtractorLink[]) => void } = {}
  ): Promise<{ links: ExtractorLink[]; diagnosis?: SourceDiagnosis }> {
    // One provider request per handle at a time (Content Validation PRD
    // Phase 4): the detail page's prefetch and a Play press, or two episodes'
    // walks, ask for the same links within seconds, and each extra call is one
    // more chance of a rate limit. Callers get their own copy of the list.
    const { speculative = false, urgent = !speculative } = options;
    const key = `${speculative ? 's' : 'f'}|${url}`;
    const result = await this.linksInFlight.run(
      key, '', () => true,
      (emit, signal) => this.loadLinksOnce(url, speculative, emit, { urgent, signal }),
      { onProgress: options.onLinks, signal: options.signal }
    );
    return { ...result, links: [...result.links] };
  }

  private readonly linksInFlight = new SharedDiscovery<{ links: ExtractorLink[]; diagnosis?: SourceDiagnosis }, ExtractorLink[]>();

  /** At most a few background requests per provider at once (`cs3/providerSlots.ts`). */
  private readonly providerSlots = new ProviderSlots();

  /**
   * One provider request, through that provider's slots. The wait for a slot
   * is added to `queuedMs`, so `providerLatencyMs` never scores a provider
   * for the app's own queue, as it already does for the JVM's.
   */
  private providerCall(
    provider: string,
    method: string,
    params: Record<string, unknown>,
    options: CallScope & { onPart?: (json: string) => void } = {}
  ): Promise<RpcResult> {
    const asked = Date.now();
    return this.providerSlots.run(
      provider,
      async () => {
        const waited = Date.now() - asked;
        const visit = await this.siteVisit(provider);
        const response = await this.sidecar.call(method, visit ? { ...params, visit } : params, PROVIDER_CALL_TIMEOUT_MS, { ...options, provider });
        return waited > 0 ? { ...response, queuedMs: (response.queuedMs ?? 0) + waited } : response;
      },
      options
    );
  }

  private async loadLinksOnce(
    url: string,
    speculative: boolean,
    onLinks: (links: ExtractorLink[]) => void,
    call: CallScope
  ): Promise<{ links: ExtractorLink[]; diagnosis?: SourceDiagnosis }> {
    const ref = parseExtensionUrl(url);
    if (!ref) {
      return {
        links: [],
        diagnosis: {
          kind: 'unreadable-reply',
          stage: 'links',
          summary: 'This item does not carry an extension address, so no provider could be asked.',
          address: url,
          facts: [{ label: 'address', value: url }],
          at: Date.now(),
        },
      };
    }
    await this.ensureProviderActive(ref.provider);

    const startedAt = Date.now();
    const found = new LinkCollector(ref.provider, onLinks);
    const response = await this.providerCall(
      ref.provider,
      'providerLoadLinks',
      { provider: ref.provider, data: ref.target, stream: true },
      {
        ...call,
        onPart: (json) => {
          const link = safeParse(json);
          if (link) found.add(link);
        },
      }
    );
    found.stop();
    // To its first link, when it gave one: that is the wait a viewer has with this provider.
    const latencyMs = providerLatencyMs(startedAt, response, found.firstAt);

    const some = (links: ExtractorLink[], note = ''): { links: ExtractorLink[] } => {
      this.diagnostics?.record({
        level: 'info',
        stage: 'links',
        source: ref.provider,
        url,
        message: `${links.length} playable link(s)${note}`,
      });
      this.analytics?.observe({
        provider: ref.provider,
        stage: 'links',
        outcome: 'success',
        produced: links.length,
        latencyMs,
      });
      return { links };
    };

    /** Shared shape for the four ways this ends with nothing. */
    const nothing = (
      kind: DiagnosisKind,
      summary: string,
      options: { hint?: string; error?: string; extra?: DiagnosisFact[]; level?: 'error' | 'warn' } = {}
    ): { links: ExtractorLink[]; diagnosis: SourceDiagnosis } => {
      this.diagnostics?.record({
        // A guess that did not come off is a `warn`, not an `error`. The log is
        // meant to be a tool for finding real problems, and this one produced
        // an error line per film for providers that were working.
        level: speculative ? 'warn' : (options.level ?? 'error'),
        stage: 'links',
        source: ref.provider,
        url,
        message: speculative
          ? `${summary} (asked speculatively with a page address; retrying properly)`
          : summary,
        detail: options.error,
      });
      /**
       * A provider that was never asked is not a provider that failed.
       *
       * `provider-missing` means the extension is switched off, uninstalled or
       * blocked — nothing about the scraper was exercised. Recording a failure
       * would rank it down for having been turned off, and the ranking is
       * meant never to be silently punitive.
       */
      // `provider-missing` is filtered centrally now (see `UNSCORED_FAILURE_KINDS`);
      // what is decided here is the thing only this call site knows — whether
      // the call was worth making at all.
      if (!speculative) {
        this.analytics?.observe({
          provider: ref.provider,
          stage: 'links',
          // A provider that ran and has nothing is `empty`; one that broke is
          // `failure`. The ranking treats them differently and the distinction
          // is only available here.
          outcome: kind === 'no-links' ? 'empty' : 'failure',
          latencyMs,
          error: options.error ?? summary,
        });
      }
      return {
        links: [],
        diagnosis: {
          kind,
          stage: 'links',
          summary,
          hint: options.hint,
          provider: ref.provider,
          address: url,
          at: Date.now(),
          facts: [
            { label: 'provider', value: ref.provider },
            { label: 'address', value: url },
            { label: 'handle', value: ref.target },
            { label: 'took', value: `${latencyMs} ms` },
            ...(options.error ? [{ label: 'reported', value: options.error }] : []),
            ...(options.extra ?? []),
          ],
        },
      };
    };

    const parsed = response.ok ? safeParse(String(response.result?.json ?? '')) : null;
    if (parsed?.ok || found.links.length > 0) this.rememberSubtitles(url, parsed?.subtitles);
    // A site that broke or ran out of time still gave the links it had found by then.
    if (!parsed?.ok && found.links.length > 0) {
      return some(found.links, `, then: ${response.error ?? parsed?.error ?? 'no answer'}`);
    }
    // Stopped before it gave any: that says nothing about the site.
    if (call.signal?.aborted) return { links: [] };

    if (!response.ok) {
      const error = response.error ?? 'The extension runtime did not answer.';

      /** See the matching branch in `loadMedia` for why this is answered here. */
      if (response.errorKind === 'PROVIDER_NOT_LOADED') {
        const explanation = this.explainMissingProvider(ref.provider);
        return nothing('provider-missing', explanation, {
          error,
          // Not `failure`: the provider did not fail, it was not there to try.
          // Counting it against the provider's score would rank an extension
          // down for having been switched off.
          level: 'warn',
          extra: [{ label: 'errorKind', value: 'PROVIDER_NOT_LOADED' }],
          hint: FAILURE_KIND_LABELS['provider-missing'].hint,
        });
      }

      const kind: DiagnosisKind =
        response.errorKind === 'TIMEOUT'
          ? 'timeout'
          : classifyFailure(`${response.errorKind ?? ''} ${error}`);
      return nothing(
        kind,
        kind === 'timeout'
          ? `${ref.provider} did not answer in time.`
          : `${ref.provider} could not be reached.`,
        {
          error,
          extra: response.errorKind ? [{ label: 'errorKind', value: response.errorKind }] : [],
          hint:
            kind === 'timeout'
              ? 'The site is slow or unreachable from here. Other providers may still have this title.'
              : undefined,
        }
      );
    }

    if (!parsed?.ok) {
      const error =
        typeof parsed?.error === 'string'
          ? parsed.error
          : 'The provider returned an unreadable reply for this item.';
      const kind = classifyFailure(error);
      return nothing(kind, summarizeLinkFailure(ref.provider, kind, error), {
        error,
        hint: FAILURE_KIND_LABELS[kind as FailureKind]?.hint,
      });
    }

    const rawLinks = Array.isArray(parsed.links)
      ? (parsed.links as Array<Record<string, unknown>>)
      : [];

    if (rawLinks.length === 0) {
      // The provider ran. Whether that is a fault depends on what it said about
      // itself, and the bridge already reports it.
      const reportedFailure = parsed.reportedSuccess === false;
      return nothing(
        reportedFailure ? 'provider-error' : 'no-links',
        reportedFailure
          ? `${ref.provider} reported a failure while resolving this item.`
          : `${ref.provider} has no sources for this item.`,
        {
          level: reportedFailure ? 'error' : 'warn',
          hint: reportedFailure
            ? 'The extension ran but could not extract anything. Worth reporting to its maintainer.'
            : 'Try “Find more sources” to ask the other enabled providers.',
        }
      );
    }

    const links = rawLinks.map((link) => mapProviderLink(link, ref.provider));
    const usable = links.filter(hasAddress);
    if (usable.length === 0) {
      return nothing(
        'links-unusable',
        `${ref.provider} returned ${links.length} source(s), none with a usable address.`,
        {
          hint: 'The extractor produced results but could not resolve them to a playable URL — usually the file host changed.',
          extra: links.slice(0, 5).map((link, index) => ({
            label: `source ${index + 1}`,
            value: `${link.name} → ${link.url || '(empty)'}`,
          })),
        }
      );
    }

    return some(usable);
  }

  /** The subtitles in each links answer of this launch, by its handle, oldest first. */
  private readonly linkSubtitles = new Map<string, Array<{ lang: string; url: string }>>();

  private rememberSubtitles(url: string, raw: unknown): void {
    const subtitles = (Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [])
      .filter((s) => s.url)
      .map((s) => ({ lang: String(s.lang ?? 'Unknown'), url: String(s.url) }));
    this.linkSubtitles.delete(url);
    this.linkSubtitles.set(url, subtitles);
    if (this.linkSubtitles.size > 200) this.linkSubtitles.delete(this.linkSubtitles.keys().next().value!);
  }

  /**
   * Subtitles a provider offered with its links. They are part of that answer,
   * so the site is asked only when this launch has none for the handle: every
   * play used to ask the whole site a second time.
   */
  public async loadSubtitles(url: string): Promise<Array<{ lang: string; url: string }>> {
    if (!this.linkSubtitles.has(url)) {
      await this.loadLinksDetailed(url, {
        // Joins the request that is running, whichever way it was asked.
        speculative: !this.linksInFlight.has(`f|${url}`),
        // Already given up: takes the answer, and does not keep a title that was left going.
        signal: AbortSignal.abort(),
      });
    }
    return this.linkSubtitles.get(url) ?? [];
  }
}
