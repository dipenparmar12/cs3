---
issue: 32
url: https://github.com/dipenparmar12/cs3/issues/32
created: 2026-12-06
github_state: open
status: to-do
tags: [to-do, enhancement, architecture]
---

# #32 Web Server Deployment & Browser-First Architecture (VPS + Supabase Postgres)

- **Issue:** [#32](https://github.com/dipenparmar12/cs3/issues/32)
- **GitHub state:** open · labels: enhancement
- **Created:** 2026-12-06
- **Tags:** `to-do` `enhancement` `architecture`

## Update 2026-12-22: checked against the code

Not started. No web server or browser version is in the code.

Left: everything; the scope decision comes first.

## Summary

Run CS3 in any browser: a web shim for `window.cloudstream`, Supabase Postgres for user state, and a hosted Node + Java sidecar backend on a VPS.

## Details

- Hostinger shared hosting is not enough: no root, so no Java sidecar, ffmpeg, Chromium or WebTorrent. Use a VPS with Docker.
- Supabase: Auth, RLS, tables for preferences, bookmarks, watch history, source profiles, saved searches and repositories.
- Backend: decouple the 18 Electron-importing modules; signed, expiring, SSRF-guarded MediaProxy.
- Phased: Phase 1 schema and auth (3–4 days); Phase 2 Electron-free server and sidecar host (5–7 days); later full web port.

## Current state in the repo

- Reference PRD named in the issue: `docs/roadmap/2026-12-web-server-deployment-and-supabase-architecture-prd.md` (not checked in this pass).

## Open questions / next steps

- Confirm the MVP scope (Option B) before starting Phase 1.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
