# CloudStream 3 Desktop (`desktop`)

This directory contains the desktop frontend and Electron main process for **CloudStream 3 Desktop**.

For the complete project overview, end-to-end architecture, JVM sidecar explanation, and contribution guidelines, see the root [**README.md**](../README.md).

---

## 🛠 Tech Stack

- **Desktop Shell:** [Electron](https://www.electronjs.org/) (v43+) with isolated context bridge (`electron/preload.ts`)
- **Frontend:** [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Vite 8](https://vitejs.dev/)
- **Streaming & Media:** [hls.js](https://github.com/video-dev/hls.js/), [WebTorrent](https://webtorrent.io/), custom FFmpeg / ffprobe adaptive transcode engine
- **UI Icons & Styling:** [Lucide React](https://lucide.dev/), Modular Vanilla CSS design tokens

---

## 🚀 Quick Development Scripts

Run all commands from within `desktop/`:

| Command | Action |
|---|---|
| `bun install` | Install all dependencies |
| `bun run dev` | Start Vite dev server + Electron with HMR and live reload |
| `bun run typecheck` | Typecheck entire project via `tsc -b` |
| `bun run test` | Run all test suites (or `bun run test <alias/filter...>` for single/selected suites) |
| `bun run test:electron` | Alias for `bun run test` (runs test suite runner) |
| `bun run test --fast` | Run all unit test suites in ~5s (skips slow ffmpeg/mpv integration suites) |
| `bun run test --list` | List all test suites and their aliases |
| `bun run test media` | Run codec decision engine & webview tests |
| `bun run test pipeline` | Run full media transcode pipeline tests (requires FFmpeg) |
| `bun run test cache` | Run source-cache expiry and invalidation tests |
| `bun run test native` | Drive a real mpv process (skips itself when mpv is absent) |
| `bun run electron:build` | Build production installer and portable `.exe` into `release/` |

---

## 📂 Directory Layout

- [`electron/`](./electron/): Node.js main process services
  - `main.ts`: Electron window lifecycle, background services, IPC routing
  - `preload.ts`: Type-safe context bridge (`window.electronAPI`)
  - `contentService.ts`: Search, metadata, and link resolution pipeline
  - `playbackSession.ts`: Live streaming sessions and source switching
  - `media/`: Media inspection, capability probing, and adaptive transcoding
  - `cs3/`: JVM sidecar supervision, plugin management, and title enrichment
  - `torrent/`: WebTorrent streaming engine and indexer integration
  - `datastore.ts`: Android-compatible SharedPreferences JSON persistence
  - `cs3/`: extensions, backup and reset, extension jobs and updates, live channels
  - `telemetry/`: opt-in diagnostics and usage analytics
  - `profiles/`, `storage/`: per-profile data and app reset
- [`src/`](./src/): React 19 Renderer application
  - `views/`: Home, Search, Detail, Library, History, Live, OTT platform, Torrent, Settings
  - `components/`: video player, Extensions screen, Live TV and radio, search and source scope, settings, backup and reset, download center, regions and onboarding
  - `types/`: Shared IPC and domain type definitions
