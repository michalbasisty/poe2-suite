# poe2-suite

Path of Exile 2 tools that share one core: the **price checker** and the **build planner engine**.
The stash pricer will reuse `@poe2/core` (item parsing, trade client, pricing).

```
packages/core     shared logic, no UI: item parser, trade API client + rate limiter,
                  stat matching, query builder, price summary, mock trade site
apps/server       small local API (Hono) on 127.0.0.1, serves the built UI
apps/web          React + Vite UI: paste an item, see the price and listings
packages/planner  build planner engine, no UI: runs Path of Building PoE2's calc engine headless,
                  our patch layer on top, full minion reports (every minion, every minion skill)
apps/cli          `pnpm price < item.txt` and `pnpm plan < build-code.txt` from a terminal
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
```

In game, hover an item and press **Ctrl+C** (or Ctrl+Alt+C for roll ranges), then paste it into the UI.

## How a price check works

1. `parseItemText` turns the clipboard text into a `ParsedItem` (class, rarity, base, ilvl, quality,
   sockets, requirements, mods tagged implicit / rune / enchant / explicit / ...).
2. `buildQuery` picks a strategy: uniques by name + base, currency/gems by type, rares and magic
   items by mods. Mod lines are matched to trade stat ids with `StatIndex`, built from
   `/api/trade2/data/stats` (cached on disk for 24 h). Each mod is searched at >= 85% of its value
   (slider in the UI). Mods that don't match any stat are shown and skipped.
3. `TradeClient.search` + `fetchListings` (10 ids per fetch) get the cheapest online listings.
4. `summarizeListings` groups by currency, drops bait/price-fix listings far below the rest, and
   suggests the average of the 5 cheapest. Pass `rates` to convert everything into one currency.

Every result also has `tradeLink`, which opens the same search on the official trade site.

## Build planner

`@poe2/planner` doesn't re-implement PoE 2's maths. It runs Path of Building PoE2's own calc engine
(MIT licensed) headless under LuaJIT, in a separate process, and adds what PoB's UI doesn't show:

- **Every minion, every minion skill.** PoB shows one minion and one minion skill at a time. The
  planner calculates each minion type and each of its skills as the main skill and reports hit
  damage by type (min/max/share), crit chance and multiplier, attack/cast speed, hit chance,
  bleed/ignite/poison, DPS per minion and for the whole pack (count from the minion limit),
  plus life, ES, armour, evasion, resists and movement speed. Count can be overridden per minion.
- **Patch layer.** JSON corrections applied on top of PoB's data the day a game patch lands, with
  a report of which ones PoB has since caught up on or now conflicts with. See
  [packages/planner/patches/README.md](packages/planner/patches/README.md).
- **Build codes** are decoded in TypeScript (PoB's headless mode can't inflate them).

```bash
pnpm pob:fetch                       # clone PoB PoE2 into vendor/ (needs git); install luajit too
pnpm plan < my-build-code.txt        # minion report; --json for the full result
pnpm plan --count RaisedZombie=4 < my-build-code.txt
```

The engine talks line-delimited JSON over stdin/stdout (`packages/planner/src/engine/lua/bridge.lua`),
so the same engine works behind a desktop app or a web server. Methods: `loadBuildXml`,
`newBuild`, `addSocketGroup` (try a gem without a build), `applyPatches`, `summary`, `minions`,
`minionGems`, `minionData`.

Status: the TypeScript side is unit tested with recorded-style fixtures. The Lua bridge has not yet
been run against a real PoB checkout; run `pnpm plan` locally on a minion build to check it.

## Rate limits

All HTTP to GGG goes through `TradeClient`, which has one `PolicyLimiter` per bucket (search,
fetch, data). It reads `X-Rate-Limit-Rules`, `X-Rate-Limit-<Rule>` and `-State` on every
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
- Not yet tested against the live site from this prototype's build environment (network blocked there).
