# Audio player, sidebar order, streaming services, live TV and radio

**Date:** 2026-12-24 · **Status:** plan only, nothing built · **Screens:** [wireframes](./2026-12-24-audio-player-sidebar-services-live-ux-wireframes.md)
**Builds on:** [Live TV and radio](./2026-12-22-live-tv-and-radio-plan.md) · [endless list, region, one search](./2026-12-23-live-tv-scroll-search-regions.md)

Facts below were read in the code on 2026-12-24 at `de0e8703`. Nothing was run in the app for this document.

## 1. What and why

| Asked | Today | Why it happens | Change |
|---|---|---|---|
| Radio and other sound should not open the video player | A station opens the full-screen player | `LiveView` → `handlePlayChannel` → `handleQuickPlay` → `VideoPlayer`, the same path as a film (`App.tsx`) | The same player, drawn as a music bar inside the app |
| Arrange the sidebar | Fixed order | `navItems` is written out in `Sidebar.tsx` | Drag, menu and keys; the order is saved |
| 200–300 streaming services in one scroll | All of them are in the sidebar | `OttService.shownPlatformIds` shows **every** discovered, ready, non-adult service until it is removed | Sidebar shows pinned and recent; one dialog has all |
| The services dialog is confusing | Browsing and settings controls share one toolbar | `StreamingServicePicker.tsx` (§4.2) | Two clear modes, the app's usual filters |
| TV and radio like a set-top box | One logo grid; only the region's channels | Region is applied as a **filter** (`nativeProviderRegistry.live`) | Region **first**, then everyone; a list view with groups |

Rules for all of it: reuse what exists, no second player or second filter engine, no control on screen that is not needed now, nothing drawn outside CloudStream's window.

## 2. Audio player

### 2.1 What exists

- One player (`VideoPlayer.tsx`) holds source switching, failover, reconnect, history, resume, media keys (`mediaSession`) and next/previous channel. The session lives in `App`, so it already survives moving between screens.
- A corner mini player (16:9, at least 280 px wide) and `MiniPlayerBar` for a hidden player.
- `miniStatus.ts` already names the states: finding, starting, buffering, failed.

### 2.2 Gaps

- `MediaMetadata.audioOnly` is set only in compatibility mode (`CS3_MEDIA_COMPATIBILITY=1`, `playbackEngine.ts`), so a normal run never marks a station as sound only.
- `floatWhenAway` (on by default) moves the in-app small player to an OS window when you switch apps. That must not happen to sound.
- mpv (used for some stream types) is started with `--force-window=immediate` when it is not embedded, so it would open a window for sound.
- A trailer does not pause the player, so a trailer would play over the radio (read, not tried).

### 2.3 Design

**One player, two looks.** `VideoPlayer` keeps the session and the `<video>` element; for sound the video surface takes no space and `components/player/AudioBar.tsx` draws the controls. The element is never remounted, so changing look does not restart the stream.

Which look, decided by a small pure function (`player/audioPresentation.ts`):

| Signal | Known | Covers |
|---|---|---|
| Radio Browser address (`isRadioAddress`) | At the click | Every directory station: the bar from the first moment |
| The probe found sound and no video | After preparing | Audio files, audio streams from extensions and playlists |
| `videoWidth` is 0 once the stream has loaded | While starting | Anything not probed |

If something expected to be sound carries video, the full player opens. The app has no "music" or "podcast" content type (`types/api.ts`), so detection rests on the stream itself.

**Place:** a rounded floating bar along the bottom of the content area, not over the sidebar. The screen gets bottom padding, so nothing is hidden behind it, and the background-task windows sit above it. Expand opens a panel upwards.

**Controls**

| Control | Behaviour | Reuses |
|---|---|---|
| Play / pause | Space when the bar has focus | player |
| Stop and close (✕) | One button: stops, frees the stream, hides the bar | `handleClosePlayer` |
| Previous / next | Channels of the list it was started from, or episodes | `channelList` |
| Volume, mute | Same saved volume as video | player preferences |
| Logo, name, line under it | Logo or first letter; programme when a guide names it | `Poster`, `programmes.ts` |
| Live mark, timeline | Live: no length, no timeline. Rewind window or a file: timeline | `liveState.ts` |
| Favourite | Same list as the Live screen | `live_favourites` |
| Sources | The channel's other streams | `SourcePanel` |
| Reconnect | Automatic as today, plus **Try again** when it gave up | player |

**Never outside the app:** no floating window, no picture-in-picture, no float-when-away, no mpv window for sound. The media keys and Windows' own media overlay keep working, as they do for video today.

**Never two at once:** starting anything already replaces the session. A trailer pauses the bar and leaves it paused.

## 3. Sidebar order

- **Items:** Home, Search, Live TV & radio, Library, History, Downloads, Extensions, Settings. Live TV and radio stay one entry because they are one screen. The streaming section stays below.
- **Ways:** drag a row (as pinned services already do); right-click → Move up, Move down, Reset order; Alt+Shift+↑/↓ on a focused row (the tables use Alt+Shift+←/→). No edit mode and no permanent handles. A click still just opens.
- **Code:** `utils/columnLayout.ts` already has `reconcileOrder`, `moveBeside` and `stepColumn`, tested. Reuse them.
- **Saved** as `sidebar_order`, per profile (`PREFERENCE_KEYS`), so backup carries it. A screen added later takes its default place without moving the others. An item that is switched off (live TV) keeps its place.
- Works in the narrow and the wide sidebar. Routes and behaviour do not change.

## 4. Streaming services

### 4.1 The sidebar

```
Pinned            (your order, drag to change)
Recent            (up to 5, not already pinned)
All services 247  (opens the dialog)
```

With nothing pinned or recent: Netflix, Prime Video, Disney+ and All services. The sidebar's search icon opens the dialog with the cursor in its search box. Right-click keeps Pin and Hide. Recent is not recorded in incognito.

### 4.2 What is wrong with today's dialog

- A click on a row changes the sidebar. It cannot open the service.
- `Select all (n)` / `Select these (n)`, `Select none` / `Clear these`, `Selected only` and `Reset filters` share one row; "selected" means "shown in the sidebar".
- Its own chip rows with `+n more` / `Less` / `Clear`, unlike the filters used elsewhere.
- No pin, sort or grouping.

### 4.3 One dialog, two modes

**Browse** (default): a click opens the service. Pinned and Recent first, then everything.
**Select** (button): checkboxes and one action bar. No dialog on top of a dialog.

- **Filters:** Type, Language, Extension as `FacetMenu` (search, counts, several choices); the 18+ choice only when adult content is on; **Show hidden**. **Clear filters** sits beside them.
- **Group by:** A–Z (default), type, language, extension. **Sort:** name, recently opened.
- **Words:** Pin (sidebar), Hide (not listed; its extension stays on, as with today's Remove). "Favourite" and "pinned" are one thing: Pin.
- **Bulk:** `ui/SelectionToolbar` (all shown, invert, none) plus Pin, Unpin, Show, Hide. It acts on what is selected **and shown**, the rule the Extensions screen already follows, and says so ("3 of 5 selected are shown").
- **Counts:** total, shown, hidden, selected.
- **Restore defaults** is in a ⋯ menu, apart from the filters, and asks in place. It clears pins and hidden.
- Unavailable services are dimmed and say why (not installed, switched off).
- About 300 plain rows need no new library: `content-visibility: auto` keeps scrolling light.

Region grouping is **not** offered: providers say a language, not a region.

## 5. Live TV and radio

### 5.1 Already there (keep)

Endless virtual grid (about 14,000 channels), Favourites and Recent rows, TV / radio / both, one search box, Country / Language / Category / Source menus with counts and search, Reset, platform strip, keyboard movement and `F` for favourite, one card per channel with its other streams as sources, now and next from playlists with a guide, next/previous and a channel list in the player, scroll position kept.

### 5.2 Region first (changes the 2026-12-23 decision)

Today, with no country chosen, only the region's countries are listed; everything else needs "Every country". New: **every country is listed, the region on top**.

| Order | Channels |
|---|---|
| Top row | Favourites |
| 1 | Region and a region language |
| 2 | Region, other languages |
| 3 | Elsewhere, a region language |
| 4 | Elsewhere |
| 5 | Country unknown |

- Region and its languages come from the existing setting (`liveCountries`, and `regionalLanguages` in `regions.ts`); several regions already work. No location lookup. The setting holds language codes (`hi`) and channels name the language in words (`Hindi`), so R1 matches the two.
- Choosing a country, or sorting A–Z, replaces this order. A search by name is unchanged.
- **My region first** can be switched off.
- TV: a change to the ordering in `liveChannels.ts`. Radio: the directory is asked page by page, so it lists the region's stations, then the rest under **Rest of the world**, without repeats. Radio is the harder half.

### 5.3 Two views

- **Grid** (today's, default).
- **List**, the set-top box view: groups on the left, channels as rows with logo, name, now and next, favourite, and a mark on the one playing.

Groups: For your region, Favourites, Recent, All (region first, international after), then what the data has (News, Sports, Movies, Music, Kids, Documentary …) with counts; the group list can be by category, country, language or source. Picking a group sets the matching filter, so there is no second filtering code. These groups replace collapsible sections.

The Grid view's filter line stays one line: no category chips return.

### 5.4 Controls

- One **View** button: Grid or List; sort (my region first, name, country); My region first.
- Filters stay. Added: removable chips under them for what is chosen, and **Select all shown** inside a menu while searching it (in `FacetMenu`, so every screen gets it). `Reset` is renamed **Clear filters**.
- The playing channel is marked in both views and in the player's list. One key in the player returns to the last channel.
- TV plays in the full player; minimise it to browse. Radio plays in the bar, so browsing is untouched.

## 6. Preferences

| What | Key | State |
|---|---|---|
| Sidebar order | `sidebar_order` | new |
| Pinned services and their order | `ott_pinned_platforms` | exists |
| Hidden services | `ott_enabled_platforms` | exists |
| Recent services | `ott_recent_platforms` | new, personal |
| Favourite channels and stations | `live_favourites` | exists |
| View, sort, group, region first | `live_view` | new |
| Countries and languages | `live_filters` | exists |
| Volume | `player_preferences` | exists |
| Audio bar expanded or not | `player_preferences` | new field |

Each new key is added to `profiles/profileKeys.ts` and gets a name in the backup table (`backup/datastoreCategories.ts`) in the task that creates it. Category and Source stay "until the app closes", as decided on 2026-12-23.

## 7. Tasks

One commit per task or sub-task. A box is ticked only when its tests pass, `tsc -b` is clean and it was tried in the app.

### A. Audio player

- [x] **A1. Know when it is sound only.** `audioPresentation.ts` with tests for all three signals and the video case.
- [x] **A2. The bar.** A station opens the bar, no full-player flash; playback continues across every screen; ✕ stops and frees the stream. *After A1.*
- [x] **A3. Stays inside the app.** (built 2026-12-25, checked 2026-12-27) No float-when-away, PiP, floating window or mpv window for sound; a trailer pauses it. *After A2.*
- [x] **A4. Expanded panel.** (built 2026-12-25, checked 2026-12-27) Sources, favourite, programme, timeline only where seekable, Try again after it gives up; expanded state remembered. *After A2.*

### N. Sidebar

- [x] **N1. Reorder.** (2026-12-27, `utils/sidebarRows.ts`; rows can also be hidden, saved together as `sidebar_rows`.) Drag, menu, keys, Reset order; kept after restart and in a backup; a click never moves anything.

### S. Streaming services

- [x] **S1. Recent and the shorter sidebar.** (2026-12-27, `cs3/serviceShelf.ts`) Pinned, Recent, All services; hand-picked services stay reachable (§9, question 2).
- [x] **S2. Browse dialog.** (2026-12-27, `services/ServicesDialog.tsx`, `utils/serviceList.ts`) Opens a service; search, filters, group, sort; 300 services scroll smoothly. *After S1.*
- [x] **S3. Select mode.** (2026-12-27) Bulk pin and hide with a stated scope; selection survives a filter change; Restore defaults is separate. Replaces `StreamingServicePicker`. *After S2.*

### R. Region

- [x] **R1. TV: region first.** (2026-12-27, `liveChannels.ts` `distance`) Order as §5.2, international reachable by scrolling, switch to turn it off, tests for each step of the order.
- [x] **R2. Radio: region first, then the world.** (2026-12-27, `radioBrowser.ts` `homeFirst`) No repeats, no gaps at the join. *After R1.*

### L. Live screen

- [x] **L1. View button and the playing mark.** (2026-12-27: a sort menu and a Grid/List switch instead of one button) Sort and My region first are kept after restart; the playing channel is marked. *After R1.*
- [x] **L2. List view with groups.** (2026-12-27, `live/LiveGroups.tsx`; with TV and radio both chosen it lists TV, and radio is one of the groups) Same virtual list (`channelGridModel` with one column); counts per group; arrows move between groups and channels; thousands of rows scroll without a pause. *After L1.*
- [x] **L3. Filter chips and Select all shown.** (2026-12-27: "All 11 found"; chips show when a menu holds two choices or more) Each chip removes one choice; Clear filters removes all; no new request is made by opening a menu.
- [x] **L4. Last channel key.** (2026-12-27: Backspace, and a button) Switches between the last two channels, TV and radio. *After A2.*

### Q. Finish

- [ ] **Q1. Regression pass:** films, series, torrents, downloads, subtitles, mini player, backup and restore, incognito, light and dark, narrow window, keyboard only; startup time and memory compared with before.
- [ ] **Q2. Docs:** this checklist, `AGENTS.md`, `ROADMAP.md`, `CHANGELOG.md`.

## 8. Order

`A1 → A2 → A3 → A4 → N1 → S1 → S2 → S3 → R1 → R2 → L1 → L2 → L3 → L4 → Q1 → Q2`

Sound first because it changes what every radio listener sees. N, S, R/L and L3 do not depend on each other and can be moved.

## 9. Questions before the matching task

Each has a recommendation, used if nothing else is said.

1. **Where is the audio bar?** *Bottom of the content area.* The other choice is a small card you can drag, which covers content wherever it is.
2. **Services you picked by hand but did not pin?** *Pin them once if there are 15 or fewer*; otherwise they stay in All services. (S1.)
3. **Live TV and Radio as two sidebar entries?** *No:* one screen with a TV / radio switch, as now.

## 10. Not in this round

| Asked | Why |
|---|---|
| Full timeline TV guide | The open lists carry no programme data; only playlists with a guide do. Now and next are shown in List view |
| Active sports events | No source publishes them |
| Song title of a radio stream | The browser player does not read it from the stream |
| Services grouped by region | No region data |
| Music and podcast catalogues | None exists; the bar plays any sound stream that does |
| Number-key channel jumping | Channels have no numbers |

## 11. Coverage of the request

| Request section | Here |
|---|---|
| 2 Audio player | §2, A1–A4 |
| 3 Sidebar | §3, N1 |
| 4 Services discovery, 5 management | §4, S1–S3 |
| 6 Live TV and radio | §5, L1, L2, L4; limits in §10 |
| 7 Filters | §5.1, §5.4, L3 |
| 8 Region | §5.2, R1, R2 |
| 9 Preferences | §6 |
| 10–11 Design, performance | §1 rules, each task, Q1 |
| 12–15 Roadmap, testing, commits | §7, §8 |

## 12. Research

Read as web search summaries on 2026-12-24. No app was installed or tried, and much of what exists about IPTV apps is third-party writing.

| Seen in | Pattern | Used |
|---|---|---|
| TiviMate ([user guide](https://www.scribd.com/document/725020649/TiViMate-Users-Guide)) | Groups beside channels, favourites on top, guide, remote-first movement | List view |
| Google TV ([favourites](https://9to5google.com/2022/05/03/google-tv-favorite-channels-live/), [live channels](https://blog.google/products/google-tv/google-tv-free-channels/)) | Favourites pinned above the guide; Recents and Local news groups | Order in §5.2, groups |
| IPTV Smarters ([listing](https://apps.apple.com/app/id6738712575)) | Categories; list or grid | Two views |
| TuneIn ([review](https://www.digitaltrends.com/music/tunein-review-and-interview/)), Radio Garden ([critique](https://ixd.prattsi.org/2026/02/design-critique-radio-garden-ios-app/)) | Local stations and recents first; browse by place and language | Region first. The globe map is not copied |
| Apple's mini player ([help](https://support.apple.com/guide/apple-music-classical/glos61mrxxe2r/web)) | Compact bar at the bottom that stays while browsing | Audio bar |

Nothing usable was found on Samsung TV Plus's guide or on set-top box channel recall.
