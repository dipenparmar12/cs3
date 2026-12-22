# One film, all its saved sources

**Status:** built, 2026-12-23. What is built is in [ROADMAP](./ROADMAP.md) §2.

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
 Green Book (2018)            3 sources from 3 providers   [ Resume 0:05 ] [bin]
 Provider C · resumes Provider C · 720p · Tamil
 [> Provider B · 1080p · Hindi  x]  [> Provider A · 2160p · English  x]
```

- Resume plays the source used last. An x removes that source; the bin removes the save Resume uses and leaves the others.
- The card takes its name from a save called by a title, not a file name, and a poster from any save that has one.
- A series keeps its season and episode on every source.

Player, the bookmark button's list: the sources saved for this title from **every** provider, the one playing marked.

## Done when

- English from one provider and Hindi from another are one card, and each plays from the card and from the player.
- *Spider-Man* (2002), *Spider-Man 2* (2004), *Into the Spider-Verse* and *Across the Spider-Verse* are four.
- Removing one source leaves the others.

## Checked

In the app, with three saves of one film (Provider A 2160p English, B "(Hindi Dubbed)" 1080p, C named after its file) and two *Spider-Man* films: three cards; English started from the card, Hindi from the player's list, each at its own place; removing one left the others. 2,000 saves are grouped in about 70 ms. The saves were made up and played from this computer, not from real providers.
