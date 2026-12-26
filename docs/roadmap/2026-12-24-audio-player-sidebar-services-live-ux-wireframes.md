# Screens: audio player, sidebar, streaming services, live TV and radio

Low-fidelity, 2026-12-24. Layout and words only; colours, spacing and icons come from the app's design system. Plan: [the document](./2026-12-24-audio-player-sidebar-services-live-ux.md).

## 1. Audio bar

On every screen while something is playing that has no picture.

```
┌──────────┬───────────────────────────────────────────────────────────────┐
│ sidebar  │  (any screen, scrolls above the bar)                          │
│          │                                                               │
│          │ ┌───────────────────────────────────────────────────────────┐ │
│          │ │ [logo] Radio Mirchi        ● LIVE   ⏮  ⏸  ⏭   ♡  🔊──  ⌃  ✕ │ │
│          │ │        Hindi · India                                      │ │
│          │ └───────────────────────────────────────────────────────────┘ │
└──────────┴───────────────────────────────────────────────────────────────┘
```

Expanded (⌃):

```
┌───────────────────────────────────────────────────────────────┐
│ ┌──────┐  Radio Mirchi                                      ⌄ │
│ │ logo │  Hindi · India · 128 kbps                            │
│ └──────┘  Now: Morning Drive · next 10:00 News   (if known)   │
│                                                               │
│ Streams   (•) MP3 128   ( ) AAC 64                            │
│                                                               │
│ [logo] name        ● LIVE     ⏮  ⏸  ⏭    ♡   🔊──────    ✕   │
└───────────────────────────────────────────────────────────────┘
```

A file or a stream you can rewind has a timeline; a live station has none.

```
│ [art] Episode 4            ⏸   12:04 ──────●───────── 41:20   🔊  ⌃  ✕ │
```

The line under the name says what is happening:

```
Finding a stream…      Starting…      Buffering…      Paused
Reconnecting…          This station is not answering.  [Try again]
```

Narrow window: logo, name, ⏸, ⌃, ✕. The rest moves into the expanded panel.

## 2. Sidebar order

Nothing new is on screen until you drag or right-click.

```
│ ⌂  Home            │      │ ⌂  Home            │
│ ⌕  Search          │      │ ▭  Live TV & radio │ ← dragged up
│ ▭  Live TV & radio │  →   │ ───────────────    │ ← drop line
│ ▤  Library         │      │ ⌕  Search          │
│ ↺  History         │      │ ▤  Library         │

Right-click a row:
   ┌──────────────┐
   │ Move up      │
   │ Move down    │
   │ Reset order  │
   └──────────────┘
```

## 3. Streaming section of the sidebar

```
│ STREAMING                    ⌕ │
│ ● Netflix            (pinned)  │
│ ● JioHotstar         (pinned)  │
│ ──────────────────             │
│ ● Zee5               (recent)  │
│ ● Crunchyroll        (recent)  │
│ ▦ All services            247  │
```

## 4. All services

Browse (click opens the service):

```
┌ Streaming services ────────────────────────── [ Select ] [ ⋯ ] ✕ ┐
│ [⌕ Search services                                             ] │
│ [Type ▾] [Language ▾] [Extension ▾] ( Show hidden )              │
│                              Group: A–Z ▾   Sort: Name ▾         │
│ 247 services · 12 hidden                                         │
│                                                                  │
│ PINNED    [N] Netflix    [J] JioHotstar                          │
│ RECENT    [Z] Zee5       [C] Crunchyroll                         │
│                                                                  │
│ A                                                                │
│  [A] Aha             [A] AnimePahe          [A] ARD           📌 │
│      Telugu · Movies     English · Anime        German · TV      │
│ B                                                                │
│  [B] BollyFlix       [B] Bstation  (switched off)                │
└──────────────────────────────────────────────────────────────────┘
```

📌 shows on hover or keyboard focus. Right-click: Pin, Hide.

Filtered:

```
│ [Type: Anime ✕] [Language · 2 ✕]   Clear filters                 │
│ 31 of 247 shown                                                  │
```

Select:

```
┌ Streaming services ───────────────────────────── [ Done ] [ ⋯ ] ✕ ┐
│ [⌕ …]  [Type ▾] [Language ▾] [Extension ▾]                        │
│ ┌──────────────────────────────────────────────────────────────┐ │
│ │ 5 selected · 3 shown   All shown  Invert  None │ Pin Unpin    │ │
│ │                                                  Show  Hide   │ │
│ └──────────────────────────────────────────────────────────────┘ │
│  [✓] Aha        [ ] AnimePahe      [✓] ARD                       │
└──────────────────────────────────────────────────────────────────┘

⋯ menu:  Restore defaults  →  "Clear pins and show all?" [Restore]
```

## 5. Live TV and radio

Grid (today's, plus View, chips and the playing mark):

```
Live TV & radio                                     [ View ▾ ] [ + Add ]
[Country ▾] [Language · 2 ▾] [Category ▾] [Source ▾]
 Hindi ✕   Gujarati ✕                                     Clear filters

Favourites   [logo] [logo] [logo]
Recent       [logo] [logo]

TV channels · India first · 10,530
┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
│  logo  │ │ ▶ logo │ │  logo  │ │  logo  │ │  logo  │
└────────┘ └────────┘ └────────┘ └────────┘ └────────┘
 Aaj Tak    DD News ♥  Sony SAB   …
 Hindi      Playing    Hindi

View ▾
   (•) Grid   ( ) List
   Sort: (•) My region first  ( ) Name  ( ) Country
```

List (set-top box):

```
Live TV & radio                                     [ View ▾ ] [ + Add ]
[Country ▾] [Language ▾] [Category ▾] [Source ▾]
┌ Group by: Category ▾ ┬───────────────────────────────────────────────┐
│ For your region  642 │ [logo] Aaj Tak        Now  Headlines       ♡ │
│ Favourites         8 │                       9:30 Sports Tak         │
│ Recent            12 │▶[logo] DD News        Now  Morning News    ♥ │
│ All           10,530 │ [logo] Sony SAB                            ♡ │
│ News           1,204 │ [logo] 9XM                                  ♡ │
│ Sports           386 │                                               │
│ Movies           512 │                                               │
│ Music            291 │                                               │
│ Kids             144 │                                               │
│ Documentary       97 │                                               │
└──────────────────────┴───────────────────────────────────────────────┘

↑ ↓ move   ← → groups / channels   Enter play   F favourite
```

Programme lines appear only where a playlist has a guide.

Radio, region first:

```
Radio stations · India first
[rows or cards: India's most played]
── Rest of the world ──
[rows or cards]
```
