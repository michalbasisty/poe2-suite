# DESIGN.md — poe2-suite

The contract every surface follows: the price checker and stash (web), the planner, the overlay.
Extracted from the dark/brass identity the suite already had, then tightened so the three apps look
like one tool instead of three prototypes.

## 0. Research log

- **Source:** existing UI code (`apps/web/src/style.css`, `apps/planner/src/style.css`,
  `apps/overlay/src/style.css`). No external brand reference was supplied, so this is branch 4 of the
  design-system gate: codify what exists, then refine it — not a new aesthetic.
- **Reference skill:** `frontend/references/design/redesign-skill.md` (audit-first upgrade of an
  existing app; fix order: type, palette, states, layout, components, empty/error states).
- **Not run:** lazyweb screen research, Imagen drafts, react-grab / react-scan / react-doctor. The
  first two add nothing to an internal tool whose identity is already set; the third would add three
  dev dependencies to a repo that ships to a deadline (recorded as accepted debt below).

## 1. Direction

**Brass on soot.** Warm near-black surfaces, one aged-brass accent, parchment text. The signature
material is a *metal edge*: every raised surface gets a 1px inner highlight on top and a tinted shadow
below, so panels read as plates rather than rounded boxes. No glows, no gradients except a single
low-contrast radial wash behind the page's top edge, no purple.

The typographic idea: **serif for names, sans for controls, mono for numbers.** Palatino-class display
type on the wordmark and page titles gives the game's antiquarian feel; the UI stays a tool; every
number is tabular mono so columns line up and nothing jitters while prices update.

## 2. Colour tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0b0a0c` | page |
| `--bg-soft` | `#121013` | inset fields, tracks |
| `--panel` | `#19161a` | raised surface |
| `--panel-2` | `#231f24` | nested surface, hover |
| `--line` | `#332d36` | hairline separators |
| `--line-strong` | `#463e4a` | hovered/focused edges |
| `--text` | `#f0eae0` | primary text |
| `--muted` | `#a39a90` | secondary text |
| `--dim` | `#726a64` | disabled, meta |
| `--accent` | `#d3ab62` | the only accent: primary buttons, active tab, prices |
| `--accent-soft` | `rgba(211,171,98,.16)` | accent wash behind active items |
| `--accent-line` | `rgba(211,171,98,.5)` | accent hairlines |
| `--good` | `#86b56a` | gains, high confidence |
| `--bad` | `#d2655a` | losses, errors |
| `--warn` | `#e0ac53` | mock data, unverified |

The overlay keeps its own names for the same values (`--gold` = `--accent`, `--bg-2` = `--panel`,
`--gold-soft` = an accent wash); one palette, three stylesheets, no shared bundling.

Damage types (planner only): fire `#e0784f`, cold `#6aa6d8`, lightning `#e5cf5c`, chaos `#b06ad0`,
physical `#c9c0b4`. Status colours never carry meaning alone: text or an icon says the same thing.

## 3. Type

```
--font-display: "Palatino Linotype", Palatino, "Iowan Old Style", Georgia, serif;
--font-ui:      "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif;
--font-mono:    "Cascadia Mono", Consolas, ui-monospace, "SF Mono", monospace;
```

| Role | Size / weight | Notes |
|---|---|---|
| Wordmark | 15px / 600, display | `letter-spacing: .02em` |
| Page title (`h1`) | 30px / 500, display | one per page, never two |
| Section (`h2`) | 19px / 600, UI | item name in a price result |
| Eyebrow (`h3`) | 11px / 600, UI | uppercase, `letter-spacing: .12em`, `--muted` |
| Body | 14px / 400, UI | `line-height: 1.5` |
| Meta | 12.5px / 400 | `--muted` |
| Number | inherits size | `--font-mono`, `font-variant-numeric: tabular-nums` |
| Big price | 40px / 600, mono | tabular, no decimals below 100 |

Numbers are always mono and tabular. No text below 11px. Paragraphs cap at `68ch`.

## 4. Space, radius, elevation

- Spacing scale: 4, 8, 12, 16, 24, 32, 48. Gaps inside a control group are 8 or 12; between sections
  24; page padding 24 desktop / 16 mobile.
- Radius: 4 (inputs, badges, small buttons), 8 (panels, tables), 12 (hero surfaces). Never 999px
  except a genuine status dot.
- Elevation: `--shadow: 0 1px 0 rgba(255,255,255,.035) inset, 0 10px 30px rgba(0,0,0,.45);`
  The inset highlight is the metal edge; it is what makes a panel read as a plate.
- No border *and* shadow *and* background on the same element unless it is a raised plate. Sections
  separated by a hairline use `--line` only.
- Page background gets one soft radial wash at the top (`--accent-soft` at 6%) — depth without slop.

## 5. Components and states

| Primitive | Anatomy | States |
|---|---|---|
| `.btn` | 32px tall, 4px radius, 12px padding | primary (brass fill, `#1a1408` text), secondary (transparent, `--line`), hover brightens 6%, active `translateY(1px)`, disabled 45% opacity, focus ring |
| input / select / textarea | `--bg-soft` fill, `--line` border, 4px radius | hover `--line-strong`, focus accent border + 2px accent ring at 25%, invalid `--bad` |
| `.plate` (panel) | `--panel`, 1px `--line`, 8px radius, inset highlight | static; hover only when the plate is clickable |
| `.tabs` | underline tabs, 44px tall | active = accent text + 2px accent underline; hover = text brightens |
| `.badge` | 4px radius, 11px, uppercase tracking | tone: neutral / good / warn / bad |
| `.verdict` (overlay and web) | one plate: the price in mono accent at 25–40px, a confidence badge and a listing count stacked to its right, the re-check button at the end | busy → `pricing…` in place of the number; no price → `—`, API offline → `API offline`; never a spinner |
| mod row | 3 columns: side glyph (P/S), the line, the match state right-aligned in 9.5px caps | `matched` in `--dim`, anything else in `--warn` |
| `.chip` with a key | a 9px mono key number leads the chip when the chip has a `1–9` shortcut | the active chip's key turns accent |
| table | hairline rows, mono numbers right-aligned | row hover `--panel`; `outlier` dimmed + struck |
| `.chip` | 4px radius, not a pill | remove button appears on hover |
| empty state | one sentence + one action, centred in 32px padding | replaces a blank panel |
| loading | text (`Pricing…`) in the button that started it; no spinners | |
| error | inline `--bad` text under the control, never `alert()` | |

Focus is never removed. Interactive elements change on hover, and only interactive ones do.

## 6. Motion

`140ms cubic-bezier(.2,.7,.3,1)` on background, border and transform. Colour transitions on hover are
allowed; layout properties are not animated. `prefers-reduced-motion` removes transitions. No entrance
animations, no decorative motion.

## 7. Layout

- Web: single column, `max-width: 1120px`, centred, page padding 24/16. Price result: item head spans
  the width, then verdict (1fr) beside searched mods (1.25fr), then listings full width.
- Planner: app shell — fixed topbar (build name, class, level, actions), tab strip, scroll-owned
  content area (`min-height: 0`), 300px stats sidebar that becomes a block below 900px.
- Overlay: 430px fixed panel, six rows maximum, same tokens.
- Breakpoints: 900px (planner shell collapses), 700px (web two-column results stack).

## 8. Accessibility constraints

- Text contrast ≥ 4.5:1 against its surface; `--muted` is for secondary text only, `--dim` never for
  content.
- Every control reachable and operable by keyboard; visible focus ring; tab order follows the layout.
- Colour never the only signal: confidence, gains/losses and mock data all carry words.
- Hit targets ≥ 28px; icon-only buttons get `aria-label`/`title`.
- No horizontal scroll at 375px except genuine tables, which get their own scroll container.

## 9. Accepted debt

- Dev tooling (react-grab / react-scan / react-doctor) not installed: it adds dependencies to a repo
  two days from a launch. Static review only.
- No light theme. The overlay and the game are dark; a light mode would be a second design system.
- The planner's tree canvas keeps its own palette variables; it inherits the tokens but not the
  spacing scale.
- Fonts are system stacks rather than bundled files, so the display face differs slightly between
  Windows and macOS (Palatino vs Iowan). Chosen over a network font dependency for a local tool that
  must work offline on launch day.
