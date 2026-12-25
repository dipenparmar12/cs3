# Extensions wireframes

**Status:** agreed 2026-12-22; ROADMAP §2 says what is built. Part of the [viewer experience plan](./2026-12-22-viewer-experience-plan.md), items 3, 4, 5, 6 and 7.

Low fidelity: these fix what is on screen and what each control does, not colours or spacing. Names and numbers are examples.

`[Button]` · `[x]` ticked, `[ ]` not, `[-]` some · `(on)` `(off)` switch · `(i)` explanation on click · `>` closed row, `v` open row · `...` menu

## 1. Extensions, by repository (first view)

Installed repositories come first, then the rest, each by name.

```text
 Extensions                                       [+ Add repository]  [...]

 [ Extensions ]   Excluded 3    Built-in

 +------------------------------------------------------------------------+
 | 4 updates ready                                   [See]  [Update all]  |
 +------------------------------------------------------------------------+

 [ Search extensions and repositories             ]  [Filters]  [Table v]

 [ All ]  Installed 128   Not installed 412   Updates 4
                                       Show by: [ Repository ]  Extension

   Repository              Language    Inside           Extensions
 --------------------------------------------------------------------------
 > Phisher Repo            EN HI +6    Films, Series    58 of 64   (on)  ...
 > doGior's Had Enough     IT          Series, Anime    12 of 12   (on)  ...
 > German providers        DE          Films            9 of 9     (off) ...
 > Indostream Repo         ID          Films            18    [Install]  ...
 > my-repo  Added by you   -           Series           4     [Install]  ...
```

`[Install]` on a repository opens the existing review dialog: how many, what is skipped and why. "Add without installing" is in `...`.

## 2. A repository, opened

It opens in place, so the list stays where it was.

```text
 v Phisher Repo            EN HI +6    Films, Series    58 of 64   (on)  ...

     5 more to install, 1 excluded                           [Install 5]
     ---------------------------------------------------------------------
     [ ] StreamPlay        EN HI       Films, Series   On             (on)
     [ ] HindiMovies       HI          Films           Update ready  [Update]
     [ ] NewSite           EN          Anime           Not installed [Install]
     [ ] BrokenSite        EN          Films           Not working   [Why?]
     [ ] OldSite           EN          Films           Excluded      [Include]
```

## 3. By extension, with a search

The search covers extensions and repositories in both views. By repository, a match inside a repository opens that row.

```text
 [ hindi                                        x ]  [Filters]  [Table v]

 [ All 23 ]  Installed 9   Not installed 14   Updates 1
                                       Show by:  Repository  [ Extension ]

 14 not installed                                            [Install 14]

   Extension               Language    Inside      From
 --------------------------------------------------------------------------
 [ ] HindiMovies           HI          Films       Phisher Repo    [Update]
 [ ] Hindi Dubbed Anime    HI          Anime       CNC Repo        (on)
 [ ] HindiLinks4u          HI EN       Films       Megix Repo      [Install]
```

## 4. Updates

A filter of the same table, not a tab. The banner's `[See]` opens it.

```text
   All   Installed 128   Not installed 412   [ Updates 4 ]

 4 updates                                                    [Update 4]
 [ ] Also update 12 that are turned off (i)

   Extension               Version        From
 --------------------------------------------------------------------------
 [ ] HindiMovies           12 -> 13       Phisher Repo             [Update]
 [ ] NetMirror             7, republished CNC Repo                 [Update]

 v Failed (1)
     AnimeX                "The download did not finish."       [Try again]
 > Skipped versions (2)
```

Ticking the box changes the button to `[Update 16]`. The box is there only when something turned off has an update. `[Update all]` in the banner asks the same thing first:

```text
 +--------------------------------------------------------+
 | Update 4 extensions?                                   |
 |                                                        |
 | [ ] Also update 12 that are turned off (i)             |
 |     They stay off.                                     |
 |                                                        |
 |                               [Cancel]   [Update 4]    |
 +--------------------------------------------------------+
```

The tick starts from the setting in screen 10. With nothing turned off waiting, there is no question and the update starts at once.

## 5. Several selected

The bar appears with the first tick. Each button says how many it changes and is shown only when it would change some. "Exclude" is for extensions that are not installed; for installed ones, turning off does the same.

```text
 +------------------------------------------------------------------------+
 | 12 selected    All 64    Invert    None                                |
 | [Install 7]   [Turn on 2]   [Turn off 2]   [Exclude 7]    [...]        |
 | 1 of them is excluded and will be skipped.                             |
 +------------------------------------------------------------------------+
```

## 6. Excluded (was "Hidden")

```text
   Extensions   [ Excluded 3 ]   Built-in

 Bulk and automatic actions skip everything here. (i)

 [ Search                                         ]  [Filters]

   Name                    Kind          Why
 --------------------------------------------------------------------------
 [ ] OldSite               Extension     You excluded it          [Include]
 [ ] SlowSite              Extension     You turned it off        [Turn on]
 [ ] Some Repo             Repository    You turned it off        [Turn on]

 > Other languages (630)   Downloaded, off until you add the language
 > Video platforms (4)     Off until you turn one on
```

The last two lines are the app's choices, not the viewer's, so they stay folded and out of the tab's count.

## 7. While extensions are still loading

The rows are there from the start. Nothing is disabled.

```text
 Getting 705 extensions ready: 120 done. You can search and play now. (i)

   Repository              Language    Inside           Extensions
 --------------------------------------------------------------------------
 > Phisher Repo            EN HI +6    Films, Series    58 of 64   (on)  ...
 > CNC Repo                All         Films, Series    40 of 52   (on)  ...
```

An extension that has not loaded yet says "Getting ready" where it would say "On".

## 8. Onboarding picker

Closed, as today. Continue without looking is still a good answer.

```text
 Where is your content from?
 [x] India   [x] English   [ ] Latin America   [ ] Italy   ...

 > 36 extensions to install: Hindi, Tamil, Telugu                  [Review]

 [ ] Also download every repository now (i)

                                                  [Not now]    [Continue]
```

Open:

```text
 v 36 of 47 extensions selected                                      [Done]

   [ Search                             ]  [Filter]             Expand all
   [-] Select all 47
   ------------------------------------------------------------------------
   v [x] Hindi                                                    14 of 14
         [x] HindiMovies                                      Phisher Repo
         [x] HindiLinks4u                                     Megix Repo
         ...
   > [-] Tamil                                                     8 of 11
   > [-] Telugu                                                   14 of 22

   > [ ] Video platforms, off by default (i)                        0 of 5
```

Searching. "Select all" changes only what is shown:

```text
   [ dub                              x ]  [Filter]           Collapse all
   [ ] Select all 3 shown
```

## 9. Title page, when a provider has nothing

One line under the buttons. It replaces "No sources found".

```text
 [ Play ]   [ Choose source ]

 A is being asked      Finding sources on A...
 A has none            Nothing on A. Trying B, C, D and 3 others...  [Stop]
 Found                 4 sources: 3 on B, 1 on HubStream
 Nothing found         Nothing on 18 providers.     [Try more providers]
 B opened afterwards   3 sources on B, found 2 minutes ago.  [Check again]
```

## 10. Settings

```text
 Finding videos
   Providers per search                                    [30 v]      (i)
   Provider order                                          [Random v]  (i)
   Try other providers when a title has no sources         (on)        (i)

 Extension updates
   When there are updates          [Install them automatically v]      (i)
   Update turned-off extensions too                        (off)       (i)

 While you do other things
   When you minimise the player                                        (i)
     [In the app]   [Picture-in-picture]   [Audio only]
   Float above other apps while you are away               (on)        (i)
```

Gone: "Above other apps" and "Keep CloudStream above other windows", which put the whole app on top.

## 11. Rules for a row

One main control, always at the right. Everything else is in `...` or the (i) details.

| State | Word | Control |
|---|---|---|
| Working | On | switch |
| Turned off | Off | switch |
| Still loading | Getting ready | switch |
| Newer version | Update ready | Update |
| Not installed | Not installed | Install |
| In the queue | Waiting, then Installing 40% | Cancel, while waiting |
| Install or update failed | Failed | Try again |
| Cannot run | Not working | Why? |
| Excluded, not installed | Excluded | Include |
| Video platform | Off by default | switch |

State is always a word, never only a colour. In a narrow window "Inside" goes first, then "Language"; the name, the state and the control always stay.

## 12. Words

One word per action, the same everywhere: **Install**, **Update**, **Turn on / Turn off**, **Exclude / Include**, **Add repository**, **Remove**. Remove always says that it uninstalls, and how many.

Words that go: Browse, Hidden, Leave out, Put back, Install the rest, Install missing.

## 13. Where everything goes

| Today | After |
|---|---|
| Installed tab | Extensions, filter Installed |
| Browse tab | Extensions, filter Not installed |
| Browse: Catalogue / Added by you | One list. "Added by you" is a label and a filter |
| Browse: Add | `...` on the repository: "Add without installing" |
| Browse: panel with a repository's extensions | The row opens in place |
| Browse: Install all for a search | "Install 14" above the table |
| Install the rest… | Filter Not installed, then "Install 412", with the same review |
| Dialog behind a repository's counts | `...`: "Show sources" and "Show extensions" |
| Updates tab | Banner and filter |
| Update settings, automatic updates | `...` at the top |
| Ignored updates | "Skipped versions" under Updates |
| Hidden tab | Excluded tab |
| Built-in button | Built-in tab, same content |
| Details panel or dialog, Cards / Table, Filters, jobs tray, Regions, Adult content, Export | Unchanged |

## 14. Clicks

Counted from the code, not timed. Typing is not counted.

| Task | Today | After |
|---|---|---|
| Install one extension you know by name | 3 (Browse, open the repository, Install) | 1 |
| Update everything | 2 (Updates, Update all) | 1, or 2 when something turned off is waiting |
| Turn one extension off by name | 2 (Extensions view, switch) | 1 |
| Keep an extension you turned off from being updated | Not possible; Ignore covers one version | 0, it already is |
