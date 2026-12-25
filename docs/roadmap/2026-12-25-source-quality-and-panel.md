# Correct quality and size on every link, and a calmer sources panel

**Asked by dpn, 2026-12-25.** Built on `claude/2026-12-source-quality-and-panel`, merged into `claude/2026-12-updates-v2` the same day.

## 1. Objective

A link says what it really is, everywhere: a 1080p film is never listed as 400p. And the list of links inside the player reads as part of the player, not as boxes laid over it.

## 2. Why it said 400p (read in code, confirmed in the library)

- `Qualities.Unknown` in the CloudStream library is the **number 400** (`library-jvm-4.8.0.jar`), so that it sorts between 360p and 480p. Android prints nothing for it. A provider that does not know the quality sends 400.
- The app did `resolution: link.quality || parsed.resolution`: any number beat the name, so 400 beat "1080p" in the title and was printed as `400p`. The list, the filters, the player's label and its Quality menu all read that field.
- Some providers send a constant (`Qualities.P2160.value`) for every link. That beat the name too.
- Sizes: two places used different units for "GB"; `1,024.5 MB`, `15 MB/s` and a running time in an address could be read as a file size; a pack and its episode in one name could swap.

## 3. Requirements

1. One function answers "how sharp is this link" (`src/utils/sourceQuality.ts`). No screen reads a provider's number itself.
2. **What is believed, in order:** the link's name; the file's name (also the one inside a signed address); the provider's number; the rest of the address. For playlists, and for links that share one name but differ in number, the provider's number goes first, because it is per link.
3. 400 means "not known". Heights such as 804 and 534 are read as the step they belong to (1080p, 720p).
4. **What played wins.** Once a picture is on screen, its real size (the playlist's best step, or the file's own) replaces the claim, in the list, the header, the Quality menu and the saved list. The file's real size does the same.
5. No guess is shown as a fact: `1080p?` when the evidence disagrees, `–` when nothing says. The tooltip gives the reason.
6. The number used to group and match releases stays the *stated* one, so a measured link still matches its saved entry.
7. Lists saved before this are read again when opened. No migration.
8. The search pause, the filters, the sort and the ranking use the same answer. An unknown link still sorts where Android puts it.

## 4. The panel

| Was | Now |
|---|---|
| Provider headers were boxes that hovered over the list | A header is a lighter band across the panel, with the number of sources in it. Stuck to the top it is the same band, with a shadow under it. Sources stand on the darker ground with a line between them |
| Folding from a stuck header threw the list somewhere else | The header that was pressed stays under the pointer, open or closed |
| A strip of provider chips with a sideways scrollbar | **N providers** in the title is a menu that goes to one. Nothing scrolls sideways |
| Resume, Refresh and "Find more sources" on two rows | One line: where the search is, the one likely next step, and `⋯` for the rest. A thin line shows progress |
| Names cut to one line beside a play button; quality in small blue text | Quality, large and blue, with the size under it in the same blue, in a column of their own; the name in full, up to two lines. The whole row plays |
| Copy and download always visible | They appear on the row that is pointed at or focused |

**dpn's second round (13:31, same day):** the first version had quality and size in plain white and headers on the same ground as the sources, which read flat. The blue, the bands and the lines between sources come from that, and so does the key.

**Keys.** `O` opens and closes the panel, in the app and from mpv's own window; it was free. Opened with its key, the panel starts on what is playing: `↑` `↓` move, `←` `→` close and open a provider, `Enter` plays, `O` or `Esc` closes. Opened with the mouse, the arrows stay with the player until a row is pressed. Listed in Settings with the player's other keys, and in the tooltips of the button and of Close.

**States:** searching · paused · stopped · finished · all asked · nothing found · nothing matches the filters (with **Clear filters**) · playing, starting, played, failed row · provider being refreshed · older links under the live ones.

The list on the title page keeps its layout; its chip strip is the same **N providers** menu.
Menus opened over the picture keep the player's dark colours in the light theme (`data-on-media`).

## 5. Acceptance

- [x] `Film.2016.1080p…` with the provider's 400 is 1080p in the list, the filters and the search pause.
- [x] A link named 2160p that is really 720p says 720p once it plays, and still does when the list is opened again.
- [x] A link with no quality in its name shows `–`, then the real one once it plays.
- [x] The panel never scrolls sideways; a stuck header folds and unfolds in place; Collapse all and Expand all work on long lists; "Go to what is playing" opens the group and finds the row.
- [x] `O` opens and closes the panel, and everything in the list can be reached and played with the keyboard. Typing an "o" in the filter types it.
- [x] No text is under 4.5:1 or hidden; keyboard focus is visible on headers and rows; reduced motion is respected.

## 6. What was tested

On Linux: 358 test files, the type check, the lint and the production build; the real app with a test provider on this machine (MKV and HLS, 13 links); the panel in Electron, before and after, with 68 made-up links. The new tests fail with the old reading of 400 put back.

Not tested: Windows, and links from real extensions (the test machine cannot reach them).
