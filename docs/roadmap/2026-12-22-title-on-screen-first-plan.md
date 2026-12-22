# The title on screen comes first: plan and screens

**Status:** agreed 2026-12-22. What is built is in [ROADMAP](./ROADMAP.md) §2.

The owner's request: open a title or press Play, and its sources come first, as a video page does: the film starts, the rest of the page follows. Other work waits. Move to another title and that one is first.

## 1. Order of work

| # | Step | What the viewer notices | Size |
|---|---|---|---|
| 1 | Links as they are found (§3.1) | The film starts on the first good link, not after the last one | M |
| 2 | First in every queue (§3.2) | Play does not wait behind a search. A title you leave stops | M |
| 3 | The page looks too (§3.3) | Opening a page starts looking, also for a title from Home | S |
| 4 | One look at the file (§3.4) | A Matroska file starts some seconds sooner | S |

## 2. Measurements

One Windows PC, 2026-12-22. One film, each site asked once, times from the moment its links were asked for:

| Site | First link | All links found | The app got them |
|---|---|---|---|
| A | 1.0 s, 1080p | 41 in 19.3 s | after 46.8 s |
| B | 0.6 s; 1080p at 0.9 s | 49 in 26.9 s, 48 of them in 4.8 s | after 30.6 s |
| C | 0.8 s | 7 in 9.5 s | never: at 50 s the site was cut off and its 7 links were dropped |

In the app, on site A: 57 s from Play to the first picture. 47 s of it was the wait for the whole list, under the words "Checking saved links…".

Between the choice of a link and the picture, for one Matroska file of 2.2 GB:

- The inspection reads the start, the end and the start again: 3 requests, 2.0–2.8 s. The end holds statistics the app does not use. The start alone: 1 request, 1.1 s.
- mpv does the same for the file's index: 2.6 of its 3.3 s.
- A torrent as first choice used 28 s of "Starting…" to find its peers. That belongs to the torrent work, not to this plan.

From one viewer's log of a day:

- 125 requests for links: 28 gave some, 49 said they had failed, 43 broke, 5 ran out of time. The last two groups lost whatever they had already found; how much is not known.
- 11 of 66 searches for sources asked nobody and answered "none" at once: pages opened from the catalogue, which show "No sources found".
- 50 hidden browser pages, at most 3 at a time. 15 ran to their 43.5 s limit.

Read in code:

- Play's own search shares 8 places with the search screen and stands behind it.
- A running request cannot be stopped. A title that was left keeps its places for up to a minute.
- A film's page address is tried as its link address first. When that is wrong the site is asked twice (72 failed tries in the log).

## 3. Steps

### 3.1 Links as they are found

- The extension bridge passes each link on when the site gives it. The list on the page and in the player grows as they come.
- The player starts at the first link of the preferred quality, or 2 s after the first link of any quality.
- A site that runs out of time or fails part-way keeps the links it gave.
- The address the page already gave is used for a film's links. Nothing is guessed when it is known.
- A site's speed is judged by its first link.

### 3.2 First in every queue

- What a viewer waits for (the player's search, then an open page) takes a place at once: in the search queue, the extension runtime and the hidden browser. Everything else waits its turn.
- Leaving a title stops its requests, if nobody else wants them. What was found stays saved, so coming back goes on from there.

### 3.3 The page looks too

Now §3.4 of the [provider search plan](./2026-12-22-provider-search-plan.md).

- After the usual 1.2 s, a page with no known source asks the first group (at most 10), not everyone. Play goes on from there.
- "No sources found" is only said after somebody was asked.

### 3.4 One look at the file

- The inspection reads only the start of a Matroska file.
- Then see whether mpv can be spared the jump to the end and back.

**Done when**

- Site A in the app: Play to first picture in 12 s or less (57 s today).
- Site C lists its 7 links.
- Play pressed during a full search: its first request starts at once, and a title that was left has no request running a few seconds later (5 s, so that coming straight back finds it still going).
- A page opened from Home has asked its first group before Play is pressed.

Not in this plan: asking more sites at once, or asking any site twice for the same thing. The mix and reuse between titles are in the [provider search plan](./2026-12-22-provider-search-plan.md).

## 4. Screens

Player, before the first link, and with links while it starts:

```
             ( )                                ( )
       Asking Site A…                        Starting…
        Example Film                   Example Film · 12 links

   [ Stop search ]  [ Back ]        [ Choose a link ]  [ Back ]
```

Page, on the artwork; the words change as links come:

```
 +-----------+   +-----------+   +-----------+   +-----------------+
 |           |   |           |   |           |   |                 |
 | Finding   |   | 12 links  |   | 41 links  |   | Not found yet.  |
 | links…    |   | so far…   |   | ready     |   | Play looks      |
 |           |   |           |   |           |   | further         |
 +-----------+   +-----------+   +-----------+   +-----------------+
```
