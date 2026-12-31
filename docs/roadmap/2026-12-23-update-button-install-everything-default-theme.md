# Updates on a button, Install everything, Modern by default

**Status:** in progress, 2026-12-23. Asked for by dpn the same day. Replaces the updates banner of the [Extensions wireframes](./2026-12-22-extensions-wireframes.md) (screens 1 and 4).

## 1. What was asked

1. Updating must not take a row of the Extensions screen. It shows on a button.
2. One button installs everything there is. Extensions the viewer turned off are respected, and can be included or not in that run.
3. The default theme is Modern, light or dark with the system.

## 2. Updates on a button

One split button in the header, on every tab. Its main part does the obvious thing for what it says; the arrow opens the menu that already held the update settings. No banner, no status row, no message line.

| State | Button | Press | Where the detail is |
|---|---|---|---|
| Not checked yet | Check for updates | Checks | |
| Checking | Checking… (spinner) | Nothing | |
| Nothing to update | Up to date | Checks again | Menu: when it last checked |
| Only turned-off ones have updates | Up to date | Checks again | Menu: "12 more for what is turned off", and Update them |
| Updates found | Update 12 (blue) | Updates. Asks once first when turned-off ones wait too | Updates filter |
| Updating | Updating 3 of 12, with a line that fills | Opens the Updates filter | Each extension's own progress |
| All done | Updated 12, for 6 s, then Up to date | Opens the Updates filter | "Updated (12)" there |
| Some failed | 2 failed | Opens the Updates filter at the failures | Reason and Retry on each, Retry all |
| Updates found, older failures | Update 10 · 2 failed | Updates the 10 | Menu: "See 2 that failed" |
| The check failed | Couldn't check | Checks again | Tooltip and menu: the reason |
| The check was incomplete | Up to date / Update n, with a mark | As above | Menu: which repositories did not answer |

- The button keeps its place and its width while a count runs.
- Updates never open the background-activity window on this screen: the button is their place.
- A screen reader hears each change of state once, not every count.

**Done when:** no state above adds or moves a row; every failure is two presses away with its reason; the counts are right in a run of more than 60 (the queue forgets finished jobs past 60).

## 3. Install everything

A button beside the update button. It opens a window first, then the work runs in the background queue that every install already uses, behind anything pressed by itself. It is the existing "Download every repository" step (Settings, first run) with a window, a choice and a way to continue, not a second path; Settings opens the same window.

**What it installs.** Every extension listed by every repository the screen shows: the catalogue, the community directory and the viewer's own.

| Extension | By default | Can be included |
|---|---|---|
| In the viewer's languages | Installed, on | |
| In another language | Installed, **off** until the language is added | |
| Turned off, uninstalled or left out by the viewer | Left alone | Yes: installed and switched on |
| From a repository they turned off or removed | Left alone | Yes, the same tick: the repository comes back, and its extensions are treated like any other |
| Video platform (YouTube, Twitch…), off by default | Left alone | Yes, its own tick |
| Adult | Only when adult content is on in the app, and said so | No. The window cannot change that setting, and each download asks again when it starts |
| Marked as not working by its maker | Skipped | No |
| Already installed | Skipped | |

Two ticks and not one, because one is the viewer's own decision and the other is the app's.

**Other languages stay off** because every extension that is on is asked by a search and started once by the app (about 1 s each, measured 2026-12-22). One that is off costs its download only.

| State | Window or button |
|---|---|
| Reading lists | Window: "Reading repositories, 12 of 71", Cancel. A repository that does not answer for 10 s holds nothing up |
| First set-up still installing | Window: says so; Install waits for it |
| Ready | How many, download size, in your languages and in others, the two ticks, what is skipped and why |
| Some lists could not be read | How many, named on hover, with Try again; the rest can go ahead |
| Nothing left | "Everything available is installed", the ticks if they would add something |
| Running | Button: "Installing 120 of 1,050", with a line that fills. Press opens the window: how far, what is being installed, Stop, failures with Retry |
| Stopped, or the app was closed | Button: "Continue installing". The window opens with the same ticks and only what is left, or lets go of it. A stop is forgotten when the app closes; a run the app was closed on is not |
| Finished with failures | Button: "19 not installed". The window lists each with its reason and Retry, all at once too, until they are cleared |
| Finished | Button: "Installed 1,050", for 6 s |

**Done when:** what the viewer excluded is untouched with the tick off, and installed and on with it on; an exclusion is lifted only once its download has arrived; adult extensions never come in while adult content is off; a run of 1,000 keeps every failure; stopping and pressing again installs only the rest.

## 4. Theme

- Default: Modern, following the system, also while the app is running.
- Someone who chose keeps their look. From now on only what was chosen is stored, so moving the sidebar no longer counts as choosing a theme.
- Older versions stored the whole look on any change, so "picked Classic Dark" and "only moved the sidebar" left the same record. Those profiles keep Classic Dark. Settings → Look → Reset gives them the new default.
- No record at all means nothing was ever chosen: the new default applies, on an update too.
