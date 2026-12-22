# One film, all its saved sources

**Status:** in progress, 2026-12-23. What is built is in [ROADMAP](./ROADMAP.md) §2.

## Problem

A save is filed under the address of the page it came from (`cs3/bookmarkStore.ts`). *Green Book* in Hindi on one provider and in English on another are two unrelated cards, and the player lists only the sources saved from the page that is playing.

## Rule

Nothing stored changes: a save still names its exact page and provider. Saves are **shown together** when `sameSavedTitle` is sure they are one title (`src/utils/savedTitles.ts`):

| Known about the two saves | Together? |
|---|---|
| Same IMDb id | Yes, whatever the titles say |
| Different IMDb ids | No |
| One is a film, the other a series | No |
| Same title and same year, once "(Hindi Dubbed)", "[1080p]" and the like are taken off | Yes |
| Same title, a year missing on either side | No: remakes share titles |
| Same title, different year | No |
| Any other word or number differs: *Spider-Man 2*, *Part Two*, *Across the Spider-Verse* | No |

Not sure means apart. A wrong join plays another film; a missed join is one more card, as today.
A save joins a group only if it matches **every** save in it, so two films can never be joined through a third.

## Screens

Library, Bookmarks. One card per title; the sources are listed by provider:

```
 Green Book  2018                                    [ Resume ]  [...]
 4 saved sources from 3 providers
   4K     English          Provider A     1:12:40        [Play]  [...]
   1080p  Hindi            Provider B     0:04:10        [Play]  [...]
   1080p  English, Hindi   Provider C     not started    [Play]  [...]
```

- Resume plays the source used last. "Remove" on a row removes that source only; the card's menu removes the title, and says how many.
- A series keeps its season and episode on every row.

Player, the bookmark button's list: the sources saved for this title from **every** provider, the one playing marked.

## Done when

- English from one provider and Hindi from another are one card, and each plays from the card and from the player.
- *Spider-Man* (2002), *Spider-Man 2* (2004), *Into the Spider-Verse* and *Across the Spider-Verse* are four.
- Removing one source leaves the others.
