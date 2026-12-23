# PRD: Web Server Deployment & Browser-First Architecture (Supabase Postgres + Hosted Backend)

> **Status 2026-12-17 (Plan or proposal; not a statement of current code).** A repository-wide check found 1 file name(s) here that no longer exist in the code, e.g. `docker-compose.yml`. The text below is kept as written at its date. See [docs/doc-status-register.md](../doc-status-register.md).

- **Status:** Proposed (2026-12-06)
- **Tracking Issue:** https://github.com/dipenparmar12/cs3/issues/32
- **Owner:** CloudStream 3 Desktop maintainers
- **Goal:** Make CloudStream 3 accessible directly in any modern web browser without requiring users to download or install the Electron desktop app, while persisting user preferences, watch history, bookmarks, and source profiles in Supabase Postgres.

---

## 1. Problem & Motivation

Today, CloudStream 3 Desktop is distributed as a platform-specific Electron installer/portable binary (~240–270 MB) bundling a jlinked Java 21 runtime, FFmpeg, ffprobe, and mpv. This creates adoption friction for casual users who want instant access from any device (laptop, tablet, phone, shared computer) without installing software or managing updates.

Deploying a web-hosted edition allows users to open a URL, sign in, and immediately browse, search, and stream using the existing React 19 UI and `.cs3` extension ecosystem, with their preferences and library synced in Supabase Postgres.

---

## 2. Current Codebase Coupling (Measured 2026-12-06)

An audit of `desktop/` shows the UI and business logic are cleanly separated by the preload bridge, making a web port structurally practical:

- **Renderer (`desktop/src/`):** React 19 + Vite 8. Talks to the backend exclusively through `window.cloudstream` (**635 call sites** across `desktop/src/`). Uses `<video>`, `hls.js`, and `shaka-player` for in-browser playback.
- **IPC Bridge (`desktop/electron/preload.ts`):** Exposes **~387 `ipcRenderer.invoke` / `ipcRenderer.on` channels**.
- **Main Process (`desktop/electron/`):** Only **18 files** directly import `'electron'`:
  - **Core/Host:** `main.ts`, `preload.ts`, `datastore.ts`, `networkSettings.ts`, `pluginManager.ts`
  - **Sidecar & Providers:** `cs3/sidecarSupervisor.ts`, `cs3/runtimeProvisioner.ts`, `cs3/diagnostics.ts`, `cs3/discovery.ts`, `cs3/providerAnalytics.ts`, `cs3/webViewHost.ts`
  - **Desktop-only / Packaging / Test:** `aria2Engine.ts`, `binaryDownloader.ts`, `ytdlpEngine.ts`, `media/mpvOverlayWindow.ts`, `metadata/enrichmentService.ts`, `smokeTest.ts`, `smokeDeep.ts`
- **Sidecar (`sidecar/`):** Standalone Java 21+ JVM process (`cs3-sidecar.jar`) executing DEX-translated Android `.cs3` extensions over local RPC. Already decoupled from Electron.

---

## 3. Hosting Feasibility Analysis

### 3.1 Hostinger Shared Hosting (No Root Access) — Not Feasible for Full CS3

| Component | Requirement | Shared Hosting Verdict |
|---|---|---|
| `.cs3` Extension Sidecar (`sidecar/`) | Long-running Java 21+ JVM daemon (~300–512 MB+ RAM) | **Blocked.** No Java 21 runtime; persistent background daemons are killed. |
| Media Transcoding (`electron/media/`) | FFmpeg / ffprobe binaries + sustained CPU | **Blocked.** Cannot install binaries; CloudLinux/LVE CPU limits terminate transcoding. |
| Stream Proxy (`MediaProxy`) | Long-lived HTTP streaming connections with custom `Referer`/`User-Agent`/`Cookie` | **Unreliable.** Shared hosting enforces strict request timeouts, entry-process caps, and bandwidth throttling. |
| WebView / CF Solver (`cs3/webViewHost.ts`) | Headless Chromium / Electron `BrowserWindow` | **Blocked.** Cannot run Chromium without root/container. |
| Torrents (`webtorrent`) | Native addons (`node-datachannel`, `utp-native`), TCP/UDP ports, disk | **Blocked & violates ToS.** Shared hosts prohibit BitTorrent/P2P traffic. |
| Native Player (`mpv`) | Desktop binary | **Not applicable on web.** |
| React Frontend (`desktop/src/`) | Static HTML/JS/CSS | **Supported.** |

**What works on Hostinger Shared Hosting + Supabase ("Lite" mode only):**
Static React frontend + Supabase Auth/Postgres + a lightweight JS-only API (metadata/TMDB and JS-only providers whose streams play directly in the browser without proxying or transcoding). This **cannot** run `.cs3` Android extensions, FFmpeg, or header-protected streams.

### 3.2 Recommended Hosting: VPS (Root / Docker) + Supabase Postgres

To preserve the `.cs3` extension ecosystem and stream proxy, the backend must run on a **VPS with root/Docker access** (e.g., Hostinger KVM 1/2 VPS, Hetzner, DigitalOcean, or Oracle Cloud Always Free):

- **Frontend:** Static Vite build hosted on Hostinger Shared Hosting, Cloudflare Pages, Vercel, or served directly by the VPS behind Nginx/Caddy.
- **Database & Auth:** **Supabase Postgres** (Auth, Row-Level Security, user preferences, watch history, bookmarks, saved searches, source profiles).
- **Application Server (VPS):** Dockerized Node.js API server + Java 21 JVM sidecar + authenticated `MediaProxy` (+ optional FFmpeg and Playwright/Chromium in later phases).

---

## 4. Target Architecture

```text
┌─────────────────────────────────────────────────────────────────┐
│ Browser (React 19 UI — reused from desktop/src/)                │
│  • Web adapter implementing window.cloudstream over HTTPS + WS  │
│  • Playback via <video> + hls.js + shaka-player (no mpv)        │
│  • Desktop-only controls hidden via isWeb capability flag       │
└───────────────┬───────────────────────────────┬─────────────────┘
                │ Auth + User State             │ Extensions + Media Proxy
                │ (Supabase SDK / REST)         │ (HTTPS + WebSocket)
                ▼                               ▼
┌──────────────────────────────┐  ┌──────────────────────────────────────────┐
│ Supabase (Postgres + Auth)   │  │ Web Backend (VPS — Docker)               │
│  • auth.users + RLS policies │  │  • Node.js API replacing ipcMain         │
│  • user_preferences          │  │  • Shared Java 21 Sidecar (.cs3 plugins) │
│  • watch_history             │  │  • Signed, auth-gated MediaProxy         │
│  • library_bookmarks         │  │  • Optional FFmpeg remux/transcode queue │
│  • source_profiles           │  │  • Optional Playwright WebView solver    │
│  • saved_searches            │  │                                          │
│  • user_repositories         │  │                                          │
└──────────────────────────────┘  └──────────────────────────────────────────┘
```

### 4.1 Electron Decoupling Strategy (`desktop/electron/`)

| Category | Files | Web Strategy |
|---|---|---|
| **Replace with HTTP/WS Server** | `main.ts`, `preload.ts` | Expose REST + WebSocket endpoints behind Supabase JWT verification. Keep Electron entrypoints untouched so desktop builds continue working. |
| **Replace with Supabase Postgres** | `datastore.ts`, `profiles/*`, `storage/*` | Introduce a `StorageAdapter` interface: local JSON/file implementation for Electron, Supabase Postgres implementation for Web. |
| **Adapt (remove `electron` imports)** | `networkSettings.ts`, `pluginManager.ts`, `cs3/sidecarSupervisor.ts`, `cs3/diagnostics.ts`, `cs3/discovery.ts`, `cs3/providerAnalytics.ts`, `metadata/enrichmentService.ts` | Replace `app.getPath('userData')` with a configurable `DATA_DIR` env var; replace Electron `net` with Node `fetch`/`undici`. |
| **Disable / Gate on Web (`isWeb`)** | `media/mpvOverlayWindow.ts`, `aria2Engine.ts`, `binaryDownloader.ts`, `ytdlpEngine.ts`, `cs3/runtimeProvisioner.ts`, `appUpdate/*`, `torrent/*`, `smokeTest.ts`, `smokeDeep.ts` | Return capability-unavailable stubs on web and hide corresponding UI panels. |
| **Optional Phase 3 Replacement** | `cs3/webViewHost.ts` | Optionally replace Electron `BrowserWindow` with headless Playwright/Chromium on VPS; otherwise mark WebView-dependent providers as unsupported on web. |

### 4.2 Proposed Supabase Postgres Schema

All tables reference `auth.users(id)` with Row-Level Security (`auth.uid() = user_id`):

- `user_preferences (user_id PK, settings_json jsonb, updated_at timestamptz)` — UI theme, player defaults, subtitle styling, search mode, provider ranking weights.
- `library_bookmarks (id uuid PK, user_id, provider_id, content_url, title, poster_url, media_type, status, previous_playbacks jsonb, updated_at)` — Saved titles and kept playback sources.
- `watch_history (id uuid PK, user_id, provider_id, content_url, episode_key, position_sec, duration_sec, last_source jsonb, watched_at)` — Continue watching and resume continuity.
- `source_profiles (id uuid PK, user_id, name, languages text[], content_types text[], provider_ids text[], is_default bool, updated_at)` — Custom search source lists.
- `saved_searches (id uuid PK, user_id, query, filters jsonb, created_at)` — Saved search queries.
- `user_repositories (id uuid PK, user_id, repo_url, enabled_plugins text[], updated_at)` — Per-user enabled extension preferences (actual `.cs3` JAR/DEX binaries are managed by the server admin or a shared curated pool for security).

---

## 5. Requirements

### 5.1 Functional Requirements
1. **Zero-install browser access:** Users open the web app in Chrome, Edge, Firefox, or Safari (desktop or mobile) and use Home, Search, Detail, Library, History, and Player views without installing Electron.
2. **Authentication & Multi-User Isolation:** Users sign in via Supabase Auth. Preferences, bookmarks, watch history, and source lists are strictly isolated per user via Postgres RLS.
3. **Extension Execution:** The backend executes `.cs3` providers via the existing Java 21 sidecar for catalogue, search, detail, and link extraction, streaming incremental search results over WebSocket/SSE.
4. **In-Browser Playback:** Streams play via `<video>`, `hls.js`, and `shaka-player`. Header-protected streams route through the server's `MediaProxy`.
5. **Dual-Target Codebase:** Desktop (Electron) builds must remain 100% functional; web-specific adaptations live behind clean adapters and runtime capability flags (`isWeb`).

### 5.2 Security & Non-Functional Requirements
1. **No Open Proxy Abuse:** `MediaProxy` URLs must be cryptographically signed (HMAC), scoped to a user/session, and short-lived (e.g., 2–4 hours TTL), with SSRF protection blocking loopback/private IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.169.254`, etc.).
2. **No Arbitrary User `.cs3` Uploads (Initial Release):** `.cs3` extensions execute arbitrary JVM bytecode inside the sidecar. In a shared web server, only admin-approved repositories/extensions may be loaded by the JVM; users toggle which installed extensions they want active in their Supabase profile.
3. **Rate Limiting & Resource Caps:** Per-user API rate limits, bounded sidecar concurrency, and optional concurrency caps on FFmpeg transcoding sessions.
4. **Graceful Degradation:** Unsupported codecs (e.g., AC-3/DTS/MKV without server transcoding) display a clear viewer message and offer failover to browser-compatible sources.

---

## 6. Operational Risks & Trade-Offs

- **Datacenter IP Blocking:** Unlike desktop (where requests originate from each user's residential IP), a hosted backend shares one VPS IP. Upstream streaming hosts and Cloudflare may rate-limit or block datacenter IPs.
- **Bandwidth Multiplication:** Every GB streamed through `MediaProxy` consumes **2 GB** of VPS transfer (1 GB ingress + 1 GB egress). Direct browser-playable streams should bypass the proxy whenever CORS/headers allow.
- **Transcoding CPU Ceiling:** A 2–4 vCPU VPS can handle only ~1–2 concurrent 1080p software transcodes. MVP should prefer direct/remuxed HLS/MP4 playback and treat server-side transcoding as an opt-in Phase 3 feature.
- **Hosting ToS & Legal Considerations:** Publicly proxying third-party streams or running BitTorrent on a hosted server carries DMCA/ToS liability. WebTorrent must remain disabled on hosted servers; deployments should be targeted at private/self-hosted use.

---

## 7. Phased Rollout & Effort Estimates (1 Developer)

| Option / Scope | Target Hosting | Included Capabilities | Estimated Effort |
|---|---|---|---|
| **Option A — Shared Hosting Lite** | Hostinger Shared + Supabase | React UI, Supabase Auth & state, metadata, JS-only direct sources. *(No `.cs3`, no FFmpeg, no torrents)* | 2–3 weeks |
| **Option B — Web MVP (Recommended first milestone)** | $5–10/mo VPS + Supabase | Full `.cs3` JVM sidecar, search/detail/links, signed `MediaProxy`, HLS/MP4 browser playback, Supabase Auth & storage. *(No torrents, no mpv, no heavy transcode)* | 2–3 weeks |
| **Option C — Full Web Port** | 4+ vCPU VPS + Supabase | Option B + FFmpeg remux/transcode queue, Playwright WebView solver, Docker Compose deployment, observability. | 4–6 weeks |
| **Option D — Public Multi-User SaaS** | Multi-node + CDN + Supabase | Option C + autoscaling transcode workers, proxy rotation, billing/abuse controls. | 3+ months |

### Implementation Phases (Targeting Option B → C)

- **Phase 1 — Supabase Schema, Auth & Storage Adapter (~3–4 days)**
  - Create Postgres migrations + RLS policies for preferences, bookmarks, history, source profiles, and saved searches.
  - Add login/account UI in `desktop/src/` (gated by `isWeb`) and implement `SupabaseStorageAdapter`.
- **Phase 2 — Electron-Free Node Server & Sidecar Host (~5–7 days)**
  - Decouple the 7 adaptable files in `desktop/electron/` from Electron APIs (`app.getPath`, `net`).
  - Expose authenticated REST + WebSocket APIs wrapping `PluginManager`, `ContentService`, `Metadata`, `Subtitles`, and `MediaProxy` (with HMAC-signed URLs + SSRF guard).
- **Phase 3 — Renderer Web Shim & Feature Gating (~5–7 days)**
  - Implement a browser `window.cloudstream` client mapping IPC methods to HTTP/WS/Supabase calls.
  - Hide desktop-only UI (mpv, local downloads, torrents, runtime installer, auto-updater) when `isWeb` is true.
  - Package backend + sidecar in a `Dockerfile` / `docker-compose.yml` for one-command VPS deployment.
- **Phase 4 — Media Resilience & Hardening (Option C, ~7–10 days)**
  - Optional bounded FFmpeg remux/transcode queue for non-browser codecs.
  - Optional Playwright/Chromium worker for WebView-dependent providers.
  - Load/bandwidth telemetry and per-user rate limits.

---

## 8. Open Decisions

1. **Deployment scope:** Personal / invite-only self-hosted VPS (Option B) vs. open public web app?
2. **Hosting upgrade:** Confirm whether to provision a KVM VPS (e.g., Hostinger KVM / Oracle Free / Hetzner) or constrain to Option A (Shared Hosting Lite without `.cs3` plugins).
3. **Extension curation policy:** Which `.cs3` repositories are pre-installed on the shared server by the admin?
