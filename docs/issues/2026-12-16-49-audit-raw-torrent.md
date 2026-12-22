---
issue: 49
url: https://github.com/dipenparmar12/cs3/issues/49
created: 2026-12-16
github_state: open
status: completed
tags: [completed, bug, torrent, audit]
---

# #49 Audit Raw Torrent providers

- **Issue:** [#49](https://github.com/dipenparmar12/cs3/issues/49)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `bug` `torrent` `audit`

## Update, 2026-12-22: engines audited again

Measurements, what was taken out and why, and what was added: [torrent engines plan](../roadmap/2026-12-22-torrent-engines-plan.md). 11 engines are on and answered under five DNS choices (53 of 55 checks). Taken out: KnightCrawler, AnimeTosho, AniDex. Off by default: eight that did not answer on any address. Added: Meteor, TorrentsDB, Peerflix, nekoBT, and Comet at its new address. The wait before a torrent starts is shorter too (step 4 of the plan).

## Summary

Audit all torrent indexers. Drop the ones that fail (404s, timeouts, bad responses), record when and why each was excluded, and research public replacements.

## Details

- Screenshot shows a site test panel: 18 sites, 8 switched on.
- OK: Torrentio (500 results), Knaben (5), Torrents-CSV (0), SubsPlease (90 in 19.7 s), LimeTorrents (0), MediaFusion (0), EZTV (0 in 20 s), The Pirate Bay (0).
- Timed out: SolidTorrents, Nyaa, 1337x, BitSearch, TheRARBG, YTS.
- Errors: EXT Torrents ("Unknown indexer 'extto'"), Comet and KnightCrawler (`net::ERR_NAME_NOT_RESOLVED`), AnimeTosho (HTTP 404).
- Wanted: keep only reliable indexers, keep an exclusion note with date and reason, and add new public sources with a confidence check.

## Current state in the repo

- Indexers are in `desktop/electron/torrent/indexers/` (`builtins.ts`, `scrapers.ts`, `aggregators.ts`, `torznab.ts`).
- Deadlines and cooldowns exist: `torrent/indexerBudget.ts`, `torrent/swarmHealth.ts`.

## Screenshots

![49-torrent-sites-1.png](assets/49-torrent-sites-1.png)

![49-torrent-sites-2.png](assets/49-torrent-sites-2.png)

## Open questions / next steps

- Re-test from the same network; DNS failures may be local (see `networkSettings.ts`).

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
