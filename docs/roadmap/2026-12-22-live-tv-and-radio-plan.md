# Live TV, radio and live streams

**Status:** in progress, 2026-12-22. What is built is in [ROADMAP](./ROADMAP.md) §2. Answers [issue #95](https://github.com/dipenparmar12/cs3/issues/95).

## 1. What was found

Audited in the code and by playing a real channel (France 24) in the app.

| Works today | |
|---|---|
| Open channel list (iptv-org) as a built-in source, on by default | 10,530 channels with a stream, 182 countries |
| A channel plays from its card, without a resume position | Picture after 7 s |
| 45 streams of one channel can be switched like sources | |

| Gap | Effect |
|---|---|
| The player has no live mode | It says `1:25 / 1:40`, offers ±10 s and a download button for a broadcast that never ends |
| Logos moved to a separate file of the list | No channel has had a logo since |
| The language of each stream is in the list and not read | "France 24" is 45 unlabelled streams; the one that started was Arabic |
| The list (26 MB) is downloaded again after each start | The channel appeared 24 s after the search |
| Channels exist only as search results among films | Nothing to browse: no countries, categories or favourites; no way to the next channel |
| No radio source | Step 4: Radio Browser |
| No way to add your own playlist, or to open a stream address | Step 5: `+ Add` on the Live screen |

## 2. Shape

Nothing beside the current architecture; three additions to it.

```
iptv-org ─┐
Radio     ├─ native providers ── channels(filter) ── Live TV screen ─┐
Browser   │   (as today: search,                                     ├─ handleQuickPlay ── player,
Your M3U ─┘    load, loadLinks)  ──────────────── search, as today ──┘   live mode when the stream is live
```

- **Sources.** Radio Browser (open directory, 70,000 stations, no key) and each playlist the viewer adds are native providers like iptv-org, with the same switch, search and streams. A provider may also answer `channels(filter)`, which is what the screen lists.
- **Live is decided by the stream**, not the name: the HLS playlist or DASH manifest says so; a page marked live says so for the rest. A recording on a live channel's page keeps its timeline.
- **One player.** Live mode hides and adds controls. It is not a second player.

## 3. Work

1. **The player knows live** (built). No invented length, percentage, resume, "watched" or download. A LIVE mark; Go live when behind; skip only inside what can be rewound. After a break it reconnects at the live edge a few times, then tries the channel's next stream, then says the channel is not answering.
2. **A list worth browsing** (built). Logos, languages, one row per language of a channel; kept on disk so it is there at once and refreshed behind the screen.
3. **Live TV screen** (built), and next/previous channel in the player.
4. **Radio** (built): stations by country and genre, and a sound-only player that shows the station.
5. **Your own** (built): add a playlist (address or file), open a stream address (http, rtsp, rtmp, srt, udp, mms, icecast).
6. **Guide** (built): what is on now and next, for playlists that name a guide (XMLTV).

Left out, and why: *Upcoming events and reminders*: no open source publishes them; extensions that list events keep showing them in search. *Recording*: issue 95 asks for it as a separate step. *A check of every channel*: 19,000 streams would take longer than they stay valid; a channel is checked when played.

### Results

**Step 1**, played in the app with France 24 (HLS, 80 s rewind window), 2026-12-22: Live mark at the edge, `-0:47` and Go live after skipping back, Go live returns to the edge. The network cut for 25 s: same stream, picture back 12 s after the network. The network cut for 60 s: back at the live edge by itself. Found and fixed on the way: a channel was given a film's year, poster and downloaded subtitles; films played by mpv were never written to History. Not tried: a live DASH channel, a break inside mpv.

**Step 2**, 2026-12-22: "France 24" is four rows (Arabic, English, French, Spanish) with their logos; found 3.4 s after the search on a first start and 0.9–1.4 s after a restart (24 s before). English played after 7.7 s. 57 of 60 logos sampled over the list load; the others are gone from their hosts. Found and fixed on the way: a stream slower than it plays kept a black screen for good; now the wait is shown and the next stream is tried after 15 s (checked by slowing the network).

**Step 3**, 2026-12-22: the screen opens in 0.4 s on the computer's country (United Kingdom, 226 channels). Country, language, category and name tried; favourites and recent appear after watching; next, previous and the channel list tried from the player, a change of channel shows a picture in 1.3–3 s. Not tried: touch, a screen reader.

**Step 4**, 2026-12-22: Radio Browser is asked rather than copied; a country's 300 most played stations listed in 2.5 s. 9 of 10 German stations played one after the other, in 1.3–2.9 s; the tenth is gone (404). In an earlier pass two stations needed 20 s or more and a second did not play; the next pass had neither, so the cause is not known. A station started in 9.9 s before the browser engine was allowed MP3, AAC and FLAC as they are. Of 8 British news channels 6 played. A channel's streams keep the list's order (open before geo-blocked, HLS before DASH) instead of being sorted by height: a BBC DASH stream took 9 s through mpv.

**Step 5**, 2026-12-22: M3U, PLS and bare lists, by address or file; anything else at an address plays. Ten local broadcasts added as one playlist, all played: in the browser engine HLS AES-128 0.7 s, HLS fMP4 0.6 s, live HLS fMP4 0.3 s, live DASH 0.3 s, MP3 0.6 s, MPEG-TS over HTTP 4.0 s (6.9 s before ffmpeg's study of a broadcast was cut to 1 s); in mpv RTMP 2.0 s, SRT 1.4 s, UDP 1.7 s. RTSP from a local camera 1.4 s. An address opened once opens again from Recent; a wrong one is refused with the reason. A playlist is removed under Extensions, Built-in. Not tried: a playlist from a paid service, multicast, RTP, RTMPS, MMS, SAMPLE-AES, choosing a file (the list from a file is tested, the Windows dialog was not clicked).

**Step 6**, 2026-12-22: XMLTV, plain or packed, once a day, for playlists that name one. The channels do not wait: with a guide that took 6 s they were there in 1 s and the programmes at 6.2 s. A made-up guide of 129 MB was read in 1.4 s; 36 hours of it are kept. Not tried: a real public guide.

## 4. Screens

### Live TV (new entry in the sidebar, under Search)

```
Live TV   [ TV | Radio ]                      [ 🔍 Find a channel      ]  ( + Add )

[ Country: United Kingdom ▾ ] [ Language: Any ▾ ]
( All ) ( News ) ( Sport ) ( Films ) ( Series ) ( Kids ) ( Music ) ( More ▾ )

Favourites
┌────────┐ ┌────────┐ ┌────────┐
│  logo  │ │  logo  │ │  logo  │
└────────┘ └────────┘ └────────┘
 BBC News   DW English  France 24

Recent
 …

201 channels
┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
│  logo  │ │  logo  │ │  logo  │ │  logo  │ │  logo  │ │  logo  │
└────────┘ └────────┘ └────────┘ └────────┘ └────────┘ └────────┘
 Name ♡      Name       Name       Name       Name       Name
 English     Arabic
```

- Press a card: it plays. The heart shows on hover and focus, and always on touch; a favourite keeps its heart.
- Favourites and Recent are there only when they hold something, and only without a filter.
- The country opens on the viewer's own (from the system) and is remembered.
- The language is written on a card only when the name does not say it. With a guide, what is on takes its place; the end time and the next programme are in its tooltip and in the player's channel list.
- Radio is the same screen: genres in place of categories.

### Add

```
┌ Add channels ───────────────────────────────┐
│ Playlist or stream address                   │
│ [ https://…                                ] │
│ [ Choose a file ]              [ Add / Play ]│
└──────────────────────────────────────────────┘
```

One field: an address that holds a playlist of channels is added under its name; anything else plays.

### Player

```
At the live edge                       Behind (paused, or skipped back)
 ▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂●                 ▂▂▂▂▂▂▂▂▂▂●▁▁▁▁▁▁▁▁▁▁
 ❚❚  🔊   ● LIVE        ⌃ ⌄ Channels    ▶  ↺10 ↻10  🔊  −0:42  ( Go live )  ⌃ ⌄ Channels
```

- The line is only there when the channel can be rewound by 30 s or more.
- ⌃ ⌄, and Page Up and Page Down: previous and next channel of the list it was opened from. `Channels` opens that list with a find field.
- Radio shows the station's logo and name in place of a picture.

### When it breaks

```
Reconnecting…            (over the last picture, no box)
Trying another stream…
This channel is not answering.   [ Try again ]  [ Next channel ]
```

## 5. Beta: off until you say yes (2026-12-23)

> Later the same day the owner asked for it to be on from the start: see [the spec](./2026-12-23-live-tv-scroll-search-regions.md) §3.1. An answer of no still stands.

It works as a prototype and is not called finished. So nobody gets it without choosing it.

| State | Sidebar | Search | Settings |
|---|---|---|---|
| Not asked yet | No entry; one small notice asks once | No channels | Switch, off |
| No thanks, or closed | No entry, not asked again | No channels | Switch, off |
| Yes | `Live TV & radio  Beta` | Channels and stations | Switch, on |

```
 +--------------------------------------------------------------+
 | (tv) Try Live TV & radio? Beta                                |
 |      Free channels and stations. Some will not play yet.      |
 |                                [ No thanks ]  [ Try it ]      |
 +--------------------------------------------------------------+
```

The notice waits until the first-run questions are answered and never covers a video. One place decides: `NativeProviderRegistry.enabledProviderNames` leaves out sources that only hold broadcasts. Favourites, playlists and history are kept while it is off. Each profile answers for itself.

## 6. What the community has built, and what of it is used (2026-12-23)

Sources read: 69 repositories, 26 of the project's 29 and 43 more from the app's own catalogue, which are submodules now too. `CuxPlug`, `Pitipitii` and `FStream` no longer answer, nor do five others in the catalogue; two more (`allforu-repo`, `mehdigm-stream`) were too large to fetch and were not read. 102 modules in them carry live content, 69 of those nothing else. Sorted by reading their code; only the ones named under *Checked* were run.

| Kind | Modules | On this app |
|---|---|---|
| Open lists and broadcasters' own streams: iptv-org, Free-TV, TV Garden, ARD, ZDF, Pluto TV, TRT, Usee TV, iFilm | 17 | **Works.** The first two are built in; the rest work as extensions |
| Rebroadcasts of pay TV and sport: DaddyLive, Vavoo, Streamed, PPV, CalcioStreaming, EmbedTV and others | 45 | Not built in: they pass on channels they have no right to, and their addresses change by the week. An extension the viewer installs shows on the Live screen like any other |
| Twitch, YouTube | 4 | Works; a video platform, so off until turned on |
| Live as a side of a film site | 23 | Rows named live, or items marked live, are shown |
| Adult cameras | 10 | Never on the Live screen |
| Needs a paid account and Widevine: Disney+, Prime Video, Izzi Go | 3 | **Cannot work** |

### Built

- **Free-TV's list joins the built-in one.** 10,778 channels became 11,341, and known channels got spare addresses. Of 120 of its streams that were new to us, 49 answered (41%; iptv-org about 70%), so its address is tried after iptv-org's own. Left out: channels on iptv-org's takedown list, links to video sites, and entries that name no country.
- **Installed extensions are sources on the Live screen.** Nothing to set up: turn the extension on. The first answer never waits for them.
- **Every source** shows a channel once, whichever list has it first. Extensions do not say which country a channel is from, so with a country chosen their channels show when a name is typed or their list is picked.
- **A channel whose link fails is looked for on the other lists**, and only there: a channel called "Info" used to be replaced by a film called Info, and torrent sites were asked too.
- **A refused link is left at once.** The refusal was asked for twice; a ZDF channel abroad took over 30 s to say it cannot play, now 3.7 s. When mpv is the last player to fail on a link, the next link is tried instead of stopping there.

### Checked

In the app, from one country, with six extensions (IptvOrg, TV Garden, Twitch, ARD, ZDF, Pluto TV): 14,108 channels under Every source, first answer 78 ms with the built-in list on disk, all extensions read after 10 to 23 s, 58 ms a page after that. Of seven channels from TV Garden, IptvOrg and Twitch six played, in 1.6 to 12.6 s. ARD's and ZDF's own links are for Germany only and are refused here; *Das Erste* then played from another list. Pluto TV's extension fails on Pluto's answer for this country, so it is not offered.

Not checked: the 45 rebroadcast modules, which were read and not run, and ARD, ZDF and Pluto TV from a country they serve. A name is all there is to match a channel by on another list: *ONE* may find another country's One.
