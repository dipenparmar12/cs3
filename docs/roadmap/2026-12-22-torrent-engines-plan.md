# Torrent engines plan and screen

**Status:** built 2026-12-22, all four steps. Status is kept in [ROADMAP](./ROADMAP.md) §2. Follows [issue #49](../issues/2026-12-16-49-audit-raw-torrent.md): keep what works, note what was taken out and why, add reliable replacements.

## 1. Measured, 2026-12-22

One home connection, no VPN. A public-domain film, an episode of a freely shared series and an anime, asked through the app's own reading code.

**DNS makes no difference here.** 67 addresses were looked up through the system, Cloudflare, Google and AdGuard: all four agreed on every one. 13 do not exist any more. The rest of the failures come after the lookup (connection reset or never opened), so the DNS setting cannot fix them.

| Engine | Answer | Decision |
|---|---|---|
| Torrentio | film 145, episode 13, 0.5 s | Keep |
| Knaben | 50 for each, 1.4 s | Keep |
| The Pirate Bay | episode 5, 0.9 s | Keep |
| Torrents-CSV | film 9, episode 1, 0.8 s | Keep |
| SubsPlease | anime 90, 1.0 s | Keep |
| EZTV | works at `eztv.yt`, sixth in its list of seven. The first address failing was read as "0 results", so the others were never asked; and its feed ignores the search words, so it answered with the 30 latest releases | Keep: that address first, exact series only, a failure moves on |
| MediaFusion | answers, always empty | Off, as before |
| Comet | public address closed (403); works at `comet.feels.legal` | Keep, new address |
| KnightCrawler | address now leads to a guide page | Take out |
| AnimeTosho | feed address gone, 404 on the site | Take out; nekoBT replaces it |
| AniDex | address points at 127.0.0.1 | Take out |
| SolidTorrents, 1337x, BitSearch, TheRARBG, LimeTorrents, YTS, Nyaa, TokyoTosho | connection reset or never opened, on every address | Off by default; may work on another network |

New ones, each in a format the app already reads:

| Engine | Format | Film | Episode | Found by no other (film) |
|---|---|---|---|---|
| Comet, new address | Stremio add-on | 211 | 21 | 64 |
| Meteor | Stremio add-on | 126 | 22 | 14 |
| TorrentsDB | Stremio add-on | 40 | 1 | 8 |
| Peerflix | Stremio add-on | 37 | 0 | 6 (Spanish releases) |
| nekoBT (anime) | Torznab, no key | | | 100 for a long series, 1.1 s |

Looked at and left out: ThePirateBay+ (address gone), StremThru Torz (404), BTDigg and TorrentGalaxy (no connection), Academic Torrents (asks not to be searched by programs).

**After the change, in the app, caches cleared before each round:** the 11 engines that are on, under Recommended, My computer, Cloudflare only, Google only and Quad9 only. 53 of 55 checks answered, most in 0.3 to 3.2 s; EZTV went over 11 s twice, as it also did once outside the app.

## 2. Work

All four steps are built.

1. Add the four engines and nekoBT, on by default. Read seeders and names the way Comet and Meteor write them.
2. Take out what is gone. Turn off by default what never answered. **A choice the viewer made themselves stays**: only an engine nobody touched follows the new default.
3. Sites searched shows engines that work first; the others are behind "Show hidden sites", which says when they were tested.
4. A torrent as first choice waited 28 s. Built 2026-12-22: the app waited up to 25 s for the first 4 MB in order, then accepted any source with data arriving. It now hands over once 1 MB has arrived (`canStart`); the player already shows progress and gives up on a swarm that stops. Same open film, first picture: 15.7, 12.2 and 8.4 s against 22.1 and 25.2 s. Tried and dropped: marking the opening pieces critical (no gain). Not the cause of the rest: five of six candidates for one old film delivered under 4 MB in 40 s, which is the swarm.

## 3. Screen: Settings → Sources → Torrents → Sites searched

```
 v Sites searched                                    11 of 20 on   [Test all]
   |  Turn all on   Turn all off   Show 8 hidden sites          Refresh
   |
   |  (on)  Torrentio            145 results in 0.5 s
   |  (on)  Comet                211 results in 0.9 s
   |  (on)  Meteor               126 results in 1.0 s
   |  (on)  Knaben                50 results in 1.4 s
   |  (on)  nekoBT               Anime
   |  (off) MediaFusion
```

The list, its Test buttons and "Show … hidden" exist already; only the entries and their order change.
