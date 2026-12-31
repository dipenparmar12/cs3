# Live TV and radio: endless list, region, platforms, one search

> **Changed 2026-12-27 (#103):** with no country chosen the list now holds every country, the viewer's region first, instead of the region alone. See the [newer plan](./2026-12-24-audio-player-sidebar-services-live-ux.md) §5.2.

**Status:** built 2026-12-23 on `claude/2026-12-live-tv`; not run in the packaged app yet. Builds on [the first plan](./2026-12-22-live-tv-and-radio-plan.md). What is built is in §8.

Asked by the owner on 2026-12-23: load while scrolling instead of a button; show the live platforms that extensions and repositories bring; TV and radio on from the start, with channels chosen by the viewer's region; drop-downs that take several choices; and one search that finds channels and stations, for TV, radio or both.

## 1. What was found

| Today | Effect |
|---|---|
| `Show more` asks for the first 120, then the first 240, and so on, and draws every card | The list needs a press every 120 channels; the 11,000th channel is 94 presses and 11,000 cards away |
| Radio stops at a country's 300 most played | Station 301 cannot be reached |
| The country opens on the **computer's** country, not the region chosen in the app | A Windows set to English (United States) in India opens on American channels |
| Channels of extensions are hidden as soon as a country is chosen, and one always is | An extension with 900 channels looks as if it were not there. This is why they seemed missing |
| A platform extension answers with one page of named groups (News, Sports, JioTV…). Only the flat list is kept | Platform, group and source are on no card and in no filter |
| An extension whose addresses change at each reading adds its channels again every 10 minutes | Duplicates |
| Country, language, category and source take one choice each | "Hindi and Gujarati" is two visits |
| Off until a notice is answered | Most people never see it |
| The box at the top of the window searches films on this screen too, beside a second box for channels | Two boxes, and the larger one is the wrong one |

The extensions were read, not run: a live extension registers **one provider per platform**, all of type `Live`, each with one unnamed home page made of named groups. So *platform* is the provider, *group* is the list inside its page.

## 2. What may be shown

The line of the first plan (§6) and of issue #48 stays: the app ships open lists and what broadcasters publish themselves; anything else arrives in an extension the viewer installs, and is shown like any other source, under its own name. Nothing here installs, recommends or preselects a rebroadcast of pay TV, and nothing goes round a login or copy protection.

| Asked for | Out of the box | Through an installed extension | |
|---|---|---|---|
| Geo News | No: iptv-org has the name and no stream for it, Free-TV neither (read 2026-12-23) | When one carries it | Its own site is geo.tv; a stream address the viewer has can be added with Add |
| Star Plus | No: of the lists read (India, Pakistan, UAE, UK) only the UK feed is there | Whatever the extension carries | Pay channel in India |
| JioHotstar | No | Not its own streams: they need an account and copy protection | Pay service |
| GTPL | No: a cable company, and its live TV is for its own customers after signing in ([The Week, 2024](https://www.theweek.in/wire-updates/business/2024/09/02/dcm9-gtpl-hathway-ltd.html)) | Whatever the extension carries | Pay service |

## 3. Requirements

### 3.1 On from the start

- `live_beta` is on unless it says `off`. **A "No thanks" already given stands**, also where the notice was only closed: both are stored as `off`, and turning something on after a no is worse than leaving one press in Settings. Never asked is on.
- The notice goes. The Beta tag and the switch in Settings → General stay.
- Nothing is downloaded until the screen is opened or a search asks.

### 3.2 Region

- With no choice made, the countries are those of the regions chosen in onboarding (`cs3_content_regions`, the only region setting). For each region: the computer's country when it lies in that region, else the region's own countries. *India* on a US-English computer is India; *Europe* on a German one is Germany. Only *Global* or *All*: the computer's country.
- It follows: change the region in Settings and the list changes, until the viewer picks countries. Their own pick stays, over restarts too, and **Reset** beside the filters goes back to the region.
- A country saved by the first version (`live_country`) is kept as their pick.
- A default without a single channel shows every country, never an empty screen.

### 3.3 Filters

- **Country, Language, Category, Source**: the app's `FacetMenu`, several choices each, with counts, flags and a find field. Within one menu any choice matches; between menus all must.
- Each menu is counted with the other menus applied and without itself, so no option leads nowhere. A chosen option that now has none stays in the menu, to be taken off.
- `Reset` appears when anything is set. It puts the countries back to the region's.
- Kept over restarts: countries, languages, TV/radio (who the viewer is). Kept until the app closes: category, source, text (what they want now).
- The six leading categories as chips go: the menu has them all, and the row stays one line.

### 3.4 Channels of extensions

- Every enabled extension with live channels is a source, with its provider's name (the platform) on each card and in the Source menu, under *Extensions*; open lists and own playlists are above it.
- A **platform strip** (name and count) sits over the list while no source is chosen. One press shows that platform.
- What the extension does not say is looked up: country, language and category from the open list when the channel's name is known there and in one country only; category, country or language when the group's name says it (`News`, `Pakistan`, `Tamil`).
- With countries chosen, a channel of unknown country shows unless its language is known and spoken in none of them. It comes after the channels known to be from there.
- A name on two sources is shown once, from the first; a chosen source shows all it has.
- A new reading replaces the last one. Groups past the first page are read too (3 pages at most).
- Twitch, YouTube and other video platforms stay off until switched on; adult ones never appear.
- `Add` also leads to the Extensions screen. The app does not list channel extensions of its own accord.

### 3.5 Endless list

- No button. The scrollbar has the length of the whole list from the first moment; the part in view is fetched, and what is not there yet is drawn as a quiet placeholder of the same size.
- Only the rows near the view exist in the page, so 14,000 channels cost what 60 do.
- Radio goes on past 300: the next stations are fetched as the end comes near.
- A list that changes while someone reads it (an extension finished, the open list was refreshed) never moves under them: at the top it is replaced; further down a small **132 more channels** button offers it.
- Coming back from the player or another screen lands on the same card.

### 3.6 One search

- On this screen the box at the top **is** the channel search: it filters as you type, and the film source picker beside it becomes **TV & radio | TV | Radio**. The second box goes. Leaving the screen brings the film search back as it was.
- Elsewhere the chips under the box gain **TV channels** and **Radio**. With either or both on, matching channels are listed while typing (press one, it plays) and Enter opens this screen with the text and the choice. They do not combine with Titles, Cast and the others: one press swaps the kind of search.
- A name is looked for in every country, the viewer's countries first; the Country menu can then narrow the search without changing the saved choice.
- A platform or group is found too: `gtpl` lists that platform's channels, after the channels whose own name matches.
- A film search is unchanged: channels stay in its own Live TV tab, stations are left out ("Dune" would bring a dozen dance stations).

### 3.7 TV and radio together

Both is the default. Two endless lists cannot follow each other, so television goes on for ever and radio is one row in it, under the first three: the 20 most played stations and **All stations**, which leads to Radio. A television list of 24 or fewer ends within a screen, and then radio follows it, endless. With one kind chosen, that list alone is there, and a kind without results is left out.

## 4. Screen

```
┌ Search TV and radio…                        ✕ ┐  [ TV & radio | TV | Radio ]   ◐ ⚙ 👤

Live TV & radio                                                        ( + Add )
[ 🇮🇳 India ✕ ] [ Language · 2 ✕ ] [ Category ▾ ] [ Source ▾ ]   Reset

From your extensions
( JioTV 912 ) ( Sony 41 ) ( GTPL 118 ) ( … )

Favourites …      Recent …                      (only without a filter or text)

774 TV channels
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│ logo │ │ logo │ │ logo │ │ logo │ │ logo │ │ logo │
└──────┘ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘
 Name  ♡  …
 Hindi · JioTV
 …                                                       three rows

Radio stations · most played first                      All stations
 ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ›           one row

More TV channels
 …                                                       endless
```

The line under a name: what is on now, else language and, for an extension or an own playlist, its source. A country is written while searching or with several countries.

## 5. States

| State | Drawn |
|---|---|
| First load, nothing on disk | Placeholders in place, after 4 s "Getting the channel list for the first time…" |
| First load, list on disk | The list, at once; refreshed behind |
| Loading more | Placeholders where the cards will be; nothing moves |
| End | The last row. No text |
| Nothing matches | "No channel matches “xyz”." with **Clear filters** when one is set, and **Search radio too** when only one kind is on |
| Offline, list on disk | The list. Radio's part says it needs a connection, with Try again |
| Offline, nothing on disk | One message with Try again |
| One source fails | The others show. The source leaves the menu until it answers |
| Extensions still reading | A small spinner by the Source menu; channels join as in §3.5 |
| No region set yet | The computer's country |
| Country without channels | Every country |
| Every source off | Says so, with a way to Extensions |
| Feature off | No sidebar entry, no chips, no channels in searches; favourites and playlists kept |

## 6. Keyboard and screen readers

- The list is one Tab stop. Arrows move by card and row, Home and End to the ends of a row, Ctrl+Home and Ctrl+End to the ends of the list, Page Up/Down by a screen; Enter plays, `F` adds or removes a favourite.
- Enter or ↓ in the box goes to the first result; Escape clears it.
- The grid says how many rows there are, each card its position; a change of the count is announced once, politely.
- Placeholders are hidden from screen readers. Motion follows the app's reduced-motion setting.

## 7. Performance and acceptance

With 14,000 channels, in the main process on an ordinary laptop:

1. A filter or a typed letter is answered in under 50 ms; a page further down in under 5 ms.
2. No more than about 100 cards are mounted wherever the list is scrolled.
3. End reaches the last of 14,000 channels in one press, and its cards are there within a second.
4. India chosen in onboarding on an `en-US` computer opens on Indian channels.
5. An installed extension's channels are on the first screen of India without choosing its source, each with its platform's name.
6. Two languages and two categories chosen give the channels that match one of each.
7. A profile that said "No thanks" still has no Live entry; one that was never asked has it.
8. `geo` typed on this screen with Radio chosen lists stations only; with both, channels and stations.
9. Scrolled down, a source that finishes reading does not move the cards in view.

## 8. Results

Built on 2026-12-23. Checked three ways, and one is still to do.

**By tests** (`liveChannels`, `extensionChannels`, `radioBrowser`, `yourChannels`, `nativeProviders`, `regions`, `livePages`, `liveFilters`, `liveSearch`, `channelGridModel`): filters, counts, ranking, paging, regions, reading an extension's pages, on by default with an earlier "no" kept. Eight old faults were put back one at a time, and a test failed for each. The whole suite: 312 of 324 files pass; the same 12 fail without this change on a computer without the app's packages.

**By measuring**, 11,287 open channels and 2,800 of extensions: first answer 74 ms, a filter 13 to 15 ms, a typed letter 3 to 13 ms, a page further down 0.1 ms.

**In a page**: the app's own screens in headless Chromium, with a stand-in for React (Preact) and for the main process, real channel names and made-up platforms. Acceptance 2, 3, 5, 6, 7, 8 and 9 hold there; at most 72 cards were in the page at 1360 × 860. Also looked at: first load, offline, one half failing, nothing found, light and Modern themes, 960 pixels wide, keyboard only.

**Not yet**: the packaged app, with a real extension, real streams and Radio Browser itself (not reachable from where this was built). `tsc -b` and the lint were not run either; a type check against hand-written React types finds nothing new.

## 9. Left out

- *Installing channel extensions from this screen*: the Extensions screen does it, with its own checks and wording.
- *Channels of extensions kept on disk*: their addresses often carry a key that expires.
- *A check of every channel*: as in the first plan.
- *Usage counts for the new search*: the telemetry files belong to `claude/2026-12-usage-analytics`. No new screen or event name is sent.
