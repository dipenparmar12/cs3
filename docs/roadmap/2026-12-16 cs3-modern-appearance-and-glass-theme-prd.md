# PRD: Modern Appearance, Glass Theme and Adaptive Navigation

**Product:** CloudStream 3 Desktop  
**Date:** 2026-12-16  
**Status:** Proposed for implementation  
**Scope:** Application-wide appearance system, visual hierarchy and navigation ergonomics  
**Priority:** Next product-design phase  
**Target:** Existing Electron / React / TypeScript desktop application

## 1. Executive summary

CS3 already has a capable, recognizable desktop interface. The next phase must make that interface feel like a modern premium media application without sacrificing its existing desktop productivity features. Movie artwork, titles, playback, browsing and discovery should feel immersive. Operational areas such as Downloads, Extensions and Settings must remain clear, compact and dependable.

Introduce an extensible appearance system with independent choices for color appearance (System, Light, Dark) and visual style (Classic, Glass). Classic retains the existing desktop design language. Glass introduces layered materials, selectively translucent navigation and controls, softer visual separation, artwork-led composition, and restrained use of accent color. Both use the same components, screen structure, accessibility contracts and business logic.

This is not a new skin applied to every card indiscriminately. It is a system-level improvement to visual hierarchy, material, typography, spacing, interaction and navigation. A glass settings page should still feel like a settings page; a glass movie details page should feel cinematic; a glass download queue should still be easy to scan.

The desired result is an app that feels deliberate and cohesive across every screen, from first launch to browsing, playback, bulk extension management, error recovery and troubleshooting.

## 2. Source basis and implementation boundaries

This proposal is based on the five supplied screenshots (Trending grid, title details hero, About metadata, Settings and Downloads), the December 15 project-context bundle, existing CS3 architecture and wireframes, the consolidated design skills, and the previously proposed Extensions Workspace 2.0 specification.

The project bundle describes shared UI primitives in `desktop/src/components/ui`, shared styles in `desktop/src/styles/ui.css`, existing tokens in `desktop/src/index.css`, and additional styles in `App.css`, `sources.css` and feature-specific CSS. Its design-system documentation already advocates shared controls, a quiet action hierarchy, accessibility, and semantic surface tokens. Extend those assets rather than starting another design system.

The screenshot examples are UI evidence only. Media titles, ratings and other displayed metadata are illustrative, not validated entertainment information. The project bundle contains snapshots, worktrees and historical documentation. Treat the current checked-out `desktop/` source as the authority when implementing, and do not modify older worktrees or compiled output. Names and paths below are existing documented anchors or explicitly proposed additions, not a claim that the full repository was inspected or modified.

Design guidance to apply:

- `enterprise-interface-design`: content first, signal by exception, preserve critical states and common actions.
- `ambient-controls-and-interactions`: persistent, contextual and on-demand controls; no hover-only essential actions.
- `data-first-workspaces`: dense records, comparable values, traceable summaries and quiet normal states.
- `universal-architecture-simplifier`: one owner per concern, reuse existing primitives, avoid unnecessary abstraction.
- Relevant interface-craft and motion guidance from the design-studio bundle: coherent materials, intentional transitions, reduced-motion support and visual quality review. Do not apply website hero storytelling, ornamental illustrations or decorative scroll animations to operational screens.

## 3. Current experience: what to retain and what to improve

| Observed area | Retain | Improve |
|---|---|---|
| Global shell | Persistent search, source scope, Incognito, profile and navigation | Reduce independently boxed controls; introduce compact sidebar and coordinated shell materials |
| Trending / Show all | Poster grid, title/year, watch progress, bookmark and media identity | Make artwork dominant; reduce identical Movie and Catalogue badges; remove unnecessary thick card footers in Glass |
| Title hero | Large title, poster, resume/play, trailer, sources, downloads, library and sharing | Integrate artwork into background with reliable scrim, one dominant action, fewer competing circular controls and pills |
| About | Complete release and production information, navigable credits | Replace oversized outlined boxes with aligned definition lists and responsive groupings |
| Settings | Clear categories, search, existing controls and options | Quiet settings groups, selective dividers, contextual explanations, consistent switch and field alignment |
| Downloads | Title, file metadata, progress, recovery and file actions | Stop treating every status as a blue highlight; reduce card chrome, retain critical error reasons, use meaningful progress states |
| Sidebar | All destinations, service names, badges and controls | Optional icon rail, stable toggle, service picker, preserved navigation and state |
| Horizontal rows | Scrollable poster, trailer, cast and related-content rails | Add predictable previous/next controls, trackpad and keyboard navigation; retain native scrolling |

The problem is not that cards exist. It is that repeated fills, borders, saturated labels, chips, buttons and status marks compete with the primary content. Remove redundant visual boundaries, not meaningful information.

## 4. Objectives and non-goals

### Objectives

- Make content discovery and media details visually immersive, especially through artwork, depth and smooth composition.
- Support Classic and Glass in both light and dark appearances; System follows OS preference.
- Keep all current features, screen routes, actions, states, filters, provider relationships and user data available.
- Centralize all reusable visual decisions so another theme can be added without editing each screen.
- Reduce unnecessary blue, red, green and other saturated signals; retain color where it matters.
- Provide collapsible navigation and usable horizontal scrolling on desktop, trackpad, touch and keyboard.
- Make the appearance feel consistent from main screens to small popovers, menus, errors and secondary windows.
- Preserve startup performance, media playback, large-list responsiveness and accessibility.

### Non-goals

- No rewrite of the app shell, routing, player, extension runtime or service architecture solely to implement themes.
- No alternate React screen tree for each theme, no new component framework and no remote theme downloads or arbitrary CSS injection in this phase.
- No migration of search, extension, library, download or playback behavior into the theme system.
- No requirement to replicate Apple's proprietary optical effects, TV focus models or another brand's interface exactly.
- No use of permanent animation, animated background videos, moving gradients, blur on every row, decorative glows or theme-specific business logic.
- No hiding safety warnings, unavailable states or destructive consequences for aesthetic reasons.
- No mandatory OS-level desktop transparency, wallpaper access or unsupported platform hacks.

## 5. Appearance model and product terminology

Appearance and style must be independent axes. Light/Dark are not alternatives to Glass/Classic.

| Appearance | Classic style | Glass style |
|---|---|---|
| Light | Classic Light | Glass Light |
| Dark | Classic Dark (existing baseline) | Glass Dark |
| System | Classic follows OS | Glass follows OS |

Persist the user's choice, not only the resolved mode. If System is chosen and the OS switches appearance, keep the selected visual style and recompute semantic values. Explicit Light or Dark overrides OS appearance but never bypasses OS accessibility requirements.

### User-facing settings

- **Appearance:** System / Light / Dark.
- **Style:** Classic / Glass. Short descriptions: "Traditional desktop surfaces" and "Layered, immersive surfaces".
- **Transparency:** System / Reduced / Off. System uses supported OS preferences and app capability; Reduced lowers material effects; Off disables translucency and blur. Disabled or explained when irrelevant to Classic.
- **Motion:** System / Reduced (no option overrides a system reduced-motion requirement).
- **Sidebar:** Expanded / Compact / Auto. Auto is optional width-responsive behavior, not automatic hover expansion.
- Optional future customization: a curated accent palette or a content-led neutral tint. Do not require custom accents or a theme editor for initial release.

Recommended release default: preserve existing users' Classic Dark appearance and expanded navigation during migration. For new users, start with System + Classic until Glass passes all release gates. Glass can become a later new-install default through an explicit product decision. Users can preview and switch at any time; no onboarding interruption is required. A missing preference must not silently change the appearance of an existing installation.

## 6. Design direction: immersive, not ornamental

### 6.1 Three classes of working surfaces

| Class | Typical screens | Visual treatment in Glass |
|---|---|---|
| Media-led | Home, OTT catalogues, Show all, title details | Artwork or tonal canvas, open sections, poster-first cards, quiet navigation material |
| Operational | Downloads, Extensions, History, Library management, Settings | Near-opaque canvas, calm rows and grouped sections, clear table headers, restrained boundaries |
| Focused overlays | Menus, dialogs, popovers, inspectors, source chooser, player controls | A distinct readable material layer; stronger elevation only when necessary; background dimming according to task |

Do not add a user-facing screen-mode switch for this classification. Components choose a semantic surface appropriate to their purpose; the theme resolves its visual appearance.

### 6.2 Layer hierarchy

```
Layer 0  Window / app canvas             calm base tone
Layer 1  Optional media backdrop         selected artwork + static scrim
Layer 2  Primary content                 posters, text, data, playback
Layer 3  Navigation / contextual chrome  sidebar, navbar, sticky tools
Layer 4  Elevated surface                menus, inspector, popover
Layer 5  Modal / critical decision       focused surface + safe backdrop
```

This is a semantic hierarchy, not a fixed z-index assignment. Reuse existing portal and stacking contracts; audit player and native overlays before any z-index changes. One material boundary should correspond to one meaningful elevation. Do not put a blurred card inside a blurred container inside a blurred modal.

### 6.3 Classic style

Keep recognizable card surfaces, existing radii, layout density and familiar control contrast. Apply shared navigation improvements, semantic colors, accessibility fixes and reusable rail controls across both styles. Classic is not a frozen legacy fork: appearance-related usability improvements must reach it too. Maintain visual-regression baselines for existing dark screens, and build a proper Classic Light palette rather than inverting pixels.

### 6.4 Glass style

Use a full-width coherent canvas where content can flow naturally. Navigation and transient chrome can use subtle translucent surfaces, light edge highlights and depth. Main lists, text and long-form metadata use readable, mostly solid or lightly tinted backgrounds. Poster images remain sharp, undistorted and unchanged; a small lift or outline on focus is sufficient. Reserve cards for actual grouping, actionable objects, or visually distinct assets.

Glass must visibly differ from Classic even with blur disabled: calmer boundaries, coherent tonal layers, open content sections, clean typography and restrained elevations still communicate the style. Never rely on transparency alone to define it.

### 6.5 Artwork and background

- Reuse already available artwork; do not introduce network requests just to tint the interface.
- Use a single hero backdrop or static local neutral fallback, with a dark or light-mode-appropriate contrast layer and gradual transition into the canvas. Do not allow white text on light artwork without a verified scrim.
- Keep content-derived accents local to the hero/background. Do not recolor primary buttons, errors, focus rings, or other screens based on every poster.
- Do not sample live video frames, animate background blur, or create expensive per-poster blurred images. Avoid flashing when artwork loads late or fails.
- On Light Glass, artwork may retain a locally dark cinematic hero with explicit on-media text tokens. Outside that region, honor the user's light appearance.
- If Incognito or adult-content privacy requires concealment, background artwork, preview layers and transient surfaces must respect exactly the same privacy decision. A blur is not a privacy mechanism; use opaque concealment where required.

## 7. Centralized theme architecture

### 7.1 Principles

Reuse semantic CSS variables and the existing component library. The theme owns visual values, not data, feature visibility, operational permissions, selection or routing. Components reference a semantic role once, without branching on every theme ID.

```
Persisted appearance settings + OS accessibility + capability signals
                            |
                            v
                  Resolve appearance once
                            |
                            v
              Root theme attributes / CSS variables
                     |                  |
                     v                  v
           Shared UI primitives     Shell / media / data surfaces
                     |                  |
                     +---------+--------+
                               v
                      Existing screens

Optional: validated appearance snapshot -> main-process window material adapter
```

Suggested organization (adapt to existing source structure):

```
desktop/src/
  styles/
    theme/
      base.css                  # neutral scales and shared metrics
      semantic.css              # role definitions / compatibility aliases
      palettes.css              # light and dark semantic values
      styles.css                # classic/glass surface recipe overrides
      accessibility.css         # reduced motion/transparency, forced colors
    ui.css                      # existing primitives consume tokens
  theme/
    appearanceModel.ts          # validated preferences + resolution (pure)
    themeRegistry.ts            # finite built-in styles and defaults
    AppearanceProvider.tsx      # small state owner; use existing setting store
  components/ui/                # extend existing controls, avoid duplicates
  components/settings/          # appearance settings panel
```

This is a proposed minimal structure, not a mandatory file proliferation. If the current source can support it with fewer files, consolidate. Keep established CSS variable names as compatibility aliases during migration. Do not add a separate persisted theme database. Prefer the app's existing typed datastore/preload settings contract and a single app-level owner.

### 7.2 Theme resolution and persistence

Use a versioned preference object with validated finite IDs. For example:

```ts
type Appearance = 'system' | 'light' | 'dark';
type Style = 'classic' | 'glass';
type SidebarMode = 'expanded' | 'compact' | 'auto';
```

A stored preference identifies user intent; a resolved snapshot describes actual visual output. The resolved result includes palette, style, material tier, motion tier and high-contrast state. Keep sidebar preference as shell layout state, not a CSS theme dependency. Retain user intent when system accessibility or capability temporarily lowers the effective effects.

Apply the theme at the document root before first meaningful paint. Set `color-scheme` to the resolved light/dark value for native controls. Use a small, validated startup appearance snapshot so first launch and restored windows do not flash the wrong palette; follow existing preload and CSP rules rather than adding unsafe inline scripts or synchronous IPC. The authoritative settings owner reconciles the startup snapshot asynchronously.

Use root attributes such as `data-appearance`, `data-style`, `data-material` and `data-motion`. Portals and additional renderer documents must inherit or receive the same resolved snapshot. New theme registration changes only the registry, theme token values/recipes and the selection preview; adding a style must not require conditional code in every view.

### 7.3 Token layers

| Group | Examples of roles | Rule |
|---|---|---|
| Palette primitives | neutral ramp, accent ramp, success/warning/error ramp | Only central theme definitions choose raw colors |
| Surfaces | `--surface-base`, `--surface-sunken`, `--surface-raised`, `--surface-overlay`, `--surface-subtle`, `--surface-hover` | Extend existing variables, do not duplicate them |
| Content | `--text-primary`, `--text-secondary`, `--text-muted`, `--text-disabled`, `--text-on-accent`, `--text-on-media` | Meaningful secondary text remains readable |
| Boundaries | `--border-subtle`, `--border-default`, `--border-strong`, `--divider` | Separate by need, not by every component boundary |
| Actions | `--accent`, `--accent-hover`, `--accent-subtle`, `--focus-ring`, selected surface/text | Focus, selection and primary action distinct |
| Semantic state | `--status-success-fg/bg`, `--status-warning-fg/bg`, `--status-error-fg/bg`, `--status-info-fg/bg` | Never use brand accent to represent every status |
| Glass material | shell tint, overlay tint, opaque fallback, blur radius, edge highlight, shadow | Bound blur and transparency to approved surfaces |
| Media | hero scrim, poster-overlay tint, player-control background, media text | Local theme-safe role pairs; no global artwork palette mutation |
| Geometry | existing control heights/radii, spacing, density, sidebar width, rail gap | Stable layout metrics across palette and style where possible |
| Motion/elevation | existing durations/easing/shadows, overlay elevation, reduced-motion values | No animated filters or idle animations |

Names not already present are proposed. Map them to the existing tokens instead of duplicating equivalent roles. Keep the established text and spacing scales and control-size variants unless a measured usability problem warrants a change.

### 7.4 Illustrative starting material values

These are initial design hypotheses, not approved final colors. Validate contrast against composited backgrounds, not raw RGBA values.

| Role | Dark starting point | Light starting point |
|---|---|---|
| Canvas | `#101319` | `#F4F5F7` |
| Primary content | `#F1F3F7` | `#1D2430` |
| Secondary content | `#B2BBC8` | `#465264` |
| Muted meaningful text | `#939EAF` | `#586579` |
| Solid raised surface | `#1B202A` | `#FFFFFF` |
| Accent candidate | `#76A9FF` (text role) | `#285DB8` (text role) |
| Glass shell | neutral base at about 82-94% opacity | neutral base at about 82-94% opacity |
| Elevated glass | near-opaque 92-98% tint | near-opaque 92-98% tint |
| Material blur | 12-20px where permitted | 12-20px where permitted |

Primary button fill and foreground require their own verified token pair; do not assume text-accent values work as a fill. Reduced material uses smaller or zero blur and stronger tint. Opaque fallback uses a fully solid equivalent. Use subtle borders/edge highlights and shadows only where a layer needs separation. Avoid bright glows and gradients on ordinary controls.

### 7.5 CSS implementation contract

Use existing shared controls and role classes. A material recipe can be implemented as a centrally owned CSS class, with an opaque base and a guarded enhancement:

```css
.material-shell {
  background: var(--shell-solid);
  border-color: var(--border-subtle);
}

@supports (backdrop-filter: blur(1px)) {
  [data-style="glass"][data-material="full"] .material-shell {
    background: var(--shell-tint);
    backdrop-filter: blur(var(--shell-blur));
  }
}
```

The above is illustrative only. Accessibility overrides must win, and portals must resolve the same tokens. Apply material at shared containers, not every individual component. CSS `backdrop-filter` affects content behind an element within the app; it does not by itself provide desktop wallpaper translucency. Do not use parent `opacity` to make a panel translucent because this also fades text and controls.

### 7.6 Optional native window materials

The app's Glass look must work entirely inside an opaque Electron window. OS-backed material is an optional enhancement, not a release dependency.

| Platform | Optional integration | Fallback |
|---|---|---|
| Windows | Capability-gated `BrowserWindow.setBackgroundMaterial` using a supported long-lived backdrop such as Mica | Renderer-only Glass in a normal opaque window |
| macOS | Capability-gated `BrowserWindow.setVibrancy` on an appropriate window surface | Renderer-only Glass |
| Linux | No promised native backdrop; compositor differences are expected | Renderer-only Glass |

Electron's `nativeTheme` supplies system appearance and accessibility signals, including reduced transparency where supported by the installed version. Verify all proposed APIs against the project's pinned Electron version and target OS builds. Do not change native window styles, window transparency or title-bar behavior blindly. A compositor effect may be hidden by an opaque renderer and must be validated end-to-end. Never make the whole window transparent simply to force a blur effect. Do not introduce desktop capture, wallpaper reading or new permissions.

Main-process code owns native window integration. If required, expose only a narrowly typed, validated settings operation through the existing IPC contract and a change notification; no generic nativeTheme access, no arbitrary CSS/HTML or OS commands from renderer. Do not affect external player windows or the embedded mpv surface unless a separately tested platform-specific integration warrants it. Switching styles must safely revert native material if previously applied. Unsupported/failed effects fall back silently to the intended readable style, with optional diagnostics in Help & repair.

Reference checked for this proposal: Electron official BrowserWindow and nativeTheme API documentation, December 16, 2026. The full native effect has not been tested in CS3.

## 8. Attention, typography, color and component rules

### 8.1 Attention budget

The title, artwork, result, progress or currently relevant decision is the primary focal point. Each local task area normally has one prominent action. Keep related secondary actions quiet but visible when frequently used. A blocking warning may legitimately take precedence over the main action.

Do not use a saturated badge, filled button or outlined chip just to give a value identity. A status can be communicated with readable text, one icon, or placement. Use color plus meaning, never color alone.

| Element | Resting treatment | When emphasis is justified |
|---|---|---|
| Media type | Plain text near year or section heading; omit redundant type if context is unambiguous | Mixed result where type matters |
| Catalogue origin | Quiet text, origin column or existing details/hover information | Source identity materially affects action or choice |
| Bookmark | Small icon on selected media, accessible label | Active selection or explicit saved state |
| Continue watching | Progress line and short resume cue | Resume is primary action |
| Quality/language/version | Plain metadata separated by dots or columns | Filter selected, unusual condition, important compatibility |
| Selected filter | Soft accent surface, clear text, selected semantics | Always distinguish from unselected; not just a color change |
| Normal completion | Quiet text and optional check icon | Recently completed user action or meaningful batch summary |
| Warning | Compact readable label and recovery action | Needs attention or action |
| Error | Visible cause and relevant retry/recovery action | Blocking or actionable failure; detailed diagnostics on demand |
| Destructive action | Neutral secondary affordance or danger text | Confirmed destructive action or irreversible consequence |
| Brand colors / rating sources | Small recognizable mark, normal contrast | Only brand identity; no full-width colored boxes |

Preserve exact underlying states. A completed download with a missing file is not ready to play. Catalogue metadata is not a confirmed playable source. A disabled source is not a failed source. Unknown data must not be shown as zero or successful. Quiet presentation must not conceal these differences.

### 8.2 Typography and spacing

- Retain the app's bundled font and platform-compatible fallbacks; do not fetch web fonts at runtime.
- Keep body and metadata legible at normal and scaled Windows DPI; do not achieve minimalism by making text tiny or low-contrast.
- Use weight and spacing first, then a separator, then a container if necessary. Align numerical values, dates, progress and labels consistently.
- Use restrained larger typography for media heroes; operational pages remain compact. Preserve text zoom, localization and long title wrapping/truncation with full accessible names.
- Use existing spacing rhythm and consistent gutters; adaptive content widths are preferable to oversized empty sections on wide windows.

### 8.3 Shared primitives to evolve

| Primitive | Required behavior / visual contract |
|---|---|
| Button / icon button | Existing variants and sizes; quiet secondary chrome, strong primary, accessible icon names, stable hover/focus/pressed/loading/disabled states |
| Card / poster | Keep hit target, aspect ratio, lazy image loading, keyboard focus and context actions; Glass allows borderless poster + text; data cards remain solid when useful |
| Section / row | Semantic grouping, headings, optional divider; no mandatory outline around every section |
| Chip / badge | Neutral default, selected state distinguishable; semantic tone only if needed; preserve actionable labels |
| Input / select / search | Legible background, placeholder distinct from value, validation near field, native controls themed through color-scheme |
| Switch / checkbox / radio | Clear checked/unchecked/mixed and inherited states; no color-only indication; preserve labels and keyboard behavior |
| Menu / popover | Elevated, near-opaque material, keyboard movement and Escape, correct clipping/placement and focus restoration |
| Dialog / inspector | Consistent depth; confirmation remains modal when appropriate; inspection stays nonmodal when possible |
| Progress / status | Semantic roles; indeterminate state honest; no misleading full bar; retry and errors remain visible |
| Tooltip / toast | Short, readable, accessible; critical information never available only here |
| Skeleton / empty state | Theme-aware, stable geometry, neutral low-cost placeholder; no endless shimmer in reduced motion |
| Selection toolbar | Only when selection is active; clear count/scope and actions, no excessive saturated buttons |
| Scrollbar / rail arrows | Platform-consistent, accessible; do not hide all ways of discovering overflow |

Avoid creating a new component library or a separate GlassButton, GlassCard, GlassMenu, etc. Reuse variants and semantic roles. Only introduce a shared primitive if existing repeated behavior justifies it (e.g. horizontal rail).


The PRD you have drafted is **exceptional**. It is structurally sound, highly detailed, and already operates at an enterprise-grade engineering level. You have successfully avoided the common pitfalls of UI redesigns (such as breaking state management, ignoring accessibility, or creating parallel component trees). Your focus on semantic tokens, progressive disclosure, and performance budgets is exactly how top-tier software is built.

However, to elevate this from a "very good modern web app" to a **"phenomenal, native-feeling premium desktop application"** (specifically capturing the magic of modern Windows 11 Fluent Design and macOS Sonoma/Sequoia aesthetics), there is a missing layer: **Material Physics, Luminance, and Micro-interactions.**

Modern "Glass" UI is not just about CSS `backdrop-filter: blur()`. It is about how light interacts with layers, how elevation is perceived without heavy drop shadows, and how the interface responds to the user's physical input. 

Below are the **Addendums** you should append to your PRD to bridge the gap between "translucent web UI" and "premium native desktop application."

---

### 📥 Add these sections to your PRD (Insert after Section 7 or 8)

#### Addendum A: The Fluent Material & Compositor Strategy
To achieve a true "Modern Glass" feel, the application must adopt a three-tier material system inspired by the Windows Fluent Design System. CSS blur alone is insufficient and performant-heavy if overused.

1. **Base Layer (Mica / App Canvas):** 
   - **Behavior:** The foundational app background. It should feel like it is "painted" onto the OS wallpaper. 
   - **Implementation:** Use Electron’s native `BrowserWindow.setBackgroundMaterial('mica')` (Windows 11) or `vibrancy` (macOS). If unsupported, fall back to a solid, deeply calibrated dark/light gray (`#1C1C1E` / `#F3F3F3`). *Never use a blurred image for the base app canvas.*
2. **Transient Layer (Acrylic / Flyouts):**
   - **Behavior:** Used strictly for menus, context popovers, dropdowns, and the compact sidebar. It separates from the base layer via blur and tint.
   - **Implementation:** `backdrop-filter: blur(20px) saturate(1.25)`. 
   - **The Secret Sauce (Noise):** Acrylic *must* include a 1-2% opacity monochrome noise texture (via SVG or CSS pseudo-element) to prevent color banding and give the glass a physical, "frosted" tactile feel.
3. **Smoke (Modal Backdrop):**
   - **Behavior:** When a modal or inspector opens, the rest of the app doesn't just get a black overlay; it gets "Smoke".
   - **Implementation:** A subtle dark tint (`rgba(0,0,0,0.3)`) combined with a mild blur (`blur(4px)`) on the underlying app canvas to push it visually backward and force focus to the elevated modal.

#### Addendum B: Luminance-Based Elevation (Shadowless Depth)
Enterprise applications often rely on heavy CSS `box-shadow` to show depth. In modern Dark Mode, shadows look muddy and dirty. Premium UI uses **Luminance (Lightness)** to indicate Z-axis elevation. The higher the element, the lighter it is.

* **Elevation 0 (Base Canvas):** Darkest (e.g., `#181818` in Dark Mode).
* **Elevation 1 (Cards, Rows, Sidebar):** Lighter (e.g., `#242424`).
* **Elevation 2 (Flyouts, Menus, Modals):** Lightest (e.g., `#2C2C2C`).
* **The Edge Highlight (Crucial):** To make glass look real, apply a 1px inner border to elevated surfaces. 
  - Top/Left border: `rgba(255, 255, 255, 0.08)` (simulates ambient light catching the edge).
  - Bottom/Right border: `rgba(0, 0, 0, 0.20)` (simulates self-shadowing).

#### Addendum C: Micro-Interactions & Spring Physics
A premium app feels alive. Linear animations (`ease-in-out`) feel robotic. The UI must use spring physics and connected animations.

1. **Hover Spotlight (Ambient Lighting):** 
   - When a user hovers over a media card or nav item, a subtle radial gradient (spotlight) follows their cursor within the boundaries of the card. This creates a sense of "illuminating" the content.
2. **Press & Release (Tactile Feedback):**
   - On `mousedown`, cards and buttons should scale down to `0.98` using a fast cubic-bezier curve (e.g., `cubic-bezier(0.1, 0.9, 0.2, 1)`). On `mouseup`, they spring back to `1.0`. This mimics physical button presses.
3. **Connected Animations (Shared Element Transitions):**
   - When clicking a movie poster on the Home grid, the poster should not fade out while the Details page fades in. The poster must geometrically expand and translate into the Hero Backdrop of the Details page (utilizing the CSS View Transitions API or Framer Motion layout animations).
4. **Rail Snapping:**
   - Horizontal rails should use CSS `scroll-snap-type: x proximity;` so that scrolling naturally settles on a poster rather than cutting it off in the middle.

#### Addendum D: Modern Geometry & Optical Typography
To match modern OS aesthetics, the geometry and typography must adhere to strict optical rules.

1. **The 8px / 4px Rule:**
   - **8px Radius:** Used for major containers, windows, modals, and media cards.
   - **4px Radius:** Used for inner elements (buttons, input fields, chips, badges, small thumbnails).
   - *Never mix these. A 4px button inside an 8px card creates visual harmony.*
2. **Typography Stack:**
   - Prioritize variable fonts that support optical sizing. 
   - Stack: `"Segoe UI Variable", "Inter", system-ui, -apple-system, sans-serif`.
   - Use **Display** optical size for Hero Titles (tighter tracking, larger weight).
   - Use **Text** optical size for metadata and body (wider tracking for readability at small sizes).
3. **Density & Padding:**
   - Adhere strictly to an 8px baseline grid. All margins and paddings must be multiples of 4 (e.g., 8px, 12px, 16px, 24px). 

#### Addendum E: Premium Input & Scrollbar Contracts
Standard HTML inputs and scrollbars immediately break the illusion of a premium desktop app.

1. **Windows 11 Style Scrollbars:**
   - Hide default browser scrollbars. Implement custom scrollbars that are 4px wide, transparent by default, and expand to 8px with a rounded "pill" shape (`rgba(255,255,255,0.2)`) only when the user hovers near the edge or actively scrolls.
2. **Input Fields:**
   - Remove heavy borders. Use a subtle background tint (`rgba(255,255,255,0.04)`) with a bottom-border only.
   - **Focus State:** On focus, animate a 2px accent-colored line expanding from the center of the bottom border outward.
3. **Toggles / Switches:**
   - Do not use standard checkboxes for settings. Use the Fluent Toggle: A pill-shaped track with a circular knob. When turned "On", the knob should slightly stretch (oval) during the transition animation before settling into a perfect circle.

## 9. Adaptive application shell and collapsible sidebar

### 9.1 Sidebar contract

The sidebar becomes a user-controlled navigation surface, not a permanent fixed-width tax on the main content. Expanded mode retains icons, text labels, streaming-service names and activity indicators. Compact mode uses a narrow icon rail without removing any destination. Auto mode, if shipped, selects an effective layout according to available window width without overwriting the user's chosen preference.

| Property | Expanded | Compact |
|---|---|---|
| Proposed width | 224-248 CSS px (preserve current width if needed) | 60-68 CSS px |
| Main destinations | Icon + label | Icon + accessible label + tooltip |
| Selected destination | Quiet surface and text emphasis | Same state, with clear indicator |
| Streaming services | Existing ordered list and management controls | Recognizable pinned service icons or initial marks + all-services entry |
| Job/download counts | Compact count near destination | Small count or activity indicator with accessible full count |
| Sandbox status | Existing status and meaning | Compact shield/status affordance; explanation on focus/click |
| Collapse/expand | Persistent, labeled via tooltip | Persistent, same position relative to shell |

Widths are proposals for validation, not hardcoded independent of text scaling. Do not identify unknown provider platforms using only a colored dot. Provide distinctive existing icons or stable letter marks with names; if many cannot fit, an All services popover offers the complete list, search, pin/reorder and management. Do not change the actual provider or OTT visibility settings when changing sidebar layout.

### 9.2 Text-only wireframe: expanded shell

```
+----------------------+-------------------------------------------------------+
| CloudStream      [<] | [ Search titles, people or paste a link       ][Go]   |
| DESKTOP              |                         [All sources v] [Private] [P]|
|                      +-------------------------------------------------------+
| [H] Home             |                                                       |
| [S] Search           |              MAIN WORK SURFACE                        |
| [L] Library          |                                                       |
| [R] History          |              artwork, results or operational data    |
| [D] Downloads     2  |                                                       |
| [E] Extensions    4 |                                                       |
| [G] Settings        |                                                       |
|                      |                                                       |
| STREAMING       [..] |                                                       |
| Netflix              |                                                       |
| Prime Video          |                                                       |
| Disney+              |                                                       |
| [All services]       |                                                       |
|                      |                                                       |
| [shield] Sandboxed   |                                                       |
+----------------------+-------------------------------------------------------+
```

### 9.3 Text-only wireframe: compact shell

```
+------+-----------------------------------------------------------------------+
| [CS] | [ Search titles, people or paste a link                 ][Go]         |
| [>]  |                                  [All sources v] [Private] [Profile] |
|      +-----------------------------------------------------------------------+
| [H]  |                                                                       |
| [S]  |                    MORE AVAILABLE CONTENT WIDTH                       |
| [L]  |                                                                       |
| [R]  |       Additional poster column or more readable operational list      |
| [D]2 |                                                                       |
| [E]4 |                                                                       |
| [G]  |                                                                       |
| ---- |                                                                       |
| [N]  |                                                                       |
| [P]  |                                                                       |
| [D+] |                                                                       |
| [...]|                                                                       |
|      |                                                                       |
| [sh] |                                                                       |
+------+-----------------------------------------------------------------------+
```

The diagrams use text identifiers in place of existing icons. Preserve every global navbar action, including developer tools when applicable, search controls and profile selection. No existing item is removed by a compact mockup.

### 9.4 Sidebar interactions

- One click toggles between expanded and compact. The toggle remains discoverable in both states and is not hidden until hover. A menu/shortcut may offer the same action; choose a shortcut only after checking conflicts with current playback, search and OS accelerators.
- Collapsing does not navigate, reset tab stacks, discard selections, close a running player, change current source scope, or affect any jobs. Retain focused destination or move focus to the toggle if necessary.
- Keep per-tab scroll and navigation state. When a grid reflows, restore a meaningful visible-item anchor instead of jumping to top; preserve row-level focus after reflow.
- Tooltips open on hover and keyboard focus, close predictably and identify full service names and activity counts. Right-click/menu actions remain available; touch users get a visible or directly reachable equivalent.
- Auto mode uses measured window content width with hysteresis (initial thresholds: collapse below 1080px, expand above 1200px; validate at supported scaling). No rapid toggling around a threshold. Explicit mode takes precedence; extremely narrow windows may use an accessible overlay navigation rather than making the working content unusable.
- Compact mode does not expand on pointer hover by default. Hover expansion causes unexpected layout changes and hides content. Users can choose explicit expansion.
- Only one sidebar scroll container; bottom status and collapse controls remain reachable without interfering with keyboard navigation. Pinned services retain existing order and profile scope.
- Persist the choice across restarts using the same settings architecture; do not confuse appearance preferences with media source profiles.

### 9.5 Navbar and layout

Use a coherent navigation material instead of boxing every element as an independent card. Keep the global media search dominant; source scope, privacy and profile remain immediately recognizable and accessible. Icon-only mode is allowed only for familiar controls with visible current state and accessible names. Incognito and source scope are important context and must not become ambiguous at small widths. The search field should grow with available space while respecting minimum widths of actionable controls.

On smaller windows, use a deliberate reflow with existing advanced tools in a named menu only if necessary. Do not permit the navbar to create horizontal page overflow. Preserve browser-window caption buttons, draggable regions, window resizing, system menu and platform shortcuts. Never set a drag region over inputs, buttons or rail arrows.

## 10. Horizontal content navigation

This is an application-wide usability requirement, independent of style. Every genuinely horizontally overflowing content rail must have a reliable navigation affordance, not only a thin scrollbar or hidden trackpad gesture.

### 10.1 Shared rail behavior

Audit existing horizontal scrolling before creating a component. Reuse/extend a shared rail if present, otherwise introduce one `HorizontalRail` (name proposed) with a small measurement/scroll controller and existing Button primitives. Use it for Home rows, Continue watching, OTT catalogues, cast and crew, trailers, related titles, franchises and other applicable horizontal lists. Do not convert grid pages or normal vertically scrolling lists into carousels. For overflowed tab/filter strips, use equivalent small previous/next controls or appropriate wrapping; preserve native accessibility semantics.

```
Trending now                                        [<] [>] [Show all]
+---------------------------------------------------------------------+
| [Poster 1] [Poster 2] [Poster 3] [Poster 4] [Poster 5] [Poster ...] |
|  Title      Title      Title      Title      Title                  |
+---------------------------------------------------------------------+
             native horizontal scrolling remains available

At start: previous unavailable; next available.
In middle: both available.
At end: previous available; next unavailable (or Load more if applicable).
Fits without overflow: no previous/next controls needed.
```

Provide one consistent placement, preferably section header beside Show all for artwork rails. Where a heading is absent or far from the content, use reserved inline edge controls. Do not put both duplicate arrow sets on every rail. On artwork-led wide rails, optional edge fades communicate overflow, but they must not cover title text or block clicks. Use a stable layout slot so arrows appearing or disappearing do not move neighboring controls.

### 10.2 Input and scroll mechanics

| Input | Behavior |
|---|---|
| Click previous/next | Move approximately one visible page, leaving one item of context where feasible; align to nearby item boundary |
| Trackpad | Native horizontal scrolling, momentum and direction retained |
| Shift + wheel | Native platform behavior or scoped fallback only when needed; never trap vertical page scrolling |
| Touch | Native pan, including vertical gesture handoff |
| Mouse drag | Optional grab-to-scroll for media rails, not text or interactive controls; threshold distinguishes click from drag |
| Keyboard Tab | Reach arrows and cards in predictable order; focusing an offscreen item scrolls it into view |
| Keyboard arrow keys | Use only within an explicitly designed rail navigation context; do not override normal inputs or existing player shortcuts |
| Reduced motion | Instant or minimal scroll movement; no forced animation |

Use native overflow and `scrollBy`/equivalent rather than custom transform-based carousels. Calculate step from actual viewport width and item geometry, not a fixed pixel count. Detect overflow with a small rounding tolerance and normalize logical start/end for right-to-left layouts. Update arrow availability on scroll, ResizeObserver, data changes, font scaling and lazy image/layout changes; coalesce measurements with animation frames, clean up listeners and avoid render loops. Handle quick repeated clicks without creating an unbounded scroll animation queue. Do not use mandatory scroll snap if it breaks free scrolling or keyboard focus; prefer proximity snap only where proven helpful.

For mouse drag, avoid capturing pointers on nested buttons, links, selectable text and form controls. Start only after a threshold and suppress the trailing click only if a drag really happened. Handle pointer cancellation and release; do not trigger playback when the user intended to scroll. Do not block right-click or context menus. A plain click must continue opening the card. Horizontal drag is optional; arrow buttons and native scrolling are mandatory.

### 10.3 Loading and end states

- Existing paginated rails retain pagination and Show all. If more remote items may be fetched, do not label the loaded edge as the absolute end. Provide the existing load-more behavior or an explicit Load more action with loading/retry state; avoid multiple requests from repeated arrows.
- The left/right arrows operate on the local viewport; they must not silently change categories, search scope or provider. No infinite looping or cloning poster elements.
- Preserve current rail position when opening details and going back, switching style, toggling sidebar or changing window size. On intentional category/filter changes, follow existing semantics for resetting the rail.
- If a virtualized rail is used, calculate availability against its actual scrollable extent, not the count of mounted DOM nodes. Keep a focused item mounted or restore focus when necessary.
- Expose accessible names such as "Next in Trending now" and "Previous in Cast". Avoid announcing a count on every scroll event. Disabled arrows must be visually identifiable and must not steal focus unexpectedly when the edge is reached.

### 10.4 Acceptance examples

- 3 cards fit entirely: no redundant arrows; no false overflow.
- 20 cards: Next moves one viewport, Previous returns naturally; keyboard and trackpad still work.
- Last page partially filled: next state resolves correctly without blank space or clipping.
- A sidebar collapse changes the viewport: both arrow states recalculate, visible content anchor remains stable.
- Data arrives progressively: cards append without resetting the user to the start.
- Clicking Play or bookmark on a card does not scroll or drag; dragging does not activate the card.

## 11. Screen-by-screen redesign requirements

The following are representative text wireframes, not final pixel layouts. Existing features remain available in every style. Where an action is not drawn, the current control or its equivalent must remain in the implementation; do not treat a wireframe as permission to remove it.

### 11.1 Home and discovery

Primary object: media artwork and the next title to watch. Retain hero, content categories, catalogue/row selection, Continue watching, all configured rows, pagination and empty states.

```
Home                                      [Catalogue v] [Customize rows]

                     [ full-width selected artwork ]
   Featured title
   Year / Type / relevant context
   Short description
   [Watch now] [Details]                    [existing hero navigation]

All   Movies   Series   Anime   ...

Continue watching                                    [<] [>] [Show all]
 [poster]     [poster]     [poster]     [poster]     [poster]
  Title        Title        Title        Title        Title
  ===---       =====-       ==----       ====--       =-----

Trending now                                         [<] [>] [Show all]
 [poster]     [poster]     [poster]     [poster]     [poster]
  Title        Title        Title        Title        Title
  2026         2025         2026         1990         2024
```

Glass: let artwork flow into a calm background; avoid a thick separate border/footer around every poster. Keep the card hit area, title, year, bookmark/continue state and actionable source availability. If context establishes type, omit duplicate visual type labels; mixed results retain meaningful type. Selection mode still exposes clear selection marks. Classic keeps framed cards. Both use shared rail controls. Avoid hover zoom that overlaps adjacent titles, clips focus or shifts layout.

### 11.2 Show all, Search, people and catalogue results

```
[Back] Trending now                                          49 titles
       Most watched across the catalogue this week

[poster]       [poster]       [poster]       [poster]       [poster]
Title          Title          Title          Title          Title
Year           Year           Year           Year           Year

[poster]       [poster]       [poster]       [poster]       [poster]
...
```

```
Search results for "title"                  7 of 15 checked [Cancel]
All   Movies   Series   Anime           [Sources v] [Save results] ...

[poster]      [poster]      [poster]      [poster]
 Title         Title         Title         Title
 Year          Year          Year          Year
               Not available from prior search [where applicable]

[Show results hidden by the current filter]    [Search all sources]
```

Keep progressive result arrival, cancellation, strict scope, saved searches, people/trailer results and hidden-result recovery. Use a slim progress row and aggregate failures with an actionable detail view. Do not confuse catalogue matches with verified sources. Preserve the virtual grid's measured geometry and stable keys. The project design-system notes specifically mention `POSTER_INFO_HEIGHT = 72` in `searchVirtualGrid.ts`; check the current implementation before altering card text height or layout. Avoid applying a new borderless poster treatment by simply hiding metadata needed by search decisions. Recalculate columns on sidebar/viewport changes without throwing away loaded data.

### 11.3 Title details and media hero

```
[Back]     Trailers   Reviews   Cast   About   Behind the scenes   [...]

[Poster]       The Odyssey                   [artwork in the background]
[      ]       2026 / 2 h 53 min / Movie / 8.4
[      ]       [Resume - 172 min left] [Trailer] [Save] [Download] [...]
[      ]       303 sources ready [Choose sources]
[      ]       Short synopsis, with full description available.
               Action / Adventure / Fantasy
               IMDb 8.4   RT 94%   Metacritic 88   TMDB 8.0

Trailers & videos                                    [<] [>] [See all]
 [video]       [video]       [video]

Seasons / Episodes (when applicable)         existing controls
Cast & crew                                          [<] [>] [See all]
Related titles                                       [<] [>] [See all]
```

The poster and title are the visual anchors. Retain Play/Resume, Trailer, search title, library/bookmark actions, download, share, choose/refresh/find more sources, existing developer options and episode/season workflows. Keep current user-facing source readiness truthful and directly actionable; a count from a catalogue or cached candidates must not be promoted to a verified-playable statement. Reduce competing filled circular actions and oversized count badges using existing secondary/ambient buttons. Common actions remain directly accessible; only genuine secondary actions belong in More. Ratings remain source-distinguished but do not each require a bright outlined pill. Keep ratings detail, vote counts, synopsis variants and provenance available without making them dominate. The existing anchor/section navigation continues to operate and retain scroll behavior. Avoid obscuring poster controls or injecting decorative artwork into every section.

### 11.4 About, credits and long-form metadata

```
About

Released       17 July 2026          Runtime       2 h 53 min
Rated          US: R                 Language      English
Country        United Kingdom, United States, Canada
Budget         $250M

Production
Director       Christopher Nolan
Writer         Christopher Nolan, Homer
Producer       Emma Thomas
Composer       Ludwig Goransson
...
Studio         Universal Pictures, Syncopy Inc.
```

Use an aligned responsive definition list or logical groups instead of two nearly full-width outlined rectangles where space does not communicate meaning. Keep data values and labels readable; long values wrap. Credits remain navigable. Missing or conflicting data retains existing explanation and source selection. Ratings already shown in the hero need not be duplicated as oversized tiles; retain full rating detail and existing actions where appropriate. Reviews, behind-the-scenes and descriptions use open typography and readable line length rather than decorative cards.

### 11.5 OTT and streaming-service catalogues

Preserve provider-specific rows, streaming-service selection, source visibility and setup suggestions. Give a service heading and optional restrained local brand identifier, not a full application recolor. Use the same media rail behavior. Keep error states and setup controls visible when a service is unavailable, and maintain the distinction between a service's catalogue and playable source availability. Do not imply official service integration if not established. Sidebar collapse does not alter pinned services or any eligibility rules.

### 11.6 Library, saved items and History

```
Library                                 [Find] [Select] [...]
Watching   Saved   Searches                       [Sort v] [View v]

[poster]        [poster]        [poster]
Title           Title           Title
Progress        Saved           Continue

History                                 [Find] [Export] [...]
All   Played   Failed   Downloaded                         [Sort v]
Today
 Title / episode        Source           Played      12:40  [...]
 Title                  Source           Failed      10:20  [Retry]
```

Use artwork for discovery-oriented saved titles and compact rows for history or source management. Preserve buckets, saved searches, saved page/played-source provenance, resume, filters, export, remove, multi-select and copy. In selection mode, use shared selection marks and clear visible counts. Do not move destructive actions to an inaccessible hover-only surface. Privacy and history semantics are unchanged.

### 11.7 Downloads

```
Downloads                         [Find] [Resume all] [...]
78 items / 1 completed / 45 failed       12.67 GB of 161.54 GB
All 78   Paused 24   Failed 45   Completed 1         [Newest first v]

[art] Hanuman Ansh                                    Completed [Play]
      1080p / WEBRip / source / 2.77 GB                 [Folder] [...]
      ==================================================== 100%

[art] Chumbak - S1E16                                     Failed [Retry]
      1080p / WEB-DL / source / 1.30 GB                       [...]
      Restored before completion. Download again to fetch it.
      ---------------------------------------------------- 0%

[art] Bickford Shmeckler's Cool Ideas          File unavailable [...]
      714p / source / 813 MB
      Reconnect the drive or locate the file to play it again.

[v] Chumbak / Season 1                    0 of 3 episodes [Resume] [...]
    Episode 4                  Failed                     [Retry] [...]
```

Use restrained row groups and clear separation. Show progress only where meaningful: active, paused or incomplete tasks retain progress; completed tasks may use a quiet full indicator or completion label, preserving exact size/count information. Missing file is a warning state, not a successful playable item, even if download bytes are complete. Active transfer uses brand accent; failure uses semantic error treatment; ordinary completion is not another blue badge. Keep meaningful speed, ETA, sizes, pause/resume, retry, delete, show folder, copy diagnostics, bulk actions, grouping, sorting and status filters. Do not change downloader, verified-resume or retry mechanics. Avoid blur per task, especially during frequent progress updates. Grouped children retain correct selection and action scopes.

### 11.8 Extensions and source management

The prior Extensions Workspace 2.0 specification remains the authority for interaction requirements, persistent exclusions, automation and unified inventory. The theme phase must not replace its design with decorative cards or reverse its navigation improvements.

```
Extensions             64 repositories / 1008 providers    [Add repo] [...]
All   Installed   Available   Updates   Built-in Sources       [Activity]
[Search repositories, extensions and providers]           [Filters]
Category and content facets (existing)

Name                         Installed       Effective state      Actions
> Repository A               46 / 47         On                  [...]
  Extension A                Installed       Off                 [...]
  > Provider A                               Disabled by parent  [...]
> Repository B               Not installed   Available           [Install]
```

Keep filters, sorting, tree/group modes, scoped installation, exclusions, enablement, update/ignore/retry states, background jobs, provenance, automation, nonmodal inspector and native sources. Use near-opaque rows and a selective elevation for the inspector and menus. Preserve adult gating, trust review, effective state and important warnings. No blur per provider or extension. Existing errors remain accessible through technical detail and copy diagnostics, with concise primary-row explanation. The theme is never allowed to alter automation, eligibility or installed state.

### 11.9 Settings, setup and support

```
Settings                         Changes save automatically (if current behavior)
[Find a setting]
General                         Appearance
Appearance                      Color appearance    [System v]
Playback                        Visual style        [Classic] [Glass]
Subtitles                       [ compact illustrative preview ]
Downloads                       Transparency        [System v]
Sources                         Motion              [System v]
Privacy & safety                Sidebar             [Expanded v]
Storage & backup                [Reset appearance only]
Help & repair
Keyboard shortcuts              Other categories retain their existing controls.
About
```

Add Appearance as a discoverable category or a clear subsection of General with a direct search result; choose one based on existing navigation model. Do not duplicate settings. Reuse setting row and shared fields. Where groups have many fields, keep aligned controls, meaningful labels, concise help, focus states and separations. Remove extra outlined rectangles only where grouping remains obvious. Preserve all settings, advanced/developer levels, regional controls, catalogue comparison, provider ranking, backup, privacy, diagnostics, setup and licensing. Do not obscure sponsor/support affordances if present; retain dismiss behavior. Appearance preview should be compact and illustrative, not a second settings UI or separate renderer instance.

### 11.10 Playback, source chooser and mini/floating player

```
[Back] Title / Episode                        [existing status / player actions]

                         VIDEO (unchanged)

                 [only active contextual overlays]

===================== playback timeline ========================
[Prev] [Play/Pause] [Next] [Volume]  12:03 / 1:42:10
[Audio] [Subtitles] [Episodes] [Sources] [Download] [...] [Fullscreen]
```

Keep video as the sole focal point. Use a dedicated readable gradient/near-opaque control scrim; do not tint, blur or otherwise process the actual video. Do not blur a native mpv surface or assume renderer backdrop filters can sample it. Preserve auto-hide, hover/focus reveal, keyboard transport, audio/subtitle selection, source selection, retry/fallback, playback diagnostics, privacy overlay, fullscreen and minimization. Preserve mini/floating player resize, drag behavior, window pinning and content navigation while playback continues. Theme changes must not remount the player, restart playback, interrupt audio, change tracks, reset progress or switch engines. Secondary windows and native player control overlays need explicit theme-safe treatment and platform tests. Native video overlay z-order must remain stable.

Source chooser and related dialogs retain filtering, quality, source metadata, language, direct/torrent distinctions, export, download, play and relevant provenance. Prefer an opaque readable table with a selectively elevated dialog surface, not a transparent data grid over moving video.

### 11.11 Remaining surfaces and edge states

| Surface | Required treatment |
|---|---|
| Global search suggestions | Readable near-opaque overlay, match emphasis, keyboard list semantics, loading/error/empty retained |
| Torrent view / file chooser | Dense tables, file tree selection, progress and actions; no per-row blur |
| First run, region selection, component/runtime setup | One clear primary action; honest prerequisites, progress, cancel/retry and accessibility |
| Profile menu and dialog | Stable profile identity, selection and operations; same appearance unless explicitly designed as per-profile later |
| Adult prompt and Incognito | Preserve gate, prompt semantics, masking and explicit session state; never depend on glass transparency |
| Error boundaries, offline notices | Clear text and recovery; solid background; no decorative error treatment |
| Native menus, file dialogs, window chrome | Respect system theme where supported; never replace native accessibility or functionality |
| Debug tools, inspector, diagnostics | Readable monospace where needed, copy/export, long error wrap, preserve developer controls |
| Notifications, tooltips, context menus | Same semantic colors, correct overlay stacking and focus, enough opacity |
| Empty, loading, partial, stale and unavailable states | Distinct truthful state and next action; no false success |

Implementation must build an exhaustive inventory from the actual app router and reachable components, including conditional states not captured in screenshots. A theme is not complete just because Home and Details look good.

## 12. Appearance settings user workflows

### 12.1 Switch appearance or style

```
Settings > Appearance
        |
        +-- Color: System / Light / Dark
        +-- Style: Classic / Glass
        |
        v
Resolve palette, material and accessibility constraints
        |
        v
Apply in place to all open surfaces + persist preference
        |
        v
Continue current task without reload or navigation reset
```

Every appearance option has a clear selected state. A small preview may show the effect on a media card, a settings row and a navigation surface, but do not require the user to open a modal to apply a theme. The change is immediately visible and saved; if persistence fails, report it at the setting and either restore the last saved choice or offer retry. No misleading "saved" toast. The user can reverse any change directly. An optional quick entry in the existing global menu can open Appearance settings, but do not add permanent theme buttons to the navbar.

### 12.2 OS or capability change

```
System light/dark or accessibility change
        |
        v
Is appearance set to System? -- No --> keep chosen Light/Dark
        | Yes                              |
        v                                  |
Resolve OS palette                         |
        +----------------------------------+
        |
        v
Apply high contrast / reduced transparency / reduced motion overrides
        |
        v
Update root tokens and compatible windows; keep stored preferences
```

If the user has selected Glass and subsequently enables reduced transparency, preserve Glass as the chosen style but render its reduced/solid material. Explain the effective setting briefly in Appearance only when different from the user's choice. Do not interrupt browsing with warnings about cosmetic fallback.

### 12.3 More space for browsing

```
User clicks sidebar collapse
    -> sidebar changes to compact icon rail
    -> main view recalculates layout
    -> active route, focus, visible anchor and player remain intact
    -> rail arrows update based on new viewport
    -> choice persists across restart
```

### 12.4 Reset and recover

Reset appearance restores only appearance preferences and sidebar layout, not settings for sources, privacy, libraries, playback, regions or downloads. If a startup preference is corrupt or references an unavailable future theme, recover to safe Classic and a valid appearance, keep the app usable and expose reset. A missing native material or CSS feature never prevents launch. A user should always be able to return to Classic without reinstalling the application.

## 13. Accessibility, privacy and responsive requirements

These requirements are mandatory for all theme combinations, not optional polish.

| ID | Requirement |
|---|---|
| A11Y-01 | Target WCAG 2.2 AA contrast: 4.5:1 for normal meaningful text, 3:1 for qualifying large text and required non-text UI boundaries/states; verify actual composited colors including backdrop extremes. |
| A11Y-02 | Focus indicator is visible against solid surfaces and artwork; focused elements are not obscured by sticky chrome, arrows or dialogs. |
| A11Y-03 | All existing workflows remain keyboard accessible; Escape closes the innermost relevant layer and restores focus; no new shortcut collisions. |
| A11Y-04 | Text, shapes, icons or accessible labels convey selected, disabled, loading, progress, inherited and error states independently of color. |
| A11Y-05 | Prefer 36-44 CSS px interactive targets for major controls, 28px existing compact controls where suitable, at least 24px or compliant spacing exceptions; verify actual target geometry. |
| A11Y-06 | Respect system reduced motion, reduced transparency, high contrast and forced colors. Use system colors in forced-color mode, disable nonessential transparency and avoid blanket forced-color-adjust overrides. |
| A11Y-07 | Support Windows DPI scaling (100%, 125%, 150%, 200%), app text zoom where supported, screen-reader names, RTL and long localized labels; no clipped critical controls. |
| A11Y-08 | Hover information/actions have an equivalent keyboard and touch path; tooltips are not the only source of critical information. |
| A11Y-09 | Privacy masking, adult-content gating, Incognito and permission warnings are not softened, leaked through artwork, revealed during theme transition or overridden. |
| A11Y-10 | Preserve contrast and keyboard functionality when CSS backdrop-filter, OS materials or GPU acceleration are unavailable. |

Recommended layout tests: 1024x768, 1280x720, 1440x900, 1920x1080, 2560x1440 and the actual supported minimum window. Test maximized, restored, snapped, multi-monitor DPI and narrow sidebar state. Use responsive geometry, not monitor resolution alone, to decide layout. Do not hide a core feature to make a narrow screen look polished. Allow internal scroll regions where appropriate, and prevent unintended horizontal page overflow.

## 14. Performance and stability budgets

Glass should be fast enough to use on an ordinary Windows laptop while downloading, searching or playing media. Performance budgets are proposed acceptance targets, not measurements of the present application. Establish the baseline on the same hardware and fixture before implementation. Report median, p95 and relevant worst-case results with the test environment.

| Area | Proposed target / constraint |
|---|---|
| Theme change | Visible style update within 100 ms p95 from local interaction on reference hardware, excluding native compositor transition; no blocking I/O in render |
| Startup | No visible incorrect-theme flash; no new network fetch or heavy pre-paint work; target no more than 5% p95 startup regression and investigate any material regression |
| Sidebar toggle | 120-180ms optional transition; no route change or expensive repeated reflow; reduced-motion immediate |
| Rail navigation | Native scrolling, no repeated layout reads per card; responsive input; target 60Hz on reference device, p95 frame duration near 16.7ms where feasible |
| Search / extension inventory | Preserve existing virtualization, filtering and coalesced updates; test 5,000+ records; no material regression in interaction latency |
| Downloads | Many simultaneous progress updates do not trigger whole-app theme recomputation or animated background effects |
| Playback | No restarts, visible frame drops or audio interruptions attributable to appearance switching; compare native and browser engine baselines |
| GPU / memory | Measure CPU, GPU, renderer RSS and frame timing for Classic vs Glass with effects on/off; no persistent memory growth after repeated navigation and style switching |
| Bundle | Theme code and styles small; no new runtime styling library, external font, shader or artwork dependency; document bundle delta |
| Idle | No persistent animation loop, timer or network request for theme or background decoration |

### 14.1 Material performance policy

- Prefer one static background and a few bounded material surfaces. Initially cap active renderer backdrop filters at a small number (e.g. shell and one active overlay); verify with tracing and adapt when a surface does not benefit.
- Avoid large nested backdrop filters, per-card blur, filter animation, full-window dynamic blur and unnecessary compositing layers. Do not add permanent `will-change` to every surface.
- Do not calculate a theme from every media item or render theme previews using hidden full app instances.
- Keep animations short, limited to meaningful reveal, opacity or transform where suitable; sidebar geometry must still update predictably and not cause repeated expensive work in large lists.
- Prefer an explicit reduced-transparency/off option and reliable fallback over an untested dynamic GPU-quality controller. If automatic performance fallback is added later, avoid oscillation and keep user intent.
- CSS variable changes should be applied once at the root. Do not rebuild thousands of components with theme-specific inline style objects or remount pages using the theme as a React key.

## 15. Engineering integration and migration

### 15.1 Existing source anchors to verify

All paths below are under `desktop/`. Consult the actual source, the agent guidance and the design-system documentation before changing anything. These are anchors drawn from the supplied project context, not an exhaustive verified dependency map.

| Existing area | Integration responsibility |
|---|---|
| `src/index.css`, `src/App.css`, `src/sources.css`, `src/styles/ui.css` | Audit tokens, aliases, hardcoded colors, gradients, shadows, surface and typography values; centralize theme-sensitive values |
| `src/App.tsx`, `src/main.tsx` | Theme provider and root initialization, preserve existing route/session lifetimes |
| `src/components/ui/*`, `FacetMenu.tsx`, `ScreenSearch.tsx` | One shared interaction and visual system for both styles |
| `src/components/Sidebar.tsx`, `Navbar.tsx`, `StreamingServicePicker.tsx` | Compact/expanded shell, accessible controls, profile/service state and navbar reflow |
| `src/utils/tabNavigation.ts`, `useSessionState.ts` | Retain navigation stack and meaningful scroll state |
| `src/components/home/HomeRow.tsx`, `src/views/HomeView.tsx`, `OttPlatformView.tsx` | Shared horizontal rails and media presentation |
| `src/components/PosterCard.tsx`, `Poster.tsx`, `ContentHoverCard.tsx` | Poster-first styling, meaningful state, overlays and safe focus |
| `src/views/SearchView.tsx`, `searchVirtualGrid.ts` | Grid geometry, virtualization, resize and state preservation |
| `src/views/DetailView.tsx`, `src/components/detail/*` | Media hero, ratings, metadata, cast, videos, related rails and detail navigation |
| `src/views/LibraryView.tsx`, `HistoryView.tsx`, `TorrentView.tsx` | Dense and media-oriented views, preserve actions and state |
| `src/components/DownloadCenter.tsx`, `src/components/downloads/*` | Status hierarchy, progress and grouped tasks |
| `src/components/extensions/*`, `ExtensionUpdates.tsx` | Theme the extension workspace without changing its operation rules |
| `src/views/SettingsView.tsx`, `src/components/settings/*` | Appearance panel, settings search, reset, all settings and supporting panels |
| `src/components/VideoPlayer.tsx`, `src/components/player/*` | Media control surfaces and related player overlays, lifecycle unchanged |
| `electron/main.ts`, `electron/preload.ts`, `electron/datastore.ts` | Existing settings persistence and typed IPC; optional native appearance adapter only if required |
| `electron/media/mpvOverlayWindow.ts`, `mpvWindowsSurface.ts` (where present) | Validate separate-window appearance and compositing; avoid player-specific regressions |

If a new IPC method is unavoidable, update service, handler, typed preload and renderer call together, test the IPC surface, validate sender and inputs, unsubscribe on teardown and maintain the existing sandbox. Do not introduce remote module access. Do not use generated build directories as source.

### 15.2 Migration strategy

1. **Inventory and baseline.** Enumerate actual reachable routes, overlays, all component variants and hardcoded appearance values. Capture before screenshots for Classic Dark. Inventory settings keys, portal locations and extra windows. Identify the existing rail behavior and window/material limitations.
2. **Semantic token foundation.** Preserve current dark values through aliases. Separate static scales, palette roles and material roles. Audit hardcoded values by meaning; do not use blind global search/replace. Make shared primitives consume roles. Add a regression test for token coverage and reduce existing style drift incrementally.
3. **Light appearance.** Implement light semantic palette and verify every route, field, dialog, state and native control. Fix hardcoded dark assumptions. Keep Classic Dark visually recognizable while applying deliberate readability improvements.
4. **Appearance settings and shell.** Add one validated preference owner, startup resolution, live preview, reset, persistence, system appearance handling and responsive sidebar. Implement rails as a shared behavior and adopt all applicable call sites.
5. **Glass material system.** Implement renderer-only glass recipes with opaque fallback. Validate media-led, operational and overlay screens separately. Add artwork-led hero and open section styling without changing functionality or data rules.
6. **Complete migration and polish.** Cover all secondary screens, setup, errors, player/mini-player, privacy, development and profile UI. Ensure no theme-only orphan components or hardcoded colors. Validate light and dark glass with reduced effects.
7. **Optional native materials.** Only after portable Glass is stable, assess Mica/vibrancy through a capability-gated adapter. Ship only on tested platforms; otherwise leave fallback. Native work must never block the renderer-only release.
8. **Release verification.** Run typecheck, unit/integration tests, screenshot and interaction sweep, accessibility audit and real packaged Windows smoke tests. Update docs and acceptance evidence. Keep Classic available permanently, not just as a temporary feature flag.

### 15.3 Extension contract for future themes

A future built-in visual style should require a finite registry addition, one set of semantic overrides/recipes and a preview label. It must inherit all common tokens and accessibility overrides, pass the same component state matrix and require no new page-specific conditionals. A new palette should be independent of style and reuse the same semantic roles. New visual behavior such as a new interaction belongs in shared component logic, not a theme definition.

Add a test-only mock style with conspicuously different token values to prove that common primitives, shells and screens consume semantic roles. Fail tests for undefined required tokens and invalid saved IDs. Audit new raw colors outside theme definitions, with narrow documented exceptions for third-party brand marks, artwork and intentionally fixed media surfaces. No external arbitrary themes or CSS imports in the initial release; if ever supported, design a constrained token schema and validate separately.

## 16. Functional acceptance requirements

| ID | Requirement | Priority |
|---|---|---|
| TH-01 | Classic Light, Classic Dark, Glass Light and Glass Dark are available; System resolves current OS appearance independently of style. | P0 |
| TH-02 | Preferences save, restore and reset safely; existing users retain Classic Dark unless an existing preference says otherwise. | P0 |
| TH-03 | Switching appearance/style takes effect without restart, route remount, loss of filters, selection, scroll, player or job state. | P0 |
| TH-04 | One centralized theme registry and semantic token layer; no screen clones or scattered per-theme branches. | P0 |
| TH-05 | Every reachable screen, overlay, menu, dialog, player surface and conditional state supports all shipped combinations. | P0 |
| TH-06 | Glass has a cohesive material hierarchy, artwork-led media screens and calm readable operational screens; no indiscriminate blur. | P0 |
| TH-07 | Semantic statuses and selected controls are consistent across views. Critical information and recovery remain discoverable. | P0 |
| TH-08 | All accessibility requirements in section 13 pass; reduced transparency and unsupported blur yield readable fallback. | P0 |
| NAV-01 | Sidebar can collapse and expand from either state; all destinations, service management and activity remain accessible. | P0 |
| NAV-02 | Sidebar mode persists and preserves navigation, scopes, pinned services, scroll/focus and concurrent work. | P0 |
| NAV-03 | Shell reflows safely across supported window widths, scaling and keyboard interaction. | P0 |
| NAV-04 | Optional Auto mode does not oscillate or overwrite explicit preference. | P1 |
| RAIL-01 | All applicable horizontal content rails expose working previous/next navigation whenever overflowing. | P0 |
| RAIL-02 | Rail controls respond correctly to resize, data updates, scroll, start/end and pagination; no duplicate or misleading controls. | P0 |
| RAIL-03 | Existing scrolling, keyboard access, click actions and navigation history remain intact. | P0 |
| RAIL-04 | Optional mouse drag distinguishes drag from click and does not interfere with interactive children. | P1 |
| PERF-01 | Baseline and post-change performance measured under representative startup, large inventory, browsing, downloading and playback workloads. | P0 |
| SEC-01 | Theme changes preserve sandbox, existing IPC boundaries, privacy controls and secret handling. | P0 |
| NATIVE-01 | Native OS material support is optional, capability-gated and independently verified; portable Glass never depends on it. | P1 |
| EXT-01 | Adding a test theme does not require editing feature views; all required tokens and accessibility overrides validate. | P0 |

P0 is mandatory for release. P1 is optional enhancement unless selected for release, in which case its relevant tests must pass. Do not call a partial home-screen restyle the completed theme system.

## 17. QA strategy and evidence

### 17.1 Visual state matrix

Create a reproducible local fixture covering normal, selected, hovered, keyboard-focused, pressed, disabled, loading, empty, stale, warning, error, partial success and destructive confirmation states. Include bright/dark/missing artwork, long translated names, huge counts, multiple rows of metadata, narrow windows and source lists with mixed states.

Capture every main route in the four base combinations. For dense operational screens and player controls, include reduced material and high-contrast/forced-color cases. Use representative details (movie, TV series, episode, unresolved sources), grouped and individual downloads, installed and missing extensions, ignored updates, native sources and settings including advanced levels. Capture active menus, dialogs, inspector, profile switch, runtime setup, adult prompt, privacy mode and mini/floating player.

Record stable screenshot fixtures, not live catalogue content where it introduces nondeterminism. Keep a short contact sheet for each style and a detailed state matrix. Review every screen at actual reading size, not only a scaled thumbnail. Screenshot comparisons need human review for intentional changes and automatic checks for clipping/overflow and missing tokens. Avoid accepting a snapshot merely because it changed.

### 17.2 Required interaction and regression tests

| Test | Expected result |
|---|---|
| Upgrade existing install with no appearance key | Existing Classic Dark appearance and navigation retained; all preferences and data unchanged |
| Fresh setup | Valid default, no wrong-theme flash, Appearance searchable |
| Switch all combinations on Home and Settings | Correct text, controls, native fields, selected states and persisted preferences |
| Switch appearance with an open menu/dialog | No focus loss, theme inheritance correct, dialog still works |
| OS changes appearance in System | Palette updates, style unchanged |
| OS changes appearance in explicit mode | Chosen palette stays; accessibility settings still apply |
| Unknown saved theme / invalid storage | Safe fallback and recovery; no crash |
| Blur unsupported, GPU disabled, reduced transparency | Equivalent readable solid materials, all actions retained |
| High contrast / reduced motion | Clear focus/state, no unnecessary animation or translucent text |
| Sidebar toggle from detail/search/downloads/extensions | Same route and relevant anchor, filters, selection and jobs preserved |
| Compact service management | All pinned and other services reachable; unchanged service settings |
| Sidebar resize + 100/125/150/200% DPI | No clipped focus, overlap or page overflow |
| Rail fit/overflow/start/middle/end | Correct arrow availability and click movement |
| Rail resize, RTL, progressive arrival and pagination | Correct logical direction, current content retained, no request storms |
| Rail keyboard/touch/drag | Cards and arrow controls usable; no accidental playback or focus traps |
| Play media in each engine, switch style mid-play | Same playback session, position, audio/subtitle tracks and controls |
| Mini/floating player with theme and sidebar changes | Correct window behavior; no unexpected close, relocation or overlay occlusion |
| Start search and download/extension jobs, switch style | All continue; progress and errors remain correct; no duplicate jobs |
| Library, history, bulk selection and export | All current actions remain operational with same data semantics |
| Incognito, adult gate, privacy mask | No hidden artwork or info leakage during animation or material changes |
| Native backdrop unavailable / failed / toggle off | Fallback and safe reversion; title bar, resizing and window controls remain intact |
| Backup/restore/reset appearance | Only intended settings change, migration handles missing/invalid fields |
| Add mock theme | No feature-view edits needed; semantic tokens resolve |

### 17.3 Implementation verification commands

Use current repository instructions and commands; the following are documented anchors rather than claims that tests ran for this proposal.

```
cd desktop
bun run typecheck
bun run test --list
bun run test --fast
bunx oxlint
bun run build
```

The agent guide warns that a plain `tsc` against the solution-style root is not a full typecheck; use `tsc -b` (or the current `typecheck` script). Add focused pure tests for preference resolution, migrations, rail geometry/state, layout mode and token coverage. Add renderer interaction tests for keyboard, overlays, theme switching, scroll anchors and operation-state continuity using the existing test infrastructure. Run existing source reachability, code rules and IPC contract checks. Do not add another test stack unnecessarily.

Static/headless Chromium screenshots are useful for CSS states but cannot prove packaged native Electron material behavior or mpv embedding. Validate the actual packaged Windows app on the target versions and hardware. For macOS and Linux, distinguish what was actually run from what is merely expected to fall back. Do not claim verified native material support without real runtime evidence.

## 18. Delivery artifacts and definition of done

Deliver the implementation in coherent increments with:

- Source changes to the existing theme tokens, shared primitives, appearance settings, shell and applicable screens.
- A short theme authoring guide documenting the role/token contract, new theme registration, accessibility and material fallback.
- Updated design-system documentation, UI wireframes and agent guidance describing the current source behavior; update any stale references as part of the changes.
- Before/after visual comparison for all main screens and theme combinations, plus representative overlays and error states.
- Feature preservation matrix derived from actual routes and components. For every action/state, record its prior location, current location and test evidence; no unexplained removals.
- Measured performance and accessibility report, platform capability/fallback matrix, automated test results and packaged-app smoke results.
- Explicit list of remaining limitations, deferred optional enhancements and evidence gaps. Do not conceal failures behind a theme release.

### Final release gate

- [ ] All P0 requirements are implemented and verified.
- [ ] Classic remains available and recognizable.
- [ ] Glass is visually cohesive in both light and dark, including operational screens.
- [ ] No missing screen, feature, status, recovery action or accessible control.
- [ ] User can switch style/appearance and collapse/expand sidebar without losing work.
- [ ] Horizontal rails are consistently navigable across the app.
- [ ] Semantic colors, contrast, focus, reduced motion and transparency are verified.
- [ ] Theme architecture supports adding styles without editing feature screens.
- [ ] No renderer, runtime, networking, download or player regression.
- [ ] Real packaged Windows verification and fallback evidence are recorded.
- [ ] Documentation matches shipped implementation, not only this proposal.

## 19. Decisions, constraints and open implementation questions

The following are proposed decisions made for this PRD, not established existing product behavior:

- Independent appearance/style controls rather than four unrelated theme IDs.
- Preserve Classic Dark for existing installations and use System + Classic for new installations until Glass is release-ready.
- App-wide preferences, independent of source/media profiles, unless the existing preference architecture establishes a different scope that must be preserved.
- Renderer-only Glass is mandatory; native OS material support and mouse-drag rails are optional. This avoids tying the product to one platform or compositor.
- Selective material effects rather than glass on every card, and no permanent new theme shortcut in the global navbar.
- Sidebar width, auto thresholds, token candidates and performance budgets are initial targets; measure and refine with real app layouts and hardware.
- The exact existing appearance preference keys, settings persistence, portal structure, rail implementation, installed Electron API availability, and native player composition need to be verified in the checked-out source before implementation. The project bundle is a snapshot, not a running application.

No CS3 code has been modified, no app has been executed, and no proposed performance or visual claim has been measured for this PRD. The document is an implementation specification and acceptance contract, not a completed redesign. Its screen examples are deliberately low-fidelity text-only diagrams, not final artwork or pixel-perfect mockups.

## 20. Implementation mandate

Implement this as a coherent appearance system across the existing application. Do not create a second application, an alternate set of screens, a decorative CSS patch on Home alone, or a collection of special-case cards. Use the current source as truth, retain behavior, and migrate shared components first. Make the user's media and work more prominent than the controls surrounding it. A successful Glass theme should feel modern even without transparency, a successful Classic theme should retain familiar clarity, and both should provide the same complete, efficient CS3 experience.
