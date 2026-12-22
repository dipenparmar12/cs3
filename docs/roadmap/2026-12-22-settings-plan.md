# Settings plan and screens

**Status:** agreed 2026-12-22, all five steps. What is built is in [ROADMAP](./ROADMAP.md) §2.

The owner's request: Settings opens on **All settings** and the tabs narrow it to one category; the whole screen gets less cluttered, better looking, easier to understand, more configurable and accessible.

Two earlier decisions stand: one row of tabs with every label visible and no second sidebar (2026-12-17), and explanations behind the ⓘ rather than on the page (2026-12-19).

## 1. Order of work

| # | Step | What the viewer notices | Size |
|---|---|---|---|
| 1 | All settings first (§4.1) | Settings opens on everything. Arrow keys move between tabs | S |
| 2 | A calm page (§4.2) | One line of tabs, shorter rows, quieter text and controls, two columns on a wide window | M |
| 3 | Less on the page (§4.3) | Long blocks become one line. What is fine says nothing. What cannot be used is not shown | M |
| 4 | Plain names (§4.4) | One word for one thing, no setting in two places | S |
| 5 | Yours (§4.5) | See what you changed, reset one setting, turn all explanations on | M |

Each step ships on its own. No setting is removed by any of them.

## 2. What is wrong today

Measured in the built app on 2026-12-22, before step 1, with 12 extensions installed, dark Classic theme, unless a row says otherwise.

| What | Value |
|---|---|
| Opens on | General. "All settings on one page" is the last and smallest of 12 tabs |
| Above the first setting at 1360×860 | 434 of 860 px: app bar, title, note, two rows of tabs, support box, page title, group title |
| Settings visible without scrolling | 3, also on a 1920×1080 screen |
| All settings, height | 12,471 px, 102 rows in 42 boxes; drawn in 0.05 s, still in 0.2 s |
| Of that, not settings | Shortcuts and About, 3,021 px |
| From a setting's name to its control | 721 px (median), 860 px at most |
| ⓘ buttons | 101. The whole page takes 250 presses of Tab |
| Rows that cannot be used | 9 in this build: transparency without the Modern style, blur while adult content is off, a player that is not installed, sharing that this build has no service for |
| Good news shown as status, with every part installed | "Healthy", three times "Ready", and a green "Everything the app needs is ready" box, the brightest thing on Help |

Seen, not measured:

- Titles, group names and setting names are nearly the same size and all bold, so nothing leads.
- Every chosen option has a bright blue outline, whether or not it matters.
- The busiest block, twelve region tiles and three buttons, is near the top. It also needs "Save regions", under a header that says changes save automatically.
- "Provider", "source" and "site" are used for the same thing in one group.
- The download folder is on two tabs, once to change it and once to open it.

**Accessibility faults**

- The tabs are announced as vertical, ignore the arrow keys and take 12 Tab presses. The content is not linked to its tab.
- Page titles and group titles are both level 3, so a screen reader cannot tell them apart.
- Clicking a setting's name does nothing. Only the switch itself works, and it is 20 px high.
- The "2 missing" badge on Help has a contrast of 4.1:1 on the light theme; small text needs 4.5:1. All other text passes on both themes and both styles (the subtitle preview not counted).

## 3. Decisions

| Question | Choice | Why |
|---|---|---|
| What does All settings hold? | Every setting. Shortcuts, licences and long lists are one line there and open in place | It stays "all", without 3,000 px of reference text |
| Where do explanations go? | Still behind the ⓘ. It shows when you point at a row, reach it by keyboard, or use touch. Step 5 adds a menu item that shows them all | 101 icons go, nothing is lost |
| Icons on the tabs? | No, and shorter labels | All 12 fit on one line at 1360 px |
| Wide windows? | Two columns inside each category, from 1,500 px of room | Half of a full-HD screen is empty today |
| The support line? | Stays first on All settings until closed, on one line, without the pink box | The earlier "support first" requirement |

## 4. Steps

### 4.1 All settings first

- "All settings" is the first tab and the one that opens. Every other tab shows its own category, as today.
- It opens at its top. Today it opens scrolled to wherever the last visit ended, on another tab.
- A notice that leads to Help still opens Help. The next plain visit opens All settings again; today it stays on Help.
- "All settings" in Quick settings opens that tab.
- The tabs follow the standard keyboard pattern: one Tab stop, arrow keys, Home and End. The content is linked to its tab, and headings nest.
- The support line shows on All settings and no longer on General.

**Done when**

- Settings opens on All settings, at its top, from the sidebar, Ctrl+, and the menu, also after a notice has opened Help.
- The arrow keys, Home and End reach every tab, and a screen reader gets title, category, group in that order.

### 4.2 A calm page

- One header line: title, note, search. One line of tabs with an underline, as on Extensions. On a narrow window the tabs wrap; they never scroll sideways (today they do at 1024 px).
- Rows are 44 px instead of 63 px. Setting names are normal weight, group names small and grey, category titles stay strong.
- Boxes lose their outline. A chosen option is filled in grey, not outlined in blue. Blue is left for switches that are on and for the one main button.
- A row lights up under the pointer, and clicking its name works the switch.
- The column is 800 px wide, so names and controls are closer.

### 4.3 Less on the page

- One line with its current value, opened in place: regions, torrent sites, source ranking, parts of the app, other players, keyboard shortcuts, licences and disclaimer.
- Status appears only when something needs you. Then it says what, and its button fixes it.
- A setting that cannot be used here is not drawn. Search still finds it and says why it is unavailable.
- Regions keep their own Save and Cancel, inside the opened editor only.

### 4.4 Plain names

*Source* is the word for what the app asks, *copy* for one version of a film. The viewer plan and the Extensions wireframes say "provider"; they change with this step.

| Today | New |
|---|---|
| Privacy & safety, Storage & backup, Help & repair, Keyboard shortcuts (tabs) | Privacy, Storage, Help, Shortcuts |
| Color appearance; Visual style | Theme; Style |
| Controls; Scrolling over the video | Player controls; Mouse wheel over the video |
| Playback speed, twice | Playback speed; Speed button |
| Initial provider limit | Sources per search (values from the viewer plan §4.5) |
| Provider order; Find other copies | Which sources go first; How many sources Play asks |
| Searches finding nothing? | Allow every quality |
| Learn which sources work | Source scores |
| Reset appearance; Start over | Reset to defaults, last in its group |

Old names stay as search words. Merged: Downloads folder (into Downloads, with Open and Change), Regions (into Home), Extension updates (into Finding videos), Layout (into Look), Android import (into Back up and restore).

### 4.5 Yours

- A dot marks a setting you changed. Pointing at the row offers Reset for that one setting.
- The `...` menu in the header: "Only what I changed", "Explain every setting", "Reset everything…". The last one asks first.
- "Explain every setting" writes the one-line explanation under each name. It is off by default and remembered.

**Done when (steps 2–5)**

- At 1360×860 at least 7 settings are visible without scrolling, and 13 at 1920×1080.
- All settings is at most 6,600 px high at 1360 px, and at most 4,600 px at 1920 px.
- Every setting of 2026-12-22 can still be reached and found by its old name. The list of all 133 rows is compared before and after.
- Everything works with the keyboard alone. Text reaches 4.5:1 on light and dark, Classic and Modern. Checked at 1024×768 and at 125% and 150% Windows scaling.

These heights were measured by trying steps 2 and 3 in the running app with injected styles: header 163 → 98 px, first view 3 → 7 settings (13 on full HD), All settings 12,471 → 6,540 px (4,580 on full HD).

## 5. Screens

Low fidelity: these fix what is on screen and what each control does, not colours or spacing. Names and values are examples.

`[Button]` · `(on)` `(off)` switch · `[ Value v]` menu · `< A | B >` choice, the first one chosen · `>` closed, `v` open · `*` changed by you · `...` menu

### 5.1 All settings, as it opens

```text
 Settings   Changes save automatically.        [ Find a setting   Ctrl F ]  ...

 All settings  General  Appearance  Playback  Subtitles  Downloads  Sources
 ============  Privacy  Storage  Help  Shortcuts  About
 ------------------------------------------------------------------------------
 CloudStream is free.   [Buy Me a Coffee]  [GitHub Sponsors]                 x

 General
   Home
   +------------------------------------------------------------------------+
   | Continue watching                                                 (on) |
   | Trending banner                                                   (on) |
   | What Home shows                              [ CloudStream catalogue v] |
   | Your regions          Global, India, Europe                   [Change] |
   | More options v                                                         |
   +------------------------------------------------------------------------+

 Appearance
   Look
   +------------------------------------------------------------------------+
   | Theme                                        < Dark | Light | System > |
   | Style                                             < Classic | Modern > |
   | Motion                                            < System | Reduced > |
   | Sidebar                                  < Expanded | Compact | Auto > |
   | Reset to defaults                                              [Reset] |
   +------------------------------------------------------------------------+

 Playback
   ...
```

"Transparency" joins the list only with the Modern style.

### 5.2 The end of All settings

```text
 Shortcuts
   +------------------------------------------------------------------------+
   | > In the player       22 keys: Space plays, F is full screen           |
   +------------------------------------------------------------------------+

 About
   +------------------------------------------------------------------------+
   | CloudStream 1.0.3     Up to date                           [Check now] |
   | Support CloudStream              [Buy Me a Coffee]  [GitHub Sponsors]  |
   | > About the developer                                                  |
   | > Licences and disclaimer                                              |
   +------------------------------------------------------------------------+
```

On their own tabs, Shortcuts and About show everything, as today. Built 2026-12-22 with Support as a line that opens too: its buttons already stand at the top of All settings.

### 5.3 One tab

The tab already says "Playback", so the page does not repeat it.

```text
 All settings  General  Appearance  Playback  Subtitles  Downloads  ...
                                    ========
 ------------------------------------------------------------------------------
   When a video starts
   +------------------------------------------------------------------------+
   | Picture fit                                                   [ Fit v] |
   | Playback speed                    < 1x | 0.5x | 0.75x | 1.25x | ... > |
   | Player controls               < Over the picture | In their own bars > |
   | Mouse wheel over the video                             < Volume | Skip > |
   | Volume                                       < Last volume | Muted >   |
   +------------------------------------------------------------------------+
   Buttons in the player
   +------------------------------------------------------------------------+
   | Subtitles button                                                  (on) |
   | Speed button                                                     (off) |
   | ...                                                                    |
```

### 5.4 A row: at rest, pointed at, changed, explained

```text
 | Get ready to play in advance                                      (on) |

 | Get ready to play in advance (i)                                  (on) |   <- pointer or keyboard

 | * Preferred quality (i)                          [Reset]    [ 1080p v] |   <- changed, pointed at

 | Get ready to play in advance                                      (on) |   <- "Explain every setting"
 |   Looks for sources while you read a title's page, so Play starts      |
 |   sooner.                                                              |
```

### 5.5 Sources, four groups instead of seven

```text
   Finding videos
   | Get ready to play in advance                                      (on) |
   | Sources per search                                             [ 30 v] |
   | How many sources Play asks                           [ Every source v] |
   | Which sources go first                       [ Shuffled each search v] |
   | More options v    (searches at once, extension updates at once)        |

   Quality
   | Preferred quality                                           [ 1080p v] |
   | Lowest quality allowed                                 [ No minimum v] |
   | Hide cinema recordings                                            (on) |
   | Prefer the most compatible format                                (off) |
   | More options v                                                         |

   Torrents
   | > Sites searched      16 of 19 on                           [Test all] |
   | Open-torrent button in search                                    (off) |

   Source scores
   | Remember which sources work                                       (on) |
   | Put the best sources first                                       (off) |
   | > Every source, ranked      643 sources                                |
   | More options v    (erase the scores, ratings from other viewers)       |
```

### 5.6 Help, when all is well and when it is not

```text
   Parts of the app
   | > Everything is installed                                [Check again] |

   Parts of the app
   | ! Download tools       Needed to save films                  [Install] |
   | ! Audio and video converter   Needed for some sound formats  [Install] |
   | > 1 more part is installed                                             |
```

### 5.7 Regions, opened in place

```text
   | v Your regions        Global, India, Europe                            |
   |     [x] Global   [x] India   [ ] Southeast Asia   [ ] China            |
   |     [ ] Japan    [ ] Korea   [x] Europe           [ ] North America    |
   |     ...                                                                |
   |     [x] Also find my languages in other regions' repositories          |
   |     [Save]  [Cancel]     Reset to region defaults    Get everything    |
```

### 5.8 Search, and only what I changed

```text
 [ dns                                    x ]
   Help >
   | Look up sites with                                    [ Recommended v] |
   |   Encrypted, through Cloudflare and Google.                            |

 Only what I changed   4 settings                             [Show all]
   Playback >
   | * Volume                               [Reset]  < Muted | Last volume > |
```

### 5.9 A full-HD window

Two columns inside each category, read down the left one first.

```text
 Playback
   When a video starts                    While you do other things
   +----------------------------------+   +----------------------------------+
   | Picture fit             [ Fit v] |   | When you minimise the player ... |
   | ...                              |   | ...                              |
   +----------------------------------+   +----------------------------------+
   Buttons in the player                  4K, HDR and surround sound
   +----------------------------------+   +----------------------------------+
```

At 1024×768 it is one column, the tabs take two lines, and the search stays beside the title.

## 6. Where it changes

- Header, tabs, All settings: `src/views/SettingsView.tsx`, `src/components/settings/settingsPages.tsx`.
- Rows and groups, so every panel follows: `src/components/settings/SettingRow.tsx`, `InfoHint.tsx`, the Settings part of `src/styles/ui.css`. The older rules in `src/sources.css` it overrides are deleted with step 2.
- One line that opens: `SettingGroup` already folds; the same fold with a summary beside the title covers every block in §4.3.
- Changed and Reset: two optional properties on `SettingRow`, given by the panels that know their default.
- Quick settings draws the same panels, so it changes with them and is checked at each step.

## 7. Not checked yet

- A release build, where sharing and app updates may be available and more rows are usable.
- Windows scaling at 125% and 150%, a real screen reader, touch.
- Whether 800 px suits translations; the app is in English only today.
