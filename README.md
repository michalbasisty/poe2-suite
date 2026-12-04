# poe2-suite

Path of Exile 2 tools built on one TypeScript core and the game's own data:

| Tool | What it does | Start it |
|---|---|---|
| **Price check** | Paste a copied item, get live trade prices and mod matches | `pnpm dev` → http://localhost:5173 |
| **Stash pricer** | Import tabs, price everything, sell list, value history | same page, Stash tab |
| **Build planner** | Full tree, items, skills, minions, our own engine | `pnpm planner` → http://localhost:5174 |
| **Crafting overlay** | Always-on-top panel: possible mods, odds, expected cost | `pnpm overlay` or `PoE2-Crafter.cmd` |
| **Data wiki** | Everything the extraction carries, searchable: nodes, gems, bases, uniques, runes, mods, essences, constants | `pnpm dev` → http://localhost:8787/wiki |
| **CLI** | One price check from a terminal | `pnpm price` |

The engine is our own, computed from game data — Path of Building is only an import format and an
optional cross-check, never the reference. Design notes: [docs/engine-plan.md](docs/engine-plan.md),
workstreams: [docs/workstreams.md](docs/workstreams.md), and what to check in game before a number is
trusted: [docs/verification.md](docs/verification.md).

```
packages/core       item parser, trade client + rate limiter, stat matching, query builder, pricing
packages/gamedata   game data from GGG's client (tree, items, mods, skills, gems, runes, essences, constants)
packages/engine     our calculation engine: stat interpreter, hit pipeline, defences, minions
packages/import     build file + p2s1_ share code, PoB codes, GGG characters, GGG build planner files, item text -> mod ids
packages/craft      crafting outcomes and expected cost from game data
apps/server         local API (Hono) on 127.0.0.1:8787
apps/web            React UI: Price check + Stash
apps/planner        React UI: the build planner
apps/overlay        Electron crafting overlay
apps/cli            `pnpm price`
```

## Quick start

### Install and start on Windows (one click)

1. Install **Node 22+** once from nodejs.org (the only prerequisite; pnpm comes with it).
2. Double-click **`Start.cmd`**. On a fresh checkout it installs dependencies, writes `.env`, downloads
   the game data, builds the web app, the planner and the craft page, runs the checks, then opens one
   **tools window** with four tabs: **Price check · Stash · Planner · Craft**, plus **Wiki**, the data
  reference. Nothing else starts by
   itself; the always-on-top in-game panel is opt-in from **Overlay → Open or hide** (`Alt+X`).
   A **PoE 2 tools** shortcut lands on your desktop for next time.

Every later start is that same file or the desktop shortcut: when the builds are already there it just
starts (a few seconds). Close its window or run **`Stop.cmd`** to stop all three. `Setup.cmd` is the
repair path and re-runs the whole setup with tests and the contact-email prompt.
How to test each part: **[TESTING.md](TESTING.md)**.

If the first run stops at `pnpm install` with `EPERM ... _tmp_...`, Windows refused a write in this
folder: close any other Start/Setup window (only one may run at a time), then try again. If it keeps
happening, allow this folder in Windows Defender's Controlled folder access or in your antivirus, or
run `Start.cmd` once as administrator. The setup itself now clears stale `_tmp_*` files and installs
with a frozen lockfile, which writes nothing next to it.

The same `EPERM` can hit a build: Vite used to write `node_modules/.vite-temp/vite.config.ts...` and
Windows refused the file. The builds now pass `--configLoader runner`, which never writes that temp
file, and every build step in `Start.cmd` / `Setup.cmd` retries once after clearing stale temp files.
If a rebuild still fails, the app keeps running the previous build; close the window and run
`Start.cmd` again. The launcher also records its process ids in `%TEMP%` when `.data` refuses a write,
and `Stop.cmd` reads both places.

### Develop

Needs Node 22+ and pnpm 10.

```bash
pnpm install
cp .env.example .env                   # set POE2_USER_AGENT with your contact, and POE2_LEAGUE
pnpm dev                               # UI http://localhost:5173, API :8787
pnpm dev:mock                          # same, generated data, nothing sent to GGG
pnpm planner                           # planner http://localhost:5174 (+ API :8787)
pnpm overlay                           # crafting overlay (builds its data first)
pnpm test                              # 194 unit tests, offline
pnpm smoke                             # overlay screenshot, see TESTING.md
pnpm typecheck
```

In game, hover an item and press **Ctrl+C**; **Ctrl+Alt+C** also copies affix headers
(prefix/suffix), which some tools use for exact slots.

## Examples

### Price check a copied item (terminal)

```bash
# PowerShell: Get-Content ... -Raw | pnpm price --league "Runes of Aldur"
pnpm price --league "Runes of Aldur" < packages/core/test/fixtures/rare-chest.txt
```

```
Doom Shell Expert Hexer's Robe  [Rare]
Strategy: by-mods   Listings: 0   https://www.pathofexile.com/trade2/search/poe2/Runes%20of%20Aldur/H4sI...
  ✓ +12% to Fire Resistance  →  rune.stat_3372524247 min 10
  ✓ +98 to maximum Energy Shield  →  explicit.stat_4052037485 min 83
  ✓ +87 to maximum Life  →  explicit.stat_3299347043 min 73
  ✓ -10% to Cold Resistance  →  explicit.stat_4220027924 max -8
  ✓ 32% increased Energy Shield  →  explicit.stat_4015621042 min 27
  ✓ +35% to Lightning Resistance  →  explicit.stat_1671376347 min 29
  ✗ Some brand new mod nobody has seen  (no trade stat found, not searched)
No priced listings found.
```

That fixture is synthetic (its last line and base do not exist in the game), so a 0-listing answer is
correct. A real rare prices from its listings; when nothing matches every modifier, the API retries
with "at least 60% of them" and marks the answer `relaxed`.

### Price check over HTTP

```bash
curl -s http://127.0.0.1:8787/api/price-check \
  -H 'content-type: application/json' \
  -d '{"text":"Item Class: Body Armours\nRarity: Rare\nBrimstone Ward\nVile Robe\n--------\nItem Level: 81\n--------\n146% increased Energy Shield\n+47 to maximum Life\n+40% to Fire Resistance\n+26% to Cold Resistance\n+34% to Lightning Resistance","league":"Runes of Aldur","fetchCount":5}'
```

Response (abridged; numbers from a live check of this item):

```json
{
  "strategy": "by-mods",
  "matchedMods": [
    { "text": "146% increased Energy Shield", "statId": "explicit.stat_4015621042", "min": 124 }
  ],
  "unmatchedMods": [],
  "total": 11,
  "relaxed": true,
  "searchUrl": "https://www.pathofexile.com/trade2/search/poe2/Runes%20of%20Aldur/...",
  "summary": { "suggested": { "amount": 37, "currency": "exalted", "confidence": "low" } }
}
```

`matchedMods` carries every searched line (five here), `total` counts the listings the answer used and
`relaxed` says the search had to loosen to "≥60% of the modifiers".

`POST /api/search-link` builds the same query without calling the trade API (link-only mode).

### Stash: import and price

```bash
# many copied item texts in one paste (each "Item Class:" starts a new item)
# (jq is only there to JSON-escape the file; any JSON encoder works)
curl -s http://127.0.0.1:8787/api/stash/import \
  -H 'content-type: application/json' \
  -d "{\"text\": $(jq -Rs . < my-items.txt), \"tabName\": \"Loot\"}"

# price everything: manual > poe.ninja > capped trade lookups
curl -s -X POST http://127.0.0.1:8787/api/stash/value \
  -H 'content-type: application/json' -d '{"tradeLookups":10}'
```

The response carries per-item prices with their source, per-tab totals, a sell list with ready
`~price` notes and the change since the last snapshot. Every unpriced item carries a `reason`
("no listings match it", "over the N-lookup limit", "trade lookups are off", "no price table knows
this item") and `key`, the override id you pass to `PUT /api/stash/overrides` (`{key, amount,
currency, league}`) to price that exact item yourself — rares are keyed by base *and* mods, and
overrides are stored per league. Stash JSON from GGG's item format can be imported with `{"json": ...}`
instead of `text`; data is stored in `.data/` (`POE2_DATA_DIR`).
The API answers only requests addressed to this machine, only from the app's own origin, and only
JSON mutation bodies (403/415 otherwise).

### Build planner

```bash
pnpm planner        # writes apps/planner/public/data/planner-data.json, then :5174
```

- **Tree**: click to allocate (shortest path), right-click attribute/choice nodes; **Clicks** assigns
  new nodes to the tree or a weapon set; **Active set** picks which set the numbers use; jewel
  sockets show the jewel's radius. All classes share one passive tree and start at their own root;
  some nodes still read differently per class (Witch's start area is "Spell and Minion Damage" where
  Sorceress's is "Spell Damage"), and the tree shows the version of the class you play;
  with an ascendancy picked, **Passive tree | <Ascendancy> tree** switches to that class's second
  tree. Hovering a node before you take it shows **vs now** — the engine recalculates with the node
  (and its path, or without it for an allocated node) and prints the change in DPS (with percent),
  life, energy shield, armour, evasion, spirit and resists.
- **Items**: pick a base and roll mods, or **Paste item (Ctrl+C)** into the slot. **Compare with a
  copied item** calculates a swap before you make it: Now / After / Change for DPS, life, ES, mana,
  armour, evasion, spirit and resists, with "Use it" to equip the candidate.
- **Skills**: gem groups with level/quality and supports; minions get their own panel.
- **Rotation**: a time budget for a sequence of skills. Each use costs the skill's own cast or attack
  time, so the tab shows the cycle length, damage per cycle, the average DPS and each skill's share,
  next to the sidebar's "everything at 100% uptime" number — the gap between them is the time your
  curses and totems take. Draws a timeline (a block per use, a band where a DoT runs) and states its
  assumptions: no cooldowns, no mana or spirit limits, enemy stays in the damage. A DoT runs for its own
  duration from the game's constants, so a slow rotation shows the gaps. Minions are reported apart
  (they keep attacking) and never billed per summon.
- **Config**: enemy, conditions, charges and stacks.
- **Builds**: save/load named builds; **Import / export** takes share codes, build JSON, PoB codes,
  pobb.in links, GGG characters, and GGG **build planner files** (`.build`, the file poe.ninja's
  *Export Build Planner file* produces — tree and skills only, no items or level).

### Sharing a build

poe.ninja does not accept builds from other tools: its build pages are generated from public ladder
characters (their builds/profiles API is closed to third parties and this project does not touch it).
So a build leaves the planner in one of three ways, all under **Import / export**:

| | What it is | Where it works |
|---|---|---|
| **Copy share link** | the whole build in the URL (`#b=p2s1_…`), nothing uploaded | a deployed copy of the planner, or another window on this machine; the link can only open where the planner is reachable |
| **Make PoB code** | a Path of Building code (XML → zlib → base64) built from our game ids and item text | paste into PoB's Import, or share it like any community build code |
| **Download JSON** | the build file itself | re-import here, keep in a repo, diff it |

A build built with visible gear on the official public ladder is what poe.ninja indexes; keeping the
profile public is the only step on that side. The PoB export is verified by round-tripping through our
own importer (`packages/import/test/pobexport.test.ts`): class, level, ascendancy, tree, weapon sets,
attribute choices, gems, supports, enemy config and item bases/mods come back identical.

The same import is available over HTTP:

```bash
curl -s http://127.0.0.1:8787/api/planner/import \
  -H 'content-type: application/json' \
  -d '{"kind":"pob","text":"eNq...PoB code..."}'
```

```json
{
  "build": { "className": "Witch", "ascendancy": "Infernalist", "level": 92, "tree": { "nodes": [54447, 32699] } },
  "warnings": ["1 tree node(s) not in game data 0.5.5.10: 99999"],
  "items": [{ "slot": "Weapon 1", "name": "Brute Bash" }]
}
```

PoB stores the ascendancy name; the planner maps it to the game's ascendancy id (`Infernalist` →
`Witch3`) when it loads the build.

Calculate with `POST /api/planner/calc` (a `Build` in, the engine's numbers out):

```bash
curl -s http://127.0.0.1:8787/api/planner/calc \
  -H 'content-type: application/json' \
  -d '{"formatVersion":1,"className":"Witch","level":90,"tree":{"nodes":[]},"items":{},"skills":[],"mainSkill":0,"config":{"conditions":[],"enemy":{"level":83,"resists":{},"evasion":0,"armour":0},"counters":{}}}'
```

The answer has `defence` (life, mana, ES, spirit, armour, evasion, resists, mitigation), `skills`
(hit/DoT DPS, ailments, minions), `treeIssues`, `notCalculated` and `unverified`. Numbers resting on
formulas not yet checked in game are listed in `unverified`.

### Crafting overlay

Double-click **`PoE2-Crafter.cmd`**, or `pnpm overlay`. Hover an item in game, press **Ctrl+C**.

The panel has three tabs, all on the copied item:

- **Craft** — chips per currency: **Exalt 12**, **Chaos 8**, **Vaal 19**, **Essence 8**, plus `reroll`
  for Scour/Divine. Each lists the mod families it can add, with the chance, the roll range, P/S
  side, required item level and how many tiers were merged.
- **Price** — the full trade answer for the copied item: suggested price, confidence, listings and a
  link to the search, not just the one-line peek.
- **Stash** — net worth and per-tab totals from the same local store the browser page writes, with a
  **Price stash** button that re-runs the valuation.

Under Craft: click a modifier (or an essence) to target it: *17.44% per use · about 6× Exalted Orb ·
≈ 0.02 divine*, using poe.ninja prices for the selected league.
- Essences are filtered by the item's class **and rarity** (Magic upgrades vs Rare augments).
  Omens appear under the currency they name; **Check price** asks the local API for a trade price.
- **`Alt+D` prices the item you hover**: it copies it (one Ctrl+C sent to the game on your key press, the
  way Awakened PoE Trade does) and opens the panel with the price. `Alt+X` reads whatever you already
  copied, `Alt+Z` toggles click-through, `1–9` switch currency; the window position is remembered. The
  game must be windowed or borderless.

A portable build lives in `overlay-app\PoE2Crafter\`; rebuild it after a data update with
`pnpm --filter @poe2/overlay package`.

### Game data

```bash
pnpm --filter @poe2/gamedata run update-data          # newest patch: dump -> build -> uniques -> diff
pnpm --filter @poe2/gamedata verify-client   # compare the dump with the installed game client
pnpm --filter @poe2/engine coverage          # how much of the game's stats the engine understands
```

`verify-client` output on 3 Dec 2026:

```
Mods            client   16911 rows, dump   16911 -> MATCH
BaseItemTypes   client    5496 rows, dump    5496 -> MATCH
Stats           client   27299 rows, dump   27299 -> MATCH
PassiveSkills   client    9731 rows, dump    9731 -> MATCH
SkillGems       client    1191 rows, dump    1191 -> MATCH
SoulCores       client     313 rows, dump     313 -> MATCH
Essences        client      95 rows, dump      95 -> MATCH
GameConstants   client     121 rows, dump     121 -> MATCH
```

`coverage` splits every report three ways: stats a calculation applies, skill behaviour switches (0/1
flags with no game text, only inside a skill's own stat set — there is nothing to calculate), and stats
named from their id only (`Unmodelled…`, no calculation yet). 100% of stat uses are understood in all
four reports on 0.5.5.10; the named-only ones also appear in the planner's "Not calculated" panel, and
spell base damage / minion limits are not among them (the calc reads those values directly). The script
also prints the most used not-calculated stats, so the next thing to model is the most used one.

### Import and parse an item text (library)

```ts
import { parseItemText } from "@poe2/core";
import { itemFromText } from "@poe2/import";

const parsed = parseItemText(copiedText);       // class, rarity, base, ilvl, mods with sources
const { item, warnings } = itemFromText(resolver, copiedText); // same text -> BuildItem (mod ids)
```

## How a price check works

1. `parseItemText` turns clipboard text into a `ParsedItem`.
2. `buildQuery` picks a strategy: uniques by name + base, currency/gems by type, rares by mods.
   Mod lines are matched to trade stat ids through `StatIndex` (built from
   `/api/trade2/data/stats`, cached 24 h); each mod searches at ≥85% of its roll.
3. `TradeClient.search` + `fetchListings` (10 ids per call) get the cheapest listings; on a 0-result
   all-mods search the checker retries with a `count` group ("≥60% of them") and flags `relaxed`.
4. `summarizeListings` groups by currency, drops bait listings far under the cluster, and suggests
   the average of the cheapest five.

Every result also carries `tradeLink`, the same search on the official trade site.

## Design

The three surfaces share one design system: [DESIGN.md](DESIGN.md). Dark, one brass accent, serif for
names, mono tabular numbers for every figure. Tokens live at the top of each app's `style.css`; new
colours, sizes or spacing values go there first, not into a component.

## Layout of local data

```
.cache/gamedata/<patch>/     game data the app reads (mods, tree, runes, essences, game_constants, ...)
.cache/dump/<patch>/         raw game tables and files from the dump
.data/                       stash store, overrides, snapshots (.data-mock/ in mock mode)
apps/planner/public/data/    planner data bundle (~5 MB, gitignored)
overlay-app/                 packaged overlay (gitignored)
```

## Settings (.env)

| var | default | |
|---|---|---|
| `POE2_USER_AGENT` | `poe2-suite/0.1 (local prototype)` | Put your contact here; GGG asks tools to identify themselves |
| `POESESSID` | empty | Optional session cookie, only sent to pathofexile.com. Treat it like a password |
| `POE2_LEAGUE` | `Standard` | Default league |
| `POE2_DIRECT_LOOKUP` | `1` | `0` = build the search only, never call trade search |
| `POE2_MOCK` | `0` | `1` = generated data, nothing sent to GGG |

The web pages remember their league, thresholds and valuation options in the browser; the planner
remembers the working build and a named build library. League fields take any name you type: the
suggestion list comes from the trade site, and when GGG is rate limiting the server answers with the
last list it saw or the known leagues instead of an empty dropdown.

## Rate limits

All HTTP to GGG and poe.ninja goes through `TradeClient`, one `PolicyLimiter` per bucket (search,
fetch, data, stash, ninja). It reads GGG's `X-Rate-Limit-*` headers, stays a hit under each tier,
queues instead of firing, adopts the server's counters when other tools share the IP, and honours
`Retry-After` on 429 (failing with `RateLimitedError` instead of hanging when the wait is long).
`GET /api/rate-limit` shows current usage. poe.ninja's economy endpoints are the supported public
surface and get a fixed pace; their builds/profiles API is closed to third parties and is not used.

## Caveats

- The trade2 endpoints are what the official site uses; GGG does not document them for third parties.
  Keep the rate limiter in the path.
- `ITEM_CLASS_CATEGORY` and stat matching are checked against live data (2 Dec 2026, Runes of Aldur:
  every mod line of real items matched). Live stat texts omit the `+` copied text has
  (`# to maximum Life` vs `+87 to maximum Life`), which `StatIndex` handles.
- Character constants not shipped in game data (life/mana per level, per-attribute values, base
  evasion, armour factor, caps) are marked unverified until checked in game; ailment magnitudes,
  durations, deflect and max evade are read from the game's `GameConstants` table.
- Rune "Bonded:" bonuses are reported, not applied: the data does not state their trigger.
