# From search to playback: audit of 2026-12-27

**Evidence:** five source reports exported from the app (The Odyssey, Ray Gunn, Steps, Captain Marvel twice), the code, and the open issues. **State:** fixed and tested unless a line says otherwise.

The reports were read for *how* playback failed. Their links were not fetched again; the cases were rebuilt with made-up providers.

## Found and fixed

| What the viewer saw | Cause | Now |
|---|---|---|
| "Steps": 18 links of one anime site tried one after another, each "Not the title" | A wrong title counted against one link; the site's other links were the same wrong page | After one, other providers go first. After two with nobody else, more places are searched. The rest are still tried last |
| A film with a common name started from another work | The title check knew it was unsure, but the source list did not | Such rows are marked, listed after sure ones, and wait up to 8 s for one |
| Preferred quality, language and H.264 did nothing for providers' links | Only torrents were scored by the preferences | The same rules for both. Preferred quality first, then the ones above it, then below |
| Link after link of a dead file host | Each link was judged alone | A host that does not answer, or refuses twice, goes last. A missing file (404) says nothing about its host |
| Search for "Dune" with *Dune* under *Dune Drifter* | Matches were in the order providers answered | The title typed first, then titles containing it, then the rest |
| Search in the sidebar opened last hour's film (#109) | A screen came back with its open page | The screen itself, with Resume and Forward |
| A screen sometimes came back at its top | Scroll was set once, before the rows were drawn | Tried again as the page grows, until the viewer scrolls |
| The filter text on Extensions was lost on leaving | Kept by the screen, which is removed | Kept for the session |

All of it changes order only. No source is removed, and a success clears what was held against its host and provider.

## Checked and left alone

- **Focused title first:** the open page's search goes ahead in every queue, Play joins it instead of starting another, and leaving gives it 5 s.
- **Search:** cancelling, reuse of answers, retry and joining of late extensions work. Merging 6,000 rows takes 28 ms and is done at intervals.
- **Failures:** expired links are asked for again, being offline is told apart from a dead source, and searching pauses at enough links.

## Not done

- `torrent:autoPlay` (`ContentService.autoPlay`) has no caller. Remove it in a clean-up.
- Not tried with real extensions and real sites: only made-up providers, and the app itself for navigation.
- How often a host is refused is remembered for one play only.

## Open issues by priority

| Priority | Issue |
|---|---|
| P1 | [#109](../issues/2026-12-26-109-navigation-improvements-and-context-preservation.md) navigation, built here · [#110](../issues/2026-12-26-110-download-organisation-naming-restart-bulk-actions.md) downloads: names, restart, several at once |
| P2 | [#103](../issues/2026-12-24-103-prd-audio-player-sidebar-services-live-ux.md) sidebar and services · [#104](../issues/2026-12-24-104-intelligent-chapters-intro-outro-skipping.md) chapters and skipping · [#95](../issues/2026-12-19-95-prd-live-tv-and-live-streaming.md) live TV, what is left · [#64](../issues/2026-12-18-64-media-format-compatibility-gap-analysis.md) formats, what is left |
| P3 | [#57](../issues/2026-12-16-57-progress-dialog-extension-installation.md) progress window, look at it in the app |
| Built, open for review | [#80](../issues/2026-12-18-80-source-auto-resolution.md) built |
| Not this app | [#108](../issues/2026-12-25-108-universal-cross-agent-ai-collaboration-module.md) AI tools setup |
