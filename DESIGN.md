# DESIGN.md — poe2-suite

The contract every surface follows: the price checker (web), the planner, the overlay.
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

**Wraeclast material.** The suite copies the game's own grammar, not a web dashboard's: *carved plates*
(dark vertical gradient, 1px bronze edge, inner shadow, 2px corners, corner tags), *gold rules* that fade
at both ends with a diamond at the centre, *rarity name plates* with a soft glow, *circular sockets*
instead of pill chips, small-caps letterspaced labels, and a faint noise so a surface reads as material
rather than as fill.

Nothing is rounded past 3px. A card never sits inside a card: a nested surface is a **carved inset**
(sunken, darker, inner shadow) or a rule — never a second border with its own radius. The single
low-contrast radial wash behind a page's top edge stays; gradients otherwise exist only to make a plate
read as lit from above.

The typographic idea: **serif for names, sans for controls, mono for numbers.** Palatino-class display
type on item names and page titles gives the game's antiquarian feel; the UI stays a tool; every number
is tabular mono so columns line up and nothing jitters while prices update.

## 2. Colour tokens

The values live in **`packages/ui/tokens.css`**, which the web app, the planner and the overlay import
and the wiki inlines at render time — one file, no copies. An app that was written against an older name
aliases it in its own stylesheet (`--gold: var(--accent)` in the overlay, `--border: var(--line)` in the
planner) and never restates a value. Add a colour here first, then use it.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#080706` | page |
| `--bg-soft` | `#0f0d0b` | inset fields, sunken tracks |
| `--panel` | `#16120d` | raised plate |
| `--panel-2` | `#1f1a13` | nested surface, hover |
| `--line` | `#3b3020` | plate edge, hairline separators |
| `--line-strong` | `#57482d` | hovered/focused edges |
| `--text` | `#d8cfbc` | primary text |
| `--muted` | `#98876b` | secondary text |
| `--dim` | `#6b5a35` | disabled, meta, rule ends |
| `--accent` | `#c8a86a` | the only accent: borders, active tab, markers |
| `--accent-bright` | `#e8d5a3` | prices and figures — brighter than the border brass |
| `--accent-soft` | `rgba(200,168,106,.12)` | accent wash behind active items |
| `--accent-line` | `rgba(200,168,106,.42)` | accent hairlines, rule midpoints |
| `--good` | `#86b56a` | gains, high confidence |
| `--bad` | `#c9605a` | losses, errors |
| `--warn` | `#e0ac53` | mock data, unverified |

Rarity (from the game, never re-tinted): normal `#c8c8c8`, magic `#8888ff`, rare `#ffff77`, unique
`#af6025`, currency `#c8a86a`, gem `#3fb3a3`. A rarity name carries a soft glow of its own colour
(`text-shadow: 0 0 12px <colour> at 22% opacity`) and never a background.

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
| Big price (verdict figure) | 26–38px / 600, display | the one place a number is not mono: the tooltip's price, in `--accent-bright`, tabular |

Numbers are always mono and tabular. No text below 11px. Paragraphs cap at `68ch`.

## 4. Space, radius, elevation

- Spacing scale: 4, 8, 12, 16, 24, 32, 48. Gaps inside a control group are 8 or 12; between sections
  24; page padding 24 desktop / 16 mobile.
- Radius: 2 (plates, inputs, buttons), 3 (badges), 50% for sockets and status dots only. Nothing else,
  and never 999px on a rectangle.
- Elevation — **the carved plate**: `background: linear-gradient(180deg, var(--panel), #0d0b09 70%)`,
  `border: 1px solid var(--line)`, `box-shadow: 0 0 0 1px #060505, inset 0 1px 0 rgba(232,213,163,.16),
  inset 0 0 50px rgba(0,0,0,.75), 0 16px 40px rgba(0,0,0,.65)`. The outer 1px black ring and the inset
  glow are what make it read as carved instead of as a coloured box; a plain 1px border never does.
- **Carved inset** (a nested surface): `background: rgba(0,0,0,.42)`, `border: 1px solid #2e2519`,
  `box-shadow: inset 0 0 18px #000`. This is how a price, a list or a figure group sits inside a plate.
- **Corner tags**: two 9px L-shaped 1px borders at opposite corners in `--dim` at 65%. Two are enough;
  four reads as a picture frame.
- **Noise**: a `feTurbulence` tile at 5% over a plate (`mix-blend-mode: overlay`). Without it a large
  flat plate reads as a web panel; above 8% it reads as film grain over a screenshot.
- **Gold rule**: `height: 1px`, `background: linear-gradient(90deg, transparent, var(--line) 12%,
  var(--accent) 50%, var(--line) 88%, transparent)`, plus a 5px diamond rotated 45° in `--accent` at the
  centre with a 7px glow. It replaces `<hr>` and every section border *inside* a plate.
- No border *and* shadow *and* background on the same element unless it is a raised plate. Sections
  separated by a hairline use `--line` only.
- Page background gets one soft radial wash at the top (`--accent-soft` at 6%) — depth without slop.

## 5. Components and states

| Primitive | Anatomy | States |
|---|---|---|
| `.plate` (panel) | the carved plate of §4, 2px radius; a hero plate carries two corner tags | static; hover only when the plate is clickable |
| `.inset` | the carved inset of §4 | figures, price blocks, list containers |
| `.rule` | the gold rule of §4 | between sections *inside* a plate; never on a page edge |
| `.btn` | 30px tall, 2px radius, 13px padding | primary = gold-bordered plate, `--accent-bright` text, `--accent-soft` wash; secondary = transparent, `--line` border; hover lifts the border to `--accent`; active `translateY(1px)`; disabled 45%; focus ring |
| input / select / textarea | `--bg-soft` fill, 1px `--line`, 2px radius | hover `--line-strong`, focus accent border + 2px accent ring at 25%, invalid `--bad` |
| `.tabs` | engraved bar (`linear-gradient(180deg, var(--panel-2), var(--panel))`), 42px tall | active = `--accent-bright` text, 1px accent underline; hover = text brightens; never a filled pill |
| `.badge` | 3px radius, 9–11px, uppercase, `.12em` tracking | tone: neutral / good / warn / bad; a rarity badge takes the colour of its rarity name |
| `.socket` | 29px circle, dark radial fill, 1px rim, inner shadow, 2-letter label + count | active = rim in `--accent` with a 10px glow |
| rarity name | serif, rarity colour, glow of its own colour at 22% | never a background, never italic |
| `.verdict` | carved inset: the figure in `--accent-bright` mono at 25–40px, a confidence badge and a listing count stacked to its right, the re-check button at the end | busy → `pricing…` in place of the figure; no price → `—`; API offline → `API offline`; never a spinner |
| mod row | 3 columns: side glyph (P/S), the line, the match state right-aligned in 9.5px caps | `matched` in `--dim`, anything else in `--warn` |
| table | hairline rows in `--line`, mono numbers right-aligned | row hover `--panel-2`; `outlier` dimmed + struck |
| `.chip` | 2px radius, never a pill | remove button appears on hover |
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
