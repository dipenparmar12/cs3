---
issue: 28
url: https://github.com/dipenparmar12/cs3/issues/28
created: 2026-11-11
github_state: open
status: completed
tags: [completed, enhancement, prd]
---

# #28 PRD: Settings Navigation and User Experience Redesign

- **Issue:** [#28](https://github.com/dipenparmar12/cs3/issues/28)
- **GitHub state:** open
- **Created:** 2026-11-11
- **Tags:** `completed` `enhancement` `prd`

## Update 2026-12-27: read as a screen reader would

Every screen and all 12 Settings pages were read through the accessibility tree the browser gives to screen readers: about 1,500 controls, none without a name, headings in order. The check does notice a nameless button. The close button of the first-run notice was 17 pixels wide; it is 28 now.

Not tried: a finger on a real touch screen. The controls are ordinary buttons and switches.

## Update 2026-12-22: checked against the code

Theme: a calmer Settings. All five steps of the [settings plan](../roadmap/2026-12-22-settings-plan.md) are built: opens on All settings, less on the page, one plain name for each setting, old names still found, a mark and Reset on what you changed. Checked in the app at five window sizes.

Left: touch and a screen reader were not tried.

## Summary

Redesign settings navigation: an in-window top menu bar, settings opened as a contextual panel over the current screen, a reorganised information architecture and one settings search.

## Details

- Top menu: File, Edit, View, Settings, Providers/Media, Tools, Help.
- Settings open as a modal/drawer so playback, search or browsing stays visible.
- Reorganise 40+ controls by subject; filter by level instead of hiding them.
- Unified settings search with in-situ discovery.
- Reuse shared components; acceptance criteria and phased rollout are in the issue.

## Current state in the repo

- Settings are still one screen (`desktop/src/views/SettingsView.tsx`).
- Settings search and level filter exist (`settingsSearch.ts`, `settingsLevel.ts`), and the row shape was redesigned 2026-12-09 (per `AGENTS.md`).
- No top menu bar or settings drawer found yet.

## Open questions / next steps

- Decide menu items and which screens open settings as a drawer.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
