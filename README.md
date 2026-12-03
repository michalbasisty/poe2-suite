# poe2-suite

Path of Exile 2 tools that share one core: the **price checker**, the **stash pricer**, and a **build
planner** with our own calculation engine on game data (not Path of Building).

```
packages/core     shared logic, no UI: item parser, trade API client + rate limiter,
                  stat matching, query builder, price summary, mock trade site
apps/server       small local API (Hono) on 127.0.0.1, serves the built UI
apps/web          React + Vite UI: Price check page and Stash page
packages/gamedata PoE 2 game data (tree, items, mods, skills, gems, stat descriptions), keyed by game ids
packages/engine   our own calculation engine: stat interpreter, hit pipeline, minions as actors
apps/planner      build planner UI (React + Vite): tree, items, skills, minions, config, breakdowns
apps/cli          `pnpm price < item.txt` from a terminal
```

The build planner engine is our own, built on game data rather than Path of Building. Plan and
milestones: [docs/engine-plan.md](docs/engine-plan.md). Item runes and soul cores are applied by item
class (their stats differ per slot); the game's "Bonded:" bonus is reported, not applied yet.

```bash
pnpm --filter @poe2/gamedata update         # game data for the current patch into .cache/gamedata/\npnpm --filter @poe2/gamedata verify-client # compare the dump with the installed game client
pnpm --filter @poe2/engine coverage    # how much of the game's stats the engine understands
```

## Run it

Needs Node 22+ and pnpm.

```bash
pnpm install
cp .env.example .env        # set POE2_USER_AGENT with your contact, and POE2_LEAGUE
pnpm dev                    # UI on http://localhost:5173, API on :8787
pnpm dev:mock               # same, but with generated data and no calls to pathofexile.com
pnpm price --league "Standard" < packages/core/test/fixtures/rare-chest.txt
pnpm test                   # unit tests (offline)
pnpm planner                # build planner on http://localhost:5174 (engine through the API on :8787)
```

`pnpm planner` first writes the planner's data bundle (`apps/planner/public/data/planner-data.json`)
from the newest game data in `.cache/gamedata` (fetching it if there is none), then starts the API
and the planner. Numbers come from `calcBuild` through `POST /api/planner/calc`; if the API isn't
running, the planner falls back to a mock calculator and shows a red **MOCK numbers** badge.

In game, hover an item and press **Ctrl+C** (or Ctrl+Alt+C for roll ranges), then paste it into the UI.

## Crafting overlay

`pnpm overlay` writes the craft data bundle, builds the panel and starts it: a frameless,
always-on-top window that watches the clipboard. Hover an item in game, press **Ctrl+C**
(Ctrl+Alt+C also copies affix headers), and the panel shows the item's open affixes plus every
currency's possible mods with estimated chances (weight shares, not exact odds), the corrupted\nimplicits a Vaal Orb can add, the essences that apply to that item class and rarity with the modifier each guarantees, and the omens\nthat change the selected currency. Number keys 1-9 switch currency. Click a modifier (or an essence) to set it as the target: the panel then shows the chance per use and the expected cost in divines, using poe.ninja prices for the selected league. "Check price" asks the local API for the item's trade price (rate limited, so it can take ~10 s). `Alt+X` hides it,
`Alt+Z` toggles click-through. The game must run in windowed or borderless mode for an overlay to
show on top. Logic lives in `@poe2/craft`, the Electron shell in `apps/overlay`.

On this machine you can also just double-click **`PoE2-Crafter.cmd`** in the repo root: it prefers the
packaged build in `overlay-app\PoE2Crafter\` and falls back to Electron from the repo. Rebuild the
portable folder with `pnpm --filter @poe2/overlay package` after a game-data update.

## How a price check works

1. `parseItemText` turns the clipboard text into a `ParsedItem` (class, rarity, base, ilvl, quality,
   sockets, requirements, mods tagged implicit / rune / enchant / explicit / ...).
2. `buildQuery` picks a strategy: uniques by name + base, currency/gems by type, rares and magic
   items by mods. Mod lines are matched to trade stat ids with `StatIndex`, built from
   `/api/trade2/data/stats` (cached on disk for 24 h). Each mod is searched at >= 85% of its value
   (slider in the UI). Mods that don't match any stat are shown and skipped.
3. `TradeClient.search` + `fetchListings` (10 ids per fetch) get the cheapest online listings.\n   When nothing matches every modifier, a second "at least 60% of them" search is used and the\n   result says so.
4. `summarizeListings` groups by currency, drops bait/price-fix listings far below the rest, and
   suggests the average of the 5 cheapest. Pass `rates` to convert everything into one currency.

Every result also has `tradeLink`, which opens the same search on the official trade site.

## Stash pricer

The Stash page (and `/api/stash/*`) keeps a local copy of your stash and prices it.

**Getting items in.** PoE 2 has no public stash API (GGG's stash API is PoE 1 only and they are
not taking new API applications), so there are three ways in:

1. Paste many Ctrl+C item texts one after another. Each becomes an item in a tab you name.
2. Paste stash tab JSON in GGG's item format (a character-window `get-stash-items` response,
   a plain item array, or `{ tabs: [{ id, name, items }] }`). `parsedItemFromApi` turns those
   items into the same `ParsedItem` the clipboard parser produces.
3. Experimental: `POST /api/stash/fetch` with `POESESSID` set uses the website's legacy
   stash endpoint. It may not serve PoE 2 at all.

Importing a tab with an id that already exists replaces it, so re-importing refreshes a tab.

**Pricing.** `valueStash` tries sources in order and the first price wins:
manual overrides you set ("Set price") â†’ poe.ninja bulk prices (currency, runes, fragments, essences,
soul cores, omens...; cached 30 min per league) â†’ trade lookups for identified rares and uniques
(capped per run, default 10, rate limited; stops cleanly if the limit would be hit). Everything is
converted into one currency with poe.ninja's rates.

Uniques have no poe.ninja bulk source any more (its PoE 2 item overview endpoint returns 404), so each
unique gets one trade lookup by name + base type.

**Managing.** Totals per tab and rarity, a "worth listing" list with ready-to-paste
`~price` notes (5% undercut, currency left out since it sells on the Currency Exchange), and a
snapshot after every run so you can see value change over time.

Data is stored as JSON in `.data/` (`.data-mock/` in mock mode), set with `POE2_DATA_DIR`.

The poe.ninja URLs in `NinjaPrices` are configurable. Checked live on 2 Dec 2026: the exchange
overview works for currency, fragments, runes, essences, soul cores, expedition, ritual, delirium,
breach, abyss, uncut gems, lineage support gems and idols; the item overview (uniques) is gone, so
uniques are priced by trade lookups instead.

## Rate limits

All HTTP to GGG and poe.ninja goes through `TradeClient`, which has one `PolicyLimiter` per bucket
(search, fetch, data, stash, ninja). poe.ninja sends no limit headers, so it gets a fixed pace. It reads `X-Rate-Limit-Rules`, `X-Rate-Limit-<Rule>` and `-State` on every
response, stays one hit under each tier, queues requests instead of firing them, adopts the
server's hit count if it is higher than ours (other tools on the same IP), and honours
`Retry-After` on 429. If the next slot is more than 30 s away it fails with `RateLimitedError`
instead of hanging. `GET /api/rate-limit` shows current usage.

## Settings (.env)

| var | default | |
|---|---|---|
| `POE2_USER_AGENT` | `poe2-suite/0.1 (local prototype)` | Put your contact here. GGG asks tools to identify themselves. |
| `POESESSID` | empty | Optional session cookie, only sent to pathofexile.com. Treat it like a password. |
| `POE2_LEAGUE` | `Standard` | Default league. |
| `POE2_DIRECT_LOOKUP` | `1` | `0` = never call trade search; only build the search and open the trade-site link. |
| `POE2_MOCK` | `0` | `1` = generated data, nothing sent to GGG. |

## Caveats

- The trade2 endpoints are what the official site uses; GGG does not document them for third
  parties. Popular tools use them the same way. Keep the rate limiter in the path.
- `ITEM_CLASS_CATEGORY` and stat matching need checking against live data after each patch.
  First live check (local, 2 Dec 2026, Runes of Aldur): all categories and all mod lines of real
  items matched; live stat texts omit the leading `+` that copied text has (`# to maximum Life`
  vs `+87 to maximum Life`), which `StatIndex` now handles.

