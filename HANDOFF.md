# Handoff: poe2-suite (state on 2 December 2026)

This file is for picking the work up on a local machine (Michał's PC, local Claude Code).
Everything below is on `main`. Read `CLAUDE.md` for the short rules; this file has the full picture.

## What this is

Path of Exile 2 tools that share one TypeScript core:

1. **Price checker**: paste an item (Ctrl+C in game), get trade-site prices in the app.
2. **Stash pricer**: import stash tabs, price them (manual > poe.ninja > capped trade lookups), sell list, snapshots.
3. **Build planner**: our **own** calculation engine on game data (not Path of Building), with the full
   passive tree, all items (bases, mods, uniques), skills/supports, and minions as first-class actors.

Deadline: **PoE 2 1.0 launches Thursday 11 December 2026.** The planner must work on 1.0 data on launch day.

## Decisions already made (don't reopen without Michał)

- **Own calc engine.** Michał says PoB has many mistakes. PoB is only an optional cross-check; the
  reference is numbers checked in game. PoB bridge (PR #1, branch `planner-engine`) was closed and is abandoned.
- **Game data is our own extraction** from GGG's patch CDN (`pathofexile-dat`), keyed by game ids.
  RePoE (`repoe-fork.github.io/poe2`) is only a cross-check and the source of trade-site ids.
- **Unique item mods come from poe2db.tw** (they are not in the client files), matched back to mod ids (~96% of lines).
- **Direct trade lookups** from the app (like Awakened Trade), always behind the rate limiter.
  `POE2_DIRECT_LOOKUP=0` gives link-only mode. No OAuth (GGG isn't taking new API apps).
- Stats are always game stat ids + numbers, never English text. The game's stat descriptions decide
  "increased / more / flat" and units. Nothing is silently ignored: unknown stats are reported.

## Layout

pnpm monorepo, TypeScript, Node 22+, pnpm 10 (`packageManager` pins 10.28.0). Tests with vitest.

```
packages/core       @poe2/core     shared logic, no UI
  src/item            item text parser (Ctrl+C text -> ParsedItem)
  src/trade           TradeClient + PolicyLimiter (reads GGG X-Rate-Limit headers), mock trade site
  src/price           stat matching (StatIndex), query builder, price summary
  src/stash           stash import (item texts, GGG item JSON, experimental POESESSID fetch),
                      sources (manual / poe.ninja / trade), valueStash, sell list, snapshots
packages/gamedata   @poe2/gamedata game data: load, extract, build, diff, uniques
  src/dump-spec.ts    which game tables/files the dump pulls
  src/own.ts          builders that turn dumped tables into RePoE-shaped files
  src/psg.ts          passive tree graph (passiveskillgraph.psg) reader
  src/statdesc.ts     stat description parser; translations.ts
  src/uniques.ts      poe2db unique list -> unique mod ids
  seed/               minion-links.json (skill -> minion), monster-varieties.json
  scripts/            fetch, dump, build-data, uniques, update, latest, diff, compare
packages/engine     @poe2/engine   our calculation engine
  src/build.ts        THE CONTRACT: Build in, BuildResult out (change only with a note in docs/workstreams.md)
  src/stats.ts        what each stat id is about (damage, crit, speed...), EXACT_STATS, per-N parsing
  src/mods.ts, sources.ts  ModStore, modifiers with source + stat id (every number has a breakdown)
  src/calc/           hit pipeline, skills + gems/supports, weapons, conversion, ailments, minions, build.ts (calcBuild)
  src/defence/        character (life/mana/attributes), items (AR/EV/ES/block), defence, minion defences,
                      constants.ts (formula constants with source + `verified` flag)
  scripts/            coverage.ts, defence-coverage.ts
packages/import     @poe2/import   build file + `p2s1_` share code, PoB PoE 2 code import,
                      GGG character import, item text -> mod ids (98.5% round-trip on 0.5.5.10)
apps/server         Hono API on 127.0.0.1:8787: price check, /api/stash/*, POST /api/planner/calc
apps/web            React + Vite on :5173: Price check page, Stash page
apps/planner        React + Vite on :5174: tree, items, skills, minions, config, breakdowns, "not calculated"
apps/cli            `pnpm price < item.txt`
docs/engine-plan.md     engine principles, data sources, milestones
docs/workstreams.md     the five planner streams, contract changes, import conventions
.github/workflows/ci.yml        typecheck + tests on PRs and main
.github/workflows/gamedata.yml  "Game data": find patch, dump, build, uniques, reports
```

Local data (all gitignored): `.cache/gamedata/<patch>/` (game data the app reads), `.cache/dump/<patch>/`
(raw dump), `.data/` (stash store; `.data-mock/` in mock mode), `apps/planner/public/data/planner-data.json` (~5 MB bundle).

## How to run

```bash
pnpm install
cp .env.example .env            # set POE2_USER_AGENT with a contact, POE2_LEAGUE (exact league name)
pnpm test                       # offline unit tests: 139 pass, 1 skipped (2 Dec)
pnpm typecheck

pnpm dev                        # price checker + stash UI on :5173, API on :8787
pnpm dev:mock                   # same, generated data, no calls to GGG
pnpm price --league "Standard" < packages/core/test/fixtures/rare-chest.txt

pnpm planner                    # writes the planner data bundle, then API :8787 + planner :5174
```

Game data:

```bash
pnpm --filter @poe2/gamedata update          # whole pipeline locally: latest patch -> dump -> build-data -> uniques -> diff
pnpm --filter @poe2/gamedata update --patch 1.0.0.0
pnpm --filter @poe2/gamedata latest          # print the newest patch version
pnpm --filter @poe2/gamedata fetch           # RePoE export only (fallback / cross-check)
pnpm --filter @poe2/gamedata compare         # our build vs RePoE
pnpm --filter @poe2/engine coverage          # how much of the game's stats the engine understands
pnpm --filter @poe2/import selfcheck         # item text -> mod id round-trip
pnpm --filter @poe2/planner data --dir .cache/gamedata/<patch>   # planner bundle from a specific build
```

Or download what the workflow built instead of running the dump locally:
`gh run download <run-id> -n gamedata-<patch> -D .cache/gamedata/<patch>`
(the workflow uploads `gamedata-<patch>`, kept 90 days; list runs with `gh run list -w "Game data"`).

The planner falls back to an in-browser mock calculator (red **MOCK numbers** badge) when the API isn't running.

## The Game data workflow

`.github/workflows/gamedata.yml` runs on main: every 6 hours (`17 */6 * * *`), **every 15 minutes on
10–12 December** (`*/15 * 10-12 12 *`, UTC), on manual dispatch (optional patch input), and on pushes to
`gamedata-launch`. Steps: find patch (patch server `patch.pathofexile2.com:13060` + CDN) → skip if already
built → dump from `patch-poe2.poecdn.com/<ver>/Bundles2` → RePoE export → build our data → poe2db uniques →
reports (changes vs previous build, vs RePoE, coverage) in the run summary → cache build as the baseline.
Last run on main: 2 Dec 16:48 UTC, green, game version 0.5.5.10.

## Status by part (2 Dec)

| Part | State | PR |
|---|---|---|
| Engine base: game data, stat interpreter, hit pipeline, minion actors | merged | #3 |
| Damage: weapons + local mods, attacks, conversion/gain-as, penetration, ailments/DoTs | merged | #4 |
| Defences, character stats, `calcBuild` | merged, constants unverified | #5 |
| Import: build file, share code, PoB PoE 2 import, GGG character import, item text -> mod ids | merged, live fetch untested | #6 |
| Planner UI | merged | #7 |
| Launch-day game data: own extraction, uniques, patch workflow | merged, workflow live | #8 |
| Price checker | on main since the start, never tested against live trade | — |
| Stash pricer | merged into main with this handoff | #2 |

Coverage on 0.5.5.10: stat uses understood 81.3% on the tree, 60.8% on item mods (defence stats 78.6%).

## Open items (in priority order)

**Needs Michał's PC / the live game** (the cloud can't reach GGG trade or poe.ninja: `/api/trade2/*` returns 403 to cloud IPs):

1. **Live trade test of the price checker.** `pnpm dev` with a real `POE2_USER_AGENT`, paste items of each kind
   (rare, unique, currency, gem). Check `ITEM_CLASS_CATEGORY` and stat matching against live data, and `GET /api/rate-limit`.
2. **poe.ninja PoE 2 URLs** in `packages/core/src/stash/sources.ts` (`exchangeUrl`, `itemUrl`) are guesses. Open them in a
   browser, fix the paths and response shape if needed.
3. **Stash import**: try the experimental `POST /api/stash/fetch` with `POESESSID` (may not serve PoE 2 at all).
4. **GGG character import** (`fetchGggCharacter`, character-window realm=poe2) and **pobb.in** fetch in `packages/import`: untested live.
5. **Defence/base constants** in `packages/engine/src/defence/constants.ts`, all `verified: false`: life per level 12,
   mana per level 4, +2 life per Str, +2 mana per Int, +6 accuracy per Dex, base evasion 27, armour factor 10
   (AR / (AR + 10 × hit)), deflect prevents 40%, max block 75, max res 75 / hard cap 90, quest spirit 100, no default
   resist penalty. Compare with the in-game character sheet (a known character: class, level, attributes, gear),
   update the value and flip `verified`. Repeat on 1.0.
6. **Formulas to check in game** (marked in `BuildResult.unverified`): hit chance (still PoE 1 constants), armour vs hits,
   ailment magnitudes, minion level, minion skills with their own damage numbers (spells, command skills like Shattering
   Roar are "not checked" and left out of best-skill pick).

**Code work:**

7. **Uniques without a match**: ~4% of poe2db lines don't map to mod ids and are kept as text. New 1.0 uniques show only
   their name until poe2db updates (usually within a day). Manual entry in the item editor is the fallback.
8. **Minion links**: `DisplayMinionMonsterType` is empty in PoE 2, so skill → minion comes from `seed/minion-links.json`
   + name matching. The build report lists guessed/unlinked skills; fix those in the seed file.
9. **Planner integration** left from stream D: import (`@poe2/import`) behind server routes and UI, weapon-set points,
   rune sockets, jewel radius. GGG jewel index → socket needs `jewelSlots` from the tree extraction (now extracted; check it's used).
10. **Coverage**: target 80% of stat uses on tree and items by launch; work from `pnpm --filter @poe2/engine coverage`.
11. **Minion planner milestone** (engine-plan Dec 5–9): 10 minion setups checked against in-game numbers.
12. README's first paragraph still describes only the price checker and stash pricer; the planner sections below it are current.

## Launch schedule (Warsaw time, CET)

- **Wed 10 Dec 09:00**: launch dry run. Trigger the Game data workflow by hand (or `update` locally); target is extract + diff +
  coverage in under 30 minutes. The 15-minute patch checks run all of 10–12 Dec (UTC).
- **Thu 11 Dec, 1.0 launch**: when the workflow finds the new patch, read its change report, download the `gamedata-<patch>`
  artifact, `pnpm --filter @poe2/planner data --dir ...`, add the top new stats to `stats.ts`, re-check constants and minions in game.
  1.0 adds Shadow and Duelist and Acts 5–6, so expect a new tree and changed numbers.

## Gotchas

- The scheduled workflow only runs from `main`.
- `pathofexile-dat` and PoB Lua were blocked in the cloud sessions; locally you can run `update` directly.
- poe2wiki answers 403 to automated fetches; poe2db works.
- GGG asks tools to send a descriptive User-Agent with contact info; keep all GGG/poe.ninja HTTP inside `TradeClient`.
- `POESESSID` is a password: only in `.env`, only sent to pathofexile.com, never committed.
- `/mnt/project-files/poe2-suite` in the cloud project is an old copy; GitHub `main` is the source of truth.
