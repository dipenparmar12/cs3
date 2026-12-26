# Pause the source search once enough links are found

**Asked by dpn, 2026-12-25.** Built on `claude/2026-12-pause-source-search`, merged into `claude/2026-12-updates-v2` the same day.

## 1. Objective

Opening a title asks every enabled provider, every time, and brings 100 to 300 links for one stream. A viewer needs one that plays. The search now pauses by itself once there are enough, says so, and goes on from there with one press. Nothing about how links are found, ordered or played changes.

## 2. What happened before (read in code)

- `cs3_discovery_mode` has been `all` by default since `c60093ba` (Dec 18, fixing titles that ended with 10 of 588 providers asked). `ContentService.getSources` then marks every search `exhaustive`: no time limit, no provider limit, no stop. That is why the whole search runs.
- `d246eda` (Dec 16) added the only pause: `recordPlayed`, after 10 s of confirmed playback. It never applies to a list opened to choose from, nor while links are failing, and 10 s is long enough for most of the damage. It also dropped how far the search had got, so the panel could not say.
- "Resume search" after Stop was a refresh: it asked the same providers again from the beginning.

Who starts this search, and what each does now:

| Where | Before | Now |
|---|---|---|
| Play (`playback:start`) | everybody, until 10 s of playback | pauses at enough links, or at 10 s of playback, whichever is first |
| Sources list on a title page or a card (`startDiscovery`) | everybody | pauses at enough links |
| Sources panel in the player | shows the session's search; Refresh starts again | shows the pause; **Resume** goes on |
| An open title page (`browsing`) | 18 providers, first good source, 45 s | the same; Play joins it and gets the pause rule |
| Next episode, library entries (`autoWiden: false`) | only the page's own provider | the same |
| Next episode when played | as Play | as Play |
| Links ran out (`widenAndContinue`) | goes on by itself, first good source | after a pause it resumes by itself, with providers not asked yet |
| Season downloads | everybody, for every episode | pauses at enough; goes on when none of the links is the quality or language asked for |
| A download's or the library's search for one exact release | everybody | the same: only that release will do |
| Live channels | own provider first | the same rule; they do not reach the number |
| Saved links | shown, nobody asked | the same; shown as paused when there are enough |

## 3. Requirements

1. **The count is distinct direct links.** The same address from two providers is one. Torrents never count: one index brings thousands. Not counted either: links whose own deadline has passed, links the viewer's filters refuse, and links that already failed in this session.
2. **Enough is 100 links by default**, with at least 5 that fit: the right title, in the viewer's language (or unmarked), in at least the preferred quality, from a provider that does not mostly send the wrong thing.
3. **Poor links do not end the search early.** With fewer than 5 in the preferred quality it goes on to 150. With fewer than 5 of the right title and language it goes on to 300, where it stops whatever they are. (100 and 150 are dpn's numbers; 300 is three times the setting and is only a stop for a title whose links cannot be judged.)
4. **The first group is always asked** (the opened provider, up to three that showed the title, three others), so one provider with 120 links cannot be the whole answer.
5. **Who is asked first is unchanged:** the mix in Settings → Sources → How to search (reliable, random, fits, worked lately, new), pinned first.
6. **At the pause nobody new is asked.** Providers already asked get 8 s to finish and their links are kept, unless the list is already half as long again as the number. One still silent is let go and counts as not asked, so Resume asks it again.
7. **Resume goes on, never starts again.** Only providers not asked yet, until another 100 *new* links or everybody has answered. The list keeps its order and new links are added below it.
8. **Stop and the pause during playback use the same line and the same Resume.**
9. **Failover resumes by itself** when every link so far has failed.
10. **The pause belongs to the search, not the panel:** closing and opening the panel keeps it.
11. **Explicit choices are obeyed:** "Next 50 providers" and "All remaining providers" do not pause.
12. **Setting:** Settings → Sources → Finding videos → **Pause when there are enough links**: 50, 100 (default), 150, 200, 300, Never. Hidden while "Keep looking after the first good source" is off, because that stops sooner. In backups.

## 4. States

| State | Panel says | Action |
|---|---|---|
| Searching | `Searching · 34 providers asked` / `62 of 100 links`; the bar fills towards the links | Stop |
| Enough, last ones answering | `Enough links. Waiting for 3 more providers` | Stop |
| Paused, enough | **Paused at 112 links** / `36 of 412 providers asked` (`+ 1,204 torrents` when there are any) | **Resume** |
| Paused, playing | **Paused while this plays** / same | **Resume** |
| Stopped by the viewer | **Search stopped** / same | **Resume** |
| Everybody answered | `412 of 412 providers checked` | Refresh |
| Links ran out while paused | "Those links did not play, looking in more places" | none needed |
| Never pause | as before this change | Stop |

## 5. Performance

- Deciding is one pass over the counted links per answer: under 1 ms for 300.
- No new requests, timers or stored values while searching.
- Measured with `tools/e2e/source-pause.mjs` (§7).

## 6. Acceptance

- 300 providers, enough links in the first 40: the rest are never asked.
- 2,000 torrents and 10 links: does not pause.
- 100 links in the wrong language or quality: goes on as in requirement 3.
- Resume asks each remaining provider once and none of the earlier ones.
- One provider that never answers does not hold the pause for more than 8 s.
- Time to the first playable link does not change.
- `bun run test --fast` and `tsc -b` pass.

## 7. Results

Simulated: the app's own search over 400 providers, 3 in 10 with the title and 1 to 4 links each, 15 asked at once, 1 in 20 hanging for 15 s; five titles, median (`node --experimental-strip-types ../tools/e2e/source-pause.mjs` in `desktop/`; `--never` is the old behaviour).

| | Before | Now |
|---|---|---|
| Providers asked | 399 | 159 |
| Requests to sites | 504 | 202 |
| Links listed | 275 | 119 |
| First link | 6.2 s | 6.2 s |
| Search over after | 104 s | 45 s |

In the real app (Linux, Xvfb; the extension runtime replaced by a stand-in with 400 providers): the title page's list paused at 116 links with 128 of 400 asked, Resume added 115 new ones and asked nobody twice, the player's panel paused, resumed and stopped, and with every link answering 404 the player kept going through the providers by itself.

Automatic: `electron/pauseSourceSearch.test.mts` (13, the app's own search and session; 8 fail with the pause switched off), `cs3/enoughLinks.test.mts` (6), `src/utils/searchPause.test.mts` (4), and the quick suites.

Not tested: Windows, real provider sites (blocked in the cloud), real torrent indexes beside a pause, series and season downloads in the running app.

Known: torrent indexes stopped by **Stop** before they answered are not asked again by Resume; Refresh does that.
