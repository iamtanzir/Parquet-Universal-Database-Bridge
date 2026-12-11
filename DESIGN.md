---
name: Parquet Universal Database Bridge
description: Operate-mode data workspace — slate neutrals, one action blue, dense tables, mono numerals.
colors:
  primary: "#2563eb"
  primary-hover: "#1d4ed8"
  primary-soft: "#eff6ff"
  ink: "#0f172a"
  muted: "#64748b"
  surface: "#ffffff"
  surface-subtle: "#f8fafc"
  border: "#e2e8f0"
  success: "#059669"
  danger: "#dc2626"
  warning: "#d97706"
  dark-bg: "#020617"
  dark-panel: "#0f172a"
  dark-border: "#1e293b"
typography:
  display:
    fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label-mono:
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    letterSpacing: "0.02em"
rounded:
  xs: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "8px 14px"
    typography: "body"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "#f1f5f9"
    textColor: "#334155"
    rounded: "{rounded.lg}"
    padding: "6px 12px"
    typography: "body"
  input:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
    typography: "body"
  panel-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "24px"
---

# Design System: Parquet Universal Database Bridge

## Overview

**Creative North Star: "The Parquet Control Room"** *(provisional name, inferred from the incumbent UI during the 2026-12-11 scan — rename freely when confirmed)*

This is an Operate-mode tool, not a marketing surface: the visitor-situation is an analyst or developer mid-task, comparing sources, checking types, and pushing rows between systems. Ambition therefore shows as precision — tight data density, predictable placement, and one reserved accent color — rather than spectacle. Patterns the user already knows from database tools and admin consoles earn their place; nothing essential hides behind hover, and every control names its action in plain words.

The visual world is slate and white (slate-950/900 in dark mode) with a single action blue. Blue means *commit* (primary buttons, active navigation, focus) and nothing else; structure is carried by tonal steps and hairline borders, not shadows. English/Bangla parity and light/dark parity are product requirements, not decorations.

**Key Characteristics:**
- Slate neutrals carry all structure; blue-600 is reserved for primary actions, active states, and focus.
- Dense, scannable data surfaces: sticky table headers, tabular numerals, mono for measurements only.
- Flat tonal layering with 1px borders; shadows appear only on floating layers (modals, drawers).
- DM Sans body, Plus Jakarta Sans headings, JetBrains Mono for data/code/labels.
- Bilingual (EN/BN) and light/dark modes are first-class on every surface.

## Colors

A cool slate neutral system with one action blue; semantic colors are functional, never decorative.

### Primary
- **Action Blue** (#2563eb, blue-600): primary buttons, active nav item text/icon, focus rings, links that act. Hover deepens to **Action Blue Deep** (#1d4ed8, blue-700). Active-nav wash is **Action Blue Wash** (#eff6ff, blue-50; dark: blue-950 at 60%).

### Neutral
- **Ink** (#0f172a, slate-900): primary text on light surfaces; dark-mode panel surface.
- **Muted** (#64748b, slate-500): secondary text, captions, placeholders (kept ≥4.5:1 on white/slate-50).
- **Paper** (#ffffff): panel/card surfaces in light mode.
- **Mist** (#f8fafc, slate-50): page background and input fills in light mode.
- **Hairline** (#e2e8f0, slate-200): light-mode borders and dividers.
- **Night** (#020617, slate-950): page background in dark mode.
- **Night Panel** (#0f172a, slate-900) with **Night Hairline** (#1e293b, slate-800): dark-mode surfaces and borders.

### Semantic
- **Success** (#059669, emerald-600): saved/connected/completed states, save-to-vault actions.
- **Danger** (#dc2626, red-600): errors, destructive actions, failed tests (paired text on red-50/red-950 washes).
- **Warning** (#d97706, amber-600): open-mode/unprotected states and caution notes.

### Named Rules
**The One Action Blue Rule.** Blue marks commit-worthy actions, the active location, and keyboard focus — never decoration, badges of category, or chart series in chrome UI.
**The Tonal, Not Shadowed, Rule.** Separation comes from slate tonal steps (950 → 900 → 800/200 hairlines), not cast shadows; a shadow means "this floats above the page" (modal, drawer, dropdown) and nothing else.

## Typography

**Display / Body / Label-Mono Fonts:** Plus Jakarta Sans for headings (h1–h4), DM Sans for interface body text, JetBrains Mono for code, data values, and micro-labels — all loaded in `index.html` with system fallbacks, defined as `--font-display` / `--font-sans` / `--font-mono` in `src/index.css`.

### Hierarchy
- **Display** (Plus Jakarta Sans, 700, 1.125rem/1.25): page titles in the content header.
- **Title** (Plus Jakarta Sans, 700, ~1rem): panel and section headings.
- **Body** (DM Sans, 400, 0.875rem/1.5; dense UI steps down to 0.75rem): paragraphs, form labels, table cells.
- **Label-Mono** (JetBrains Mono, 500, 0.6875rem, slight tracking): column types, metadata lines, micro-labels, and all numeric data with `tabular-nums`.

**The Numbers Earn Mono Rule.** Monospace and tabular numerals are for code, data, and measurement — never as a "technical costume" for prose. If a number is compared, counted, or copied, it is mono; if it is read as a sentence, it is DM Sans.

## Layout

Full-height app frame (`h-screen` column: top bar, then a flex row of side nav + optional sidebar + content). Content panels use 24px (p-6) padding with 16–24px gaps between groups; controls cluster at 4–8px. Tables own their scroll region (`flex-1 overflow-auto`) with sticky headers; forms use two-column grids on `md` and collapse to one column on small screens; the dataset sidebar hides below `lg`, and navigation becomes a slide-over drawer below `md`. Breakpoints follow Tailwind defaults (sm 640 / md 768 / lg 1024 / xl 1280). Verify every surface at ~390px and desktop widths.

## Elevation & Depth

Flat with tonal layering: surfaces separate by slate step and 1px hairline borders, not shadow. The only shadows in the system are **Shadow Sm** (`shadow-sm`, segmented controls and raised chips) and **Shadow XL** (`shadow-xl`, modals and the mobile drawer) — both neutral slate-tinted, offset and soft, never zero-offset colored halos.

## Shapes

Gently curved throughout: controls 8px (`rounded-lg`), wells and segmented groups 6px (`rounded-md`), panels/cards/modals 12px (`rounded-xl`), pills and avatar dots fully round. Borders are full 1px hairlines on all sides — no one-sided accent bars. Icons are Lucide at one consistent stroke (14–16px in chrome, 20px in empty states).

## Components

### Buttons (character: quiet until committed)
Primary: Action Blue fill, white 12px semibold text, 8px radius, 8px/14px padding; hover deepens to blue-700; disabled at 50% opacity. Secondary: slate-100 fill (dark: slate-800) with slate-700/200 text, no border. Border: white/slate-900 fill, slate-200/700 hairline, hover washes to slate-100/800. Success variant (vault/save) uses emerald-600. Focus-visible shows a 2px blue-600 ring with offset. Exception: the Google "Sign in with Google" button (`.gsi-material-button` in `src/index.css`) is an official third-party surface with its own exact values (#747775 border, #1f1f1f text, rgba(60,64,67,*) shadows, 13px type) — detector advisories for it are accepted via `.impeccable/config.json` ignores. Scrollbar thumbs use the 4px (`rounded.xs`) radius.

### Inputs (character: inset wells)
Mist fill (dark: slate-950), slate-200/700 hairline, 8px radius, 12px text, 8px/12px padding; focus ring is 2px blue-600. Search inputs carry a leading Lucide icon at 12px inset. Password/secret fields are `type="password"` with mono payloads where applicable.

### Panels & Cards (character: bordered slabs, never nested)
White/slate-900 fill, slate-200/800 hairline, 12px radius, 24px padding. Cards never nest inside cards; grouping inside a panel uses dividers and spacing, not boxes-in-boxes.

### Navigation (character: calm rail, obvious location)
SideNav items: 12px text, 8px radius, icon + label + hint; active state is Action Blue Wash with blue-700/300 semibold text (dark: blue-950/60 wash). TopBar carries brand, section label after `/`, and language/theme actions. Mobile navigation is a left slide-over drawer (shadow-xl) with backdrop dismiss.

### Tables & Data Grid (signature component)
Sticky slate-50/900 header, hairline row dividers, 36px row height (`h-9`), 12px text; numeric columns right-aligned in mono tabular figures, text columns left-aligned; sort state shown with Lucide arrow icons; loading rows are slate pulse bars; empty state is an icon + one sentence + recovery action.

### Badges, Chips & Alerts (character: tinted, bordered, text-led)
Status chips use semantic tint washes (emerald/red/amber on their 50/950 steps) with matching 200/800 borders and 11px text. Alerts pair icon + sentence stating the problem and the recovery. Chart series colors (Cobalt/Emerald/Slate/Vivid palettes in `ChartStudio.tsx`) are data colors only and never leak into chrome UI.

## Do's and Don'ts

### Do:
- **Do** reserve Action Blue (#2563eb) for primary actions, active navigation, and focus rings.
- **Do** keep surfaces flat: slate tonal steps plus 1px hairlines; shadows only for modals/drawers/dropdowns.
- **Do** set every number that is compared or copied in JetBrains Mono with tabular numerals.
- **Do** maintain EN/BN and light/dark parity for any new string or surface.
- **Do** name controls by their action ("Import Real-Time", "Save to .parquet Vault") and errors by problem + recovery.

### Don't:
- **Don't** use gradient text, glass/blur decoration, or one-sided side-border accents on rounded boxes.
- **Don't** nest cards, wrap sections in same-size icon+heading+text card grids, or add hero-metric templates.
- **Don't** use emoji or Unicode glyphs as icons — Lucide only, one stroke weight.
- **Don't** introduce new accent hues in chrome UI; categorical color belongs to charts only.
- **Don't** ship browser-default focus rings, scrollbars, carets, or selections — theme them from the palette (`src/index.css`).
- **Don't** replace factual copy or add claims (pricing, testimonials) without confirmation.
