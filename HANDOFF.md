# Handoff: poe2-suite (state on 2 December 2026)

This file is for picking the work up on a local machine (Michał's PC, local Claude Code).
Everything below is on `main`. Read `CLAUDE.md` for the short rules; this file has the full picture.

## What this is

Path of Exile 2 tools that share one TypeScript core:

1. **Price checker**: paste an item (Ctrl+C in game), get trade-site prices in the app.
2. **Build planner**: our **own** calculation engine on game data (not Path of Building), with the full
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
  src/price           stat matching (StatIndex), query builder, price summary,
                      price sources (manual overrides / poe.ninja / trade lookups)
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
                      GGG character import, item text -> mod ids (99.1% round-trip on 0.5.5.10)
packages/craft      @poe2/craft    crafting outcomes from game data (weight-share chances), line -> mod matching
apps/overlay        Electron + Vite crafting overlay: clipboard watcher, always-on-top panel (Alt+X / Alt+Z; the clipboard is read once per Alt+X press, not polled)
apps/server         Hono API on 127.0.0.1:8787: price check, POST /api/planner/calc, wiki
apps/web            React + Vite on :5173: Price check page
apps/planner        React + Vite on :5174: tree, items, skills, minions, config, breakdowns, "not calculated"
apps/cli            `pnpm price < item.txt`
docs/engine-plan.md     engine principles, data sources, milestones
docs/workstreams.md     the five planner streams, contract changes, import conventions
.github/workflows/ci.yml        typecheck + tests on PRs and main
.github/workflows/gamedata.yml  "Game data": find patch, dump, build, uniques, reports
```

Local data (all gitignored): `.cache/gamedata/<patch>/` (game data the app reads), `.cache/dump/<patch>/`
(raw dump), `.data/` (price overrides and snapshots; `.data-mock/` in mock mode), `apps/planner/public/data/planner-data.json` (~5 MB bundle).

## How to run

```bash
pnpm install
cp .env.example .env            # set POE2_USER_AGENT with a contact, POE2_LEAGUE (exact league name)
pnpm test                       # 147 pass (139 of them offline; the rest need .cache/gamedata) on 2 Dec
pnpm typecheck

pnpm dev                        # price checker UI on :5173, API on :8787
pnpm dev:mock                   # same, generated data, no calls to GGG
pnpm price --league "Standard" < packages/core/test/fixtures/rare-chest.txt

pnpm planner                    # writes the planner data bundle, then API :8787 + planner :5174
```

Game data:

```bash
pnpm --filter @poe2/gamedata run update-data          # whole pipeline locally: latest patch -> dump -> build-data -> uniques -> diff
pnpm --filter @poe2/gamedata run update-data --patch 1.0.0.0
pnpm --filter @poe2/gamedata latest          # print the newest patch version
pnpm --filter @poe2/gamedata verify-client   # compare the installed game's tables with our dump
pnpm --filter @poe2/gamedata repoe          # RePoE export only (fallback / cross-check)
pnpm --filter @poe2/gamedata compare         # our build vs RePoE
pnpm --filter @poe2/engine coverage          # how much of the game's stats the engine understands
pnpm --filter @poe2/import selfcheck         # item text -> mod id round-trip
pnpm test:coverage                           # vitest + v8 line coverage of packages and the planner scripts
pnpm --filter @poe2/planner data --dir .cache/gamedata/<patch>   # planner bundle from a specific build
```

`pnpm --filter @poe2/gamedata verify-client` compares the installed client (E:\steam\...\Bundles2) with the dump table by table.\n\nOr download what the workflow built instead of running the dump locally:
`gh run download <run-id> -n gamedata-<patch> -D .cache/gamedata/<patch>`
(the workflow uploads `gamedata-<patch>`, kept 90 days; list runs with `gh run list -w "Game data"`).

The planner falls back to an in-browser mock calculator (red **MOCK numbers** badge) when the API isn't running.

## The Game data workflow

`.github/workflows/gamedata.yml` runs on main: every 6 hours (`17 */6 * * *`), **every 15 minutes on
10–12 December** (`*/15 * 10-12 12 *`, UTC), on manual dispatch (optional patch input), and on pushes to
`gamedata-launch`. Steps: find patch (patch server `patch.pathofexile2.com:13060` + CDN) → skip if already
built → dump from `patch-poe2.poecdn.com/<ver>/Bundles2` → RePoE export → build our data → poe2db uniques →
reports (changes vs previous build, vs RePoE, coverage) in the run summary → cache build as the baseline.
Last run on main: 3 Dec 10:47 UTC, green, game version 0.5.5.10; the artifact carries `runes.min.json`
(305 runes), `essences.min.json` (86 essences with their game text) and 35 linked minion skills.

Local rehearsal on Windows (2 Dec): `dump` 46 s (871 files, passive graphs included after the
`pathToFileURL` fix), `build` 5 s (602 files, 5152 passives) — the launch-day pipeline fits the 30-minute target.

The RePoE step had been failing since 2 Dec: `pnpm --filter @poe2/gamedata fetch` hits pnpm's own
`fetch` command, which rejects `--out`. It now calls the `repoe` script; verified locally and in the
workflow (0.5.5.10 cross-check runs again).

## Status by part (2 Dec)

| Part | State | PR |
|---|---|---|
| Engine base: game data, stat interpreter, hit pipeline, minion actors | merged | #3 |
| Damage: weapons + local mods, attacks, conversion/gain-as, penetration, ailments/DoTs | merged | #4 |
| Defences, character stats, `calcBuild` | merged, constants unverified | #5 |
| Import: build file, share code, PoB PoE 2 import, GGG character import, item text -> mod ids | merged, live fetch untested | #6 |
| Planner UI | merged | #7 |
| Launch-day game data: own extraction, uniques, patch workflow | merged, workflow live | #8 |
| Price checker | live-tested on 2 Dec (rare with all mods matched, currency via poe.ninja); two matching bugs fixed | — |
| Planner import (build file, p2s1_ code, PoB, GGG character) | server route + UI merged on 2 Dec; PoB verified end-to-end locally | — |
| Crafting overlay (`pnpm overlay`, or `PoE2-Crafter.cmd`) | clipboard watcher, open affixes, per-currency possible mods with weight-share chances, Vaal corrupted implicits, essences filtered by item class and rarity, omens matched by the currency they name, click-to-target expected cost from live poe.ninja prices and a "Check price" peek through the local API; portable build in `overlay-app/PoE2Crafter` | — |

Coverage on 0.5.5.10: 100.0% of stat uses understood in all four reports (see item 10).

## Open items (in priority order)

**Needs Michał's PC / the live game** (the cloud can't reach GGG trade or poe.ninja: `/api/trade2/*` returns 403 to cloud IPs):

1. **Live trade test of the price checker.** Done on this PC, 2 Dec (Runes of Aldur): a real rare
   (Brimstone Ward, 5 mods) priced at ~100 divine from 2 live listings with all mods matched. Two bugs
   found and fixed: `pathname` on Windows broke `.cache` (every rare item failed with ENOENT; now
   `fileURLToPath`), and live stat texts have no leading `+` (`# to maximum Life`) while copied text does,
   so every `+life`/`+resist` mod was unmatched (now indexed and tried both ways). The 0-listing case
   now says so and names the knobs to loosen ("No listings match these filters ... untick same base /
   same ilvl+, lower the mod range"), separately from "listings found, none with a usable price"
   (3 Dec).
2. **poe.ninja PoE 2 URLs** in `packages/core/src/price/sources.ts`: checked live on 2 Dec. The exchange
   overview works for Currency, Fragments, Runes, Essences, SoulCores, Expedition, Ritual, Delirium,
   Breach, Abyss, UncutGems, LineageSupportGems and Idols (Omens is empty but 200). The item overview
   (uniques) returns 404, so `uniqueTypes` is now empty and uniques are priced by trade lookups.
3. **GGG character import** (`fetchGggCharacter`, character-window realm=poe2) is wired behind
   `POST /api/planner/import` {kind:"ggg"} and the planner's Import / export panel, but has not been run
   against a real public profile yet.
4. **Defence/base constants** in `packages/engine/src/defence/constants.ts`. Since 3 Dec the engine reads the
   game's own GameConstants table (`game_constants.min.json`): `maxEvade` (95) and `deflectPrevented` (40)
   are data-backed and marked verified; ailment magnitudes and durations come from the same table via
   `ailmentRulesFrom()`. Still unverified and needing the in-game character sheet: life per level 12,
   mana per level 4, +2 life per Str, +2 mana per Int, +6 accuracy per Dex, base evasion 27, armour
   factor 10 (AR / (AR + 10 × hit)), max block 75, max res 75 / hard cap 90, quest spirit 100, no default
   resist penalty. Compare with the in-game character sheet (a known character: class, level, attributes, gear),
   update the value and flip `verified`. Repeat on 1.0.
6. **Formulas to check in game** (marked in `BuildResult.unverified`): hit chance (still PoE 1 constants), armour vs hits,
   ailment magnitudes, minion level, minion skills with their own damage numbers (spells, command skills like Shattering
   Roar are "not checked" and left out of best-skill pick).

**Code work:**

7. **Uniques without a match**: ~4% of poe2db lines don't map to mod ids and are kept as text. New 1.0 uniques show only
   their name until poe2db updates (usually within a day). Manual entry in the item editor is the fallback.8. **Minion links**: `DisplayMinionMonsterType` is empty in PoE 2, so skill → minion comes from `seed/minion-links.json`
   + name matching. On 2 Dec the seed gained 12 links read from the real dump (mist raven, the three djinns,
   demon magus, spirit vessel, azmerian wolf/swarm, bone/pain offering spikes, wolf pack): linked skills
   27 → 35, guessed 4 → 0. Still unlinked: SoulOfferingPlayer (no soul spike variety exists), SkyfallPlayer,
   AncestralSpiritsPlayer, LightlessStalkerPlayer; the build report lists them.
9. **Planner integration**: done on 2 Dec — `POST /api/planner/import` reads our build file, the canonical
   `p2s1_` share code (the planner no longer has its own base64 codec), PoB codes / XML / pobb.in links and
   GGG characters; the Import / export panel in the planner calls it and shows the import warnings.
   Weapon sets are in: "Clicks" tree / set 1 / set 2 assigns nodes (blue / red ring), "Active set" switches
   the calculation, and `activeTreeNodes()` drops the inactive set and dedupes (imported builds list set
   nodes in both `tree.nodes` and the set).
   Rune sockets are in: gamedata builds `runes.min.json` from SoulCores + SoulCoreStats +
   SoulCoreStatCategories (what a rune gives depends on the item class), the engine applies socketed
   runes in `buildItemStats` once (a stat already present from a mod is not added twice), and the
   planner's item editor has a rune picker with the lines for that item class. The game's "Bonded:"
   bonus is reported in warnings, not applied: only 10 of 240 runes are socket-bound, so the trigger
   is not known. Jewel radius is drawn on the tree from the jewel's own radius stat (base implicit or
   unique mod), via `jewelRadius()` in the planner.
10. **Coverage**: on 3 Dec, **100.0%** of stat uses are understood in all four reports: passive tree    (5,637 uses), item mods (10,298), skill stats (356,450) and every stat description in the client
    (13,617 distinct ids). That number is honest but has three parts: stats a calculation uses, skill
    behaviour switches (0/1, no game text, only inside a skill's stat set: 1,388 — nothing to apply),
    and stats named from their id only ("Unmodelled...", 439 tree / 967 item / 756 skill ids). The
    named-only ones are still listed in the planner's "Not calculated" panel
    (`StatCollector.unknown` includes them), so a new patch's stats keep showing up there instead of
    vanishing. Spell base damage and minion limits are no longer listed: `calc/skill.ts` and
    `calc/gems.ts` read them directly, so they are marked used (`READ_BY_CALC` in `stats.ts`).
    The coverage script prints the counts and the most used not-calculated stats by impact:
    `pnpm --filter @poe2/engine coverage`.

    Under the old definition (no fallback) the split was: normal item mods 100%, tree 91.7%,
    unique-only mods 84.3% — the rest are single-item unique mechanics and ascendancy quirks.

    The installed client (`E:\steam\...\Path of Exile 2`) matches our dump exactly on Mods (16,911),
    BaseItemTypes (5,496), Stats (27,299), PassiveSkills (9,731) and SkillGems (1,191) rows.
11. **Class starts are data, not a guess (4 Dec).** The tree in the client is **one** passive graph
    (`Default`, 5,152 nodes including ascendancies) with **six** roots, evenly spaced on a ring around
    the centre; the twelve classes in `Characters` map onto them in pairs. Confirmed from the client
    itself, not only from our attribute-folder heuristic: `Characters.StartingPassive` points into
    `StartingPassiveSkills`, whose rows are `Marauder2`, `Ranger2`, `Witch2`, `Duelist2`, `Templar2`,
    `Shadow2`, each holding two opening passives. Witch and Sorceress share the row, as do
    Warrior/Marauder, Ranger/Huntress, Mercenary/Duelist, Monk/Shadow and Druid/Templar.
    The planner labels every start with its class pair, shows the pair in the class menu, and a start
    node's tooltip lists its opening passives (`apps/planner/test/starts.test.ts`).

    **Shared position does not mean shared passives.** A node's name and stats can be replaced per
    class by `ClassPassiveSkillOverrides` (61 rows in 0.5.5.10) and per ascendancy by
    `AscendancyPassiveSkillOverrides` (13 rows, all Abyssal Lich). The replacement is a `PassiveSkills`
    row that is *not* in the graph: the node keeps its hash, position and links, and only the payload
    changes. That is why the Witch's Intelligence start reads "Spell and Minion Damage" while the
    Sorceress's identical node reads "Spell Damage" — the user's in-game report was right and the
    earlier "this must be PoE 1" conclusion in this file was wrong.
    Counts: Witch 23, Huntress 18, Druid 20 (61 rows); 59 of them sit on nodes the tree actually
    draws — two Druid sources (55194, 19680) are on no tree the client ships, so there is nothing to
    swap. Never key these by class index (it
    moves between patches) and never hardcode the numbers: both the affected nodes and the values
    change per patch (4739's variant is 8%/8% in the 0_4 tree export, 10%/10% in 0_5).

    Implemented: the tables are in `DUMP_TABLES`, `buildPassiveTrees` writes `class_variants` /
    `ascendancy_variants`, `normaliseTree` attaches them to the node as `variants` /
    `ascendancyVariants`, and `passiveFor()` (`packages/engine/src/sources.ts`) resolves class →
    ascendancy → base for `calcBuild`, `addTree` and the planner (`nodeView`).
    A swap carries more than text: `kind` and `grantedSkill` too, because the game changes those as
    well — Raw Power, Rapid Recharge and Vile Wounds are **notables for other classes but small nodes
    for Witch**, Energy Shield Delay becomes the **notable** Minion Life, and Abyssal Lich's Price of
    Power grants a triggered skill. Missing this made the canvas draw the wrong size and dropped the
    granted skill from the Skills tab.
    Tests: the Witch's zombie gains 10% increased damage from node 4739 while the Sorceress's does not
    (`packages/engine/test/engine.test.ts`), the same node gives the Witch's Raise Zombie 10% more DPS
    through the real `calcBuild` (`packages/engine/test/defence.test.ts`), the extraction is covered
    from a synthetic `.psg` in CI (`packages/gamedata/test/own.test.ts`), and the planner bundle
    carries both payloads (`apps/planner/test/planner.test.ts`). Checked in the running planner with
    the extracted 0.5.5.10 data: hovering the Witch start prints "Opening passives: Energy Shield,
    Spell and Minion Damage"; the same hover as Sorceress prints "…Spell Damage", and searching
    "Living Death" finds 2 nodes for Witch and none for Sorceress.
    Verified against the client: `pnpm --filter @poe2/gamedata verify-client` matches the installed
    game on all 8 checked tables after the re-extraction, and every variant in the bundle equals its
    raw `ClassPassiveSkillOverrides` / `AscendancyPassiveSkillOverrides` row (59 + 13, no extras).
    `pnpm --filter @poe2/engine coverage` counts variant stats now: 1437 distinct tree stats, 100% of
    uses understood, 0 unknown.
11b. **Minion planner milestone** (engine-plan Dec 5–9): 10 minion setups checked against in-game numbers.
11c. **Craft: capacity is the item's after the currency (4 Dec).** `addOutcome` asked the *current*
    rarity for open slots, so Transmutation disappeared for every Normal item and Regal for a Magic
    item with one prefix and one suffix — both have no room *before* the currency, plenty after
    (`CurrencyItems` row 11: Transmutation -> Magic with one modifier; row 24: Regal -> Rare and adds
    one). The result rarity's capacity is used now; tests cover the full Magic robe (Regal offers the
    remaining life prefix `p2`) and a Normal robe (Transmutation present, chances sum to 100%). The
    50/50 prefix/suffix-first assumption is still unverified against a live roll.
11d. **Price summary counts sellers, not listings (4 Dec).** Ten cheap copies from one account used to
    set the estimate (100 exalted market, ten listings at 1 from one seller -> suggested 1, "high
    confidence"). The outlier test now compares against the whole set instead of the next few
    listings, so a block of bait prices can no longer hide behind itself, and the estimate takes one
    price per account; confidence is based on distinct sellers (>=10 high, >=4 medium).
    `CurrencyStats.sellers` is new. Still open from the same review: rejected listings can inflate
    confidence, and a legacy stash override can reappear after "clear" (fallback to the unprefixed key
    in `sources.ts`, clear deletes only the league key in `stash-routes.ts`).
12. README rewritten on 3 Dec around runnable examples (dropped this item).
12b. **Deferred from the 4 Dec review (known, not fixed):** ailment damage is derived from the
    already-increased hit and applies generic increased damage and enemy resistance a second time
    (`packages/engine/src/calc/ailments.ts`), and misses are not taken into account for application
    chance — this needs in-game numbers before changing, so it stays in `BuildResult.unverified`.
    PoB export does not write `extraStats` (mods kept as text) or ascendancy pick-one choices; the
    import path warns about both, the export does not.
11e. **Rotation DoT no longer stops at the cycle end (4 Dec).** A burn applied near the end of a
    repeating cycle was clipped at the cycle's end, so its DPS depended on where the cycle began (an
    unbounded burn cast at 1 s of a 1.5 s cycle counted 0.5 s instead of the full cycle). The damage
    now uses the in-cycle burn time including the tail that runs into the next cycle; the drawn bars
    still show this cycle's runs.
11f. **An unnamed rare no longer disappears on PoB export (4 Dec).** PoB reads two header lines for a
    rare or unique (name, then base); when the item had no name of its own only the base was written,
    so the reader took `Item Level: 80` as the base and dropped the item with "Unknown base". Both
    lines are written now, with a round-trip test (`packages/import/test/pobexport.test.ts`).
11g. **Chaos Inoculation is applied (4 Dec).** The keystone carries a behaviour flag
    (`keystone_chaos_inoculation`), not a stat with a value, and the engine ignored it: a CI character
    showed ordinary life and 0% chaos resistance. The 0.5.5 text is "Maximum Life is 1; Immune to
    Chaos Damage and Bleeding", so the defence block now sets life to 1 and reads chaos resistance as
    100%, with a breakdown naming the keystone. Bleeding immunity is not modelled (we don't compute
    bleed damage taken). Tested with the keystone node in the mini tree
    (`packages/engine/test/defence.test.ts`).
11h. **Minion skill damage (4 Dec).** Three defects made a minion build read 0 or Infinity:
    - a skill with no cast or attack time (triggered/instant) produced `1/0` DPS — now it has no
      sustained rate and is left out of the "best skill" choice;
    - a skill flagged `base_deal_no_damage` (a bubble, a well, an offering) borrowed the minion's
      plain physical hit, so utility skills dealt damage and could become the best one — now they are
      0 and marked "deals no damage";
    - a skill carrying its own damage numbers (minion spells, command skills such as the djinn's
      Navira's Fracturing) was excluded entirely, so a minion whose whole kit is such spells showed
      no DPS. It is calculated from those numbers now, flagged `unverified`, and only chosen as the
      best skill when nothing better exists.
    Known limit: those numbers are the skill's base row, not scaled with the minion's level, so they
    are a floor (Navira shows ~11 DPS at level 97). Scaling needs the game's per-level minion skill
    formula, which is not established yet; the planner shows an "unverified" tag and a warning.
11i. **Skill damage over time (4 Dec).** Contagion and its family state
    `base_chaos_damage_to_deal_per_minute` instead of a hit, so they read 0 DPS. The engine now turns
    that into damage per second, scaled by damage-over-time and the skill's own tags (spell damage
    applies when `spell_damage_modifiers_apply_to_skill_dot` is set) and reduced by enemy resistance.
    Contagion at gem level 20 reads ~94 DPS instead of 0. Refresh uptime is assumed at 100%.
11j. **Bonded rune lines are modelled (4 Dec).** "Bonded" is not a two-rune rule: it is the Shaman
    notable **Wisdom of the Maji** (`ascendancy_shaman_gain_additional_socketable_mods`) that switches
    the Bonded lines of socketed runes and idols on. The engine warned that bonded was "not modelled"
    and dropped it; it now applies the rune's `bonded` stats for the item's class when that notable is
    allocated. Checked on 0.5.5.10 with a Desert Rune in a body armour: fire resistance is the same,
    life 42 -> 62 and mana 64 -> 84 with the notable.
11k. **PoB's upper-case rarity is accepted by the item-text parser (4 Dec).** The game writes
    `Rarity: Unique`, PoB writes `Rarity: UNIQUE`; only the first parsed, so pasted PoB items came back
    as "Not an equippable item (rarity Unknown)". Both cases (and Normal, Magic, Rare, Currency, Gem)
    are accepted now, and a unique's text resolves to its base with its mods.
11l. **Data wiki (4 Dec).** `GET /wiki` renders everything the extraction carries — keystones (with
    whether the engine acts on them), passive nodes including the per-class versions, ascendancy nodes,
    gems, item bases, uniques, runes, modifiers, essences, omens and game constants — as one
    self-contained searchable page (33,699 entries on 0.5.5.10, 4.3 MB, generated from the same
    `GameData` the tools load, so it cannot drift). Linked from the web header and the hub menu
    (`Ctrl+4`). Searching "Spell and Minion Damage" shows the 8% nodes with both their base text and the
    Witch's own version. It is generated per request, not stored as a file, so a patch never leaves it
    stale; `apps/server/src/wiki.ts` holds the model and the page.
11m. **Keystones are no longer silent (4 Dec).** Auditing the tree the way CI was found: of the 33
    keystones on the main tree, **only Chaos Inoculation and Iron Reflexes had any behaviour**; the
    other 31 were named in `stats.ts` as a `Keystone` modifier, which meant the engine ignored them and
    nothing appeared in "not calculated" — the exact CI failure mode.
    - Iron Reflexes is implemented: "Converts all Evasion Rating to Armour" (0.5.5 text), applied after
      both pools are finished so the conversion does not feed evasion increases twice. Checked on real
      data: evasion 214 -> 0, armour 216 -> 430, breakdown names the conversion.
    - every other `keystone_*` id is now deliberately absent from the naming table, so it falls through
      to `UnmodelledKeystone<Name>` and shows in "not calculated" with the node's name. Allocating Blood
      Magic, Zealot's Oath, Avatar of Fire and Mind over Matter lists them there instead of pretending
      they work. (Keystones still to implement: Zealot's Oath, Crimson Assault, Ritual Cadence, Dance
      with Death, Unwavering Stance, Avatar of Fire, Glancing Blows, Oasis, Affinity, Giant's Blood,
      Vaal Pact, Eternal Youth, Conduit, Heartstopper, Primal Hunger, Necromantic Talisman, Trusted
      Kinship, Blackflame Covenant, Resolute Technique, Ancestral Bond, Mind over Matter, Elemental
      Equilibrium, Hex Master, Wildsurge Incantation, Scarred Faith, Blood Magic, Pain Attunement,
      Bulwark, Eldritch Battery, Lord of the Wilds, Hollow Palm Technique.)
    Audited with the imported build's items: bases (Sapphire/Time-Lost Sapphire ring, Transcendent
    Life/Mana Flask, Thawing Charm, Luxurious Slippers, Azure Amulet, Ornate Belt) resolve; uniques
    Andvarius and Ventor's Gamble come from `extracted/uniques.json` with their mods (Ventor's
    negative "(-25-25)% reduced Rarity" line is the one line the unique data itself leaves unmatched);
    flasks and charms are still left out with the explicit "only apply while used" warning.
11n. **Review round on the 4 Dec work (5 Dec).** Fixed what the review found, in the smallest shape:
    - the overlay lost the first item after launch in the normal hub path: `Alt+X` created the panel and
      sent the item before its page could receive it, and `lastText` then blocked a resend. The text read
      at the key press is kept and handed over on `did-finish-load`; no second clipboard read, no timer.
      The three panel strings that promised "updates itself" now say to press `Alt+X`.
    - ascendancy swaps are keyed by the Ascendancy row id (`Witch3b`); GGG/PoB imports carry the display
      name, so extraction now emits both keys and `passiveFor` resolves either. The planner stores the
      tree group id (`Witch3`) and Abyssal Lich has no start node, so the planner cannot pick it, and a
      GGG character import cannot resolve that class at all yet (`resolveClass` matches an ascendancy
      start node, and none is named "Abyssal Lich"); a PoB build that carries the name does get the swap.
      A test pins the row id, the display name and the group id that must not match, and the mini
      fixture now mirrors the client's key instead of hiding it.
    - the price reference is now the median of *seller* prices, so a cheap block that is most of the
      page cannot move the number it is judged against (12 copies at 1 from one account against five
      sellers at 100 now gives min 100, suggested 100, confidence medium).
    - two characters in `packages/craft` had been re-encoded into mojibake by a PowerShell round-trip
      (`—` and `·`); restored.
    - `CurrencyStats.sellers` is filled in the stackable summary too, the skills panel reads a node's
      granted skill through `nodeView`, `allStatIds()` counts variant stats, the wiki's applied-keystone
      list comes from `APPLIED_KEYSTONES` in the engine instead of a copy, and `MinionSkillDetail.note`
      is recorded under Contract changes in `docs/workstreams.md`.
    Declined: averaging a seller's median instead of their cheapest (cheapest is the price you can pay);
    clearing a base `grantedSkill` with a variant that has none (JSON drops `undefined`, so it would need
    a null marker for a case no data has); caching the wiki page (local tool).
11o. **Checked against the real starypijany_vaal character (5 Dec).** The user's poe.ninja profile gives
    the numbers the game shows for their Sorceress (Disciple of Varashta, level 96): **Life 1, Energy
    Shield 18,711, chaos resistance 100%** — Chaos Inoculation is on, and our engine on their tree gives
    **life 1 / chaos 100%** too, so that complaint is answered with their own character.
    Their build's `.build` file (GGG's planner format, what poe.ninja's "Export Build Planner file"
    produces) is now an import format: `importBuildPlanner` maps passive **ids** to hashes and gem item
    paths to the skills they grant, derives the class from the ascendancy id, and says what the file
    does not carry (no items, no level — level 90 assumed, gems level 20). The pasted PoB code fails its
    zlib checksum even in the original paste, so this file is the reliable path today.
    On their build: **125 of 129 passives map**; the other four (`energy_shield30` "Calibration",
    `energy_shield4_`, `energy_shield1`, `energy_shield2_`) are rows in `PassiveSkills` whose graph ids
    (21935, 33914, 57776, 60013) are **not in the 0.5.5.10 client graph at all**, not even as
    connections — poe.ninja's export is built from a slightly different tree snapshot, so nothing is
    missing on our side, those four simply cannot be placed.
    DPS comparison, ours without items and at gem level 20 against the site's numbers:
    Skeletal Brute 1,354 vs 8.8k, Sniper 1,287 vs 5.8k, Reaver 547 vs 1.5k, Contagion 145 DoT (site
    shows a DoT figure), djinns 96 and 48 vs **67k and 19k**. The physical minions are off by the gear,
    gem levels and quality the file cannot carry (ES 211 vs 18,711 shows the scale); the djinns are off
    by ~700x, which is the own-damage minion scaling gap in 11h, now measured.
11p. **Price the hovered item with one key (5 Dec).** `Alt+D` sends a single Ctrl+C to the focused window
    (the game) and opens the panel with the price — the Awakened-PoE-Trade gesture, without their
    dependency on native input modules: the copy is one `SendKeys` from a hidden PowerShell, invoked by
    the user's hotkey, one action per press, and the clipboard is read once 260 ms later. `Alt+X` keeps
    working as "read what I already copied". Nothing polls; a second item needs a second press.
    Not verifiable here: the copy only happens when the game has focus, which this session cannot drive.
11q. **Overlay redesign, first step (5 Dec).** A Stitch project ("poe2-suite overlay redesign") was
    created from `DESIGN.md` and one overlay screen generated (brass on soot, 420 px panel: item header,
    price verdict with confidence, matched-mod rows, currency chips, hotkey footer). The generated image
    cannot be pulled through this session (its download needs Stitch's own sign-in), so the design stays
    in Stitch for review; 11r is what was built from that direction.
11r. **The redesign, done and checked against the running app (5 Dec).** The user picked a whole-suite pass.
    - **Overlay (the in-game panel) now has the Stitch anatomy**: serif rarity-coloured item name with a
      rarity chip, one plate for the verdict (big mono brass number, confidence badge, listing count,
      re-check button), mod rows that say `matched` / `not on any mod` on the right, currency chips
      numbered with their `1–9` key, and a small-caps hotkey footer (`Alt D price`, `Alt X hide`,
      `Alt Z clicks`, `1–9 currency`). Verified by running the real Electron panel against the live API
      and screenshotting it: an item copied to the clipboard, `Alt+X`, and the panel showed `~15 divine`,
      `LOW`, `13 listings · relaxed`, four matched mods and priced currency chips — all from one press.
    - **It now prices on load.** The verdict is the point of the panel, so a new item is priced as soon
      as the clipboard hands it over (`Alt+D`/`Alt+X` are the only ways it changes, so this is still one
      rate-limited request per press). The button became `Re-check`.
    - **Web (price check)** got the shell it never had: the input and settings sit on one plate, two
      columns above 900px and stacked below, with a lead line under the title and a "How it works" panel
      in place of the empty page below the textarea. At 390px the nav no longer wraps the wordmark or
      pushes a page-wide horizontal scrollbar.
    - **One palette**: `DESIGN.md`'s colour table carries the values that shipped (deeper page, lifted
      panels, brighter text, warmer brass) and documents the overlay's alias names, so the contract file
      is true again.
    - **Not changed, on purpose**: the planner's shell (topbar, tabs, tree canvas, stats sidebar) already
      follows the same vocabulary and its screens are dense tools, not brochure pages; rewriting the tree
      view for looks would risk the one screen that must stay exact. Screenshots of all three surfaces
      are in `.openchamber/screenshots/`.
11s. **The league field was unclickable, and that is why it could not be changed (5 Dec).** The title bar
    is the window's drag region (`-webkit-app-region: drag`), and only `.top button` was excluded from
    it. The league input therefore started a window drag on every click and never took focus — typing
    went to whatever window was behind. Every control in the bar is now `no-drag` (inputs, selects,
    links), with `user-select: text` so the text is selectable. Proven through Electron's own debugger
    (CDP) rather than by eye: computed `-webkit-app-region` on the input is `no-drag`, a dispatched click
    makes it `document.activeElement`, and typing replaces the value. The chosen league is also written
    to `localStorage` now, so it survives a restart instead of snapping back to Standard, and the field
    has hover/focus states so it reads as a control rather than a label. The control itself is a
    `<select>` on both surfaces (overlay and price page) filled from the leagues the
    trade site reports, including the current one so a saved league never renders blank — there is no
    free typing left to get wrong.
11t. **Craft no longer renders as a phone strip in the hub window (5 Dec).** The hub (the tools in one
    window) loaded the overlay's page for Craft, and that page is a 430 px panel, so in a 1400 px window
    it sat as a narrow column in the middle of nothing. In hub mode the same tool now gets a desktop
    layout: the panel keeps its 430 px form on the left and the outcome detail (omen cards and the
    "can add" chance table) fills the rest; below 900 px it falls back to the single column the overlay
    uses. The overlay itself is untouched — one grid, `inHub` decides. Checked in the running hub: two
    columns at full width, `display: flex` and one column at 760 px via device emulation.
11u. **The overlay build no longer dies on a Windows file lock (5 Dec).** `vite build` empties
    `apps/overlay/dist` first, and on Windows anything holding that folder — the overlay or hub running
    from it, an Explorer window, an indexer — makes that `rmSync` fail with `EPERM` before a single file
    is written. `emptyOutDir` is off now: the build writes its content-hashed assets alongside whatever
    is there, and `index.html` is rewritten each time, so nothing served ever points at a stale file.
    Reproduced and verified: with a process parked inside `dist/assets` (the condition that blocks the
    deletion) a build now succeeds in ~0.7 s; the same state produced the reported EPERM before.
11v. **The stash pricer is gone (5 Dec).** Without GGG's stash API the tool was a manual paste box that
    nobody would use, so it is deleted rather than hidden: the web page, its nav entry and `#stash`
    deep link; the overlay's Stash tab, `StashView` and the `stash` / `value-stash` IPC; `GET /api/stash`,
    `POST /api/stash/import|value|fetch`, the snapshot history and the overrides the page wrote; and
    `packages/core/src/stash/` with its tests, fixture and `item/from-api.ts`.
    What remains of that module is `packages/core/src/price/sources.ts` (manual overrides, poe.ninja,
    trade lookups), which the price checker itself uses for stackable items, with `StashItem` narrowed to
    a `PricedItem` that no longer carries a tab. Its tests moved to `packages/core/test/sources.test.ts`;
    229 tests pass. Entries below that describe the stash pricer are history, not current state.
11w. **One palette, one file (5 Dec).** "Why does the UI change between the apps" had a concrete cause:
    each of the three stylesheets declared the colour tokens by hand (`:root` copied three times), the
    wiki had a fourth copy inline in the server, and the plate shadow, the base sizes and several control
    colours had already drifted apart — the planner's `--shadow` was shorter than the web's, the overlay
    had no `--shadow` at all, and the price view still used the pre-tooltip `.quote` block. Now
    `packages/ui/tokens.css` holds the palette, the material (plate/engraved gradients, noise, shadow) and
    the type stacks; all three apps `@import` it and keep only their old names as aliases (`--gold` in the
    overlay, `--border`/`--panel2` in the planner), and the wiki inlines the same file at render time.
    Leftover palette hexes in the planner, web and overlay now point at tokens; the price tab was rebuilt
    with the same rules/verdict inset as the craft tab, and the planner's tabs are uppercase like the
    other two strips. Verified: all three build, every `var(--x)` in the three stylesheets resolves
    against tokens or a local alias (`check-vars`), the rendered overlay reports the shared values
    (`--bg` #080706, `--gold` #c8a86a, the plate gradient), and screenshots of the price tab, planner and
    wiki after the move. What still differs between apps is deliberate: 12.5 / 15 / 14 px base size for a
    430 px panel, a page and a dense tool.
11x. **Engine sweep across many builds, and two defects it found (5 Dec).** 384 builds — 12 classes, each
    ascendancy, 8 damage skills (spell / bow / mace / staff / DoT / minion), with the weapon each skill
    needs — computed with no errors and no NaN/Infinity, and the directional checks hold: 40 damage
    notables take Fireball from 250 to 405 DPS, 40 life notables take life from 1110 to 1163.
    Base damage was checked **against the game table, not against the engine**: reading
    `GrantedEffectStatSetsPerLevel` directly gives Fireball 224-336 (avg 280) at gem level 20, Ice Nova
    131-196 (164), Spark 11-216 (114), and `calcBuild` reports exactly those average hits (ratio 1.000).
    Two defects were found and fixed:
    - **A support was applied to any skill, whatever its types.** Brutality (an attack support) linked to
      Fireball cut its DPS by half; the game refuses the link outright. `supportFits` now requires the
      support's hard types (Attack / Spell / Minion / CrossbowAmmoSkill) and at least one shared keyword,
      and `calcBuild` reports the refused supports in `warnings`. Minion gems are deliberately exempt:
      their supports modify the minion's own attacks (Brutality on Raise Zombie is legitimate).
    - **An attack with no weapon disappeared from the results silently.** It now says so in `warnings`.
    Not done: a Path of Building cross-check. PoB for PoE 2 is installed (`E:\Path of Building Community
    (PoE2)`) but that build has no `HeadlessWrapper.lua`, no Lua interpreter and no headless flag, so its
    numbers cannot be extracted without driving the GUI; the game-table check above stands in for it.
    The real imported character still reports life 1, chaos 100, ES 211 (no gear) as before.
11y. **A stat that nothing reads is now listed, not silent (5 Dec).** The sweep only compared numbers, so
    it could not see the bigger gap: of 1153 notables, **652 changed nothing at all** on a probe with a
    spell, a melee hit, a bow hit, a DoT and a minion. Splitting them showed why — 1125 of their stats are
    *interpreted* into modifiers, but nothing in the calculation ever asks for those modifier names
    (`CurseLimit`, `AilmentSpeed`, `Threshold`…), so they vanish without a trace.
    `ModStore.matching` now records every modifier name a calculation asks for, `calcBuild` clears that at
    the start and, at the end, adds every interpreted stat whose modifiers were never read to
    `notCalculated`. Same probe, same data: **582 → 292** notables that do nothing, because 290 of them
    are now reported for what they are. With a full rare gear set and all 8 conditions enabled, **251**
    still change nothing and say nothing — the worklist, by size: `damage_+%` 19, `attack_damage` 15,
    `critical_strike` 13, `evasion_rating` 13, `movement_speed` 12, `accuracy_rating` 12, `mana_regen` 12,
    `life_regen` 11, plus systems the engine does not have at all (companions, totems, area, reservation,
    stun/ailment thresholds, light radius). A bare build gets 1 entry and the imported character 77, so
    the panel stays readable.
    A test pins the mechanism: `modReads` records the names a `sum` asked for (231 tests pass).
11z. **Every passive notable is covered: 1153 of 1153 (5 Dec).** `pnpm --filter @poe2/engine nodes`
    allocates each notable on a level-90 Witch with rare gear (life, ES, armour, deflection, regen, res,
    block), a two-handed mace and a bow, and five skills (spell, melee, bow, DoT, minion), with the node's
    own conditions switched on, and asks one question: did a number change, or is the stat reported?
    **560 change a number, 593 are reported, 0 do neither.** Three fixes got it there:
    - `splitStatId` called any tail a condition, so `damaging_ailments_deal_damage_+%_faster` waited for a
      switch named "faster" and `elemental_damage_reduction_%_from_evasion_rating` for "from evasion".
      A tail is now a condition only when it reads like one (`if_`, `while_`, `when_`, `on_`, `against_`,
      `vs_`, `during_`, …); otherwise the whole id is the stem, which is looked up and, failing that,
      reported.
    - `calcBuild` reports a stat whose modifiers were never *applied* (condition off, keywords not met),
      not only ones never read — `modApplied` keys on stat+name+type+value+condition+keywords.
    - A passive the user allocated whose stats the engine deliberately ignores (`cannot_be_*`, archon
      grants, remnant bookkeeping) is reported; item and gem plumbing stays quiet.
    Also exposed the block cap (`defence.maxBlock`), which the calculation already computed and threw away.
    The same contract runs over item mods (`pnpm --filter @poe2/engine mods`, now a gate too): 8127 item
    mods, each on a base its id or spawn tag names and whose values it can scale, with a baseline gear set,
    a weapon, a spell/melee/bow probe, the damage split in the comparison and an enemy that resists the
    elements — **2821 change a number, 5209 are reported, 94 are applied with nothing to scale, 2 are
    metadata, 1 is already the base's own implicit, 0 are silent**. Getting there was mostly fixing the
    harness, and each fix was a real lesson about the engine: the main-skill DPS misses every secondary
    skill, a conversion keeps the total so it only shows against a resisting enemy, a weapon-local mod
    needs a weapon the attack can swing, an item mod that is also the base's implicit changes nothing.
    Runic Ward is now in the result (`defence.ward`, absorption order not modelled) because six ward
    mods were applied with nowhere to show.
    Watch out: a script that imports both `../src/x.ts` and `@poe2/engine` loads `stats.ts` twice, and the
    exact-stat registry filled by the defence modules goes missing — that produced a phantom silent node
    until the imports went through the package entry point.
13. **Planner item comparison** (3 Dec): in the Items tab, "Compare with a copied item" reads a candidate
    from the clipboard (or a text box when the browser blocks clipboard reads), calculates the build with
    the candidate in that slot through the same calc path as the sidebar, and shows Now / After / Change
    for DPS, life, ES, mana, armour, evasion, spirit and the four resists. Nothing is equipped until
    "Use it". Verified in the browser on a PoB-imported Witch (a body armour into Weapon 1: life +47,
    ES +421, fire res +28).
14. **Planner rotation tab** (3 Dec): a time budget for a sequence of skills. `rotationOf()` in
    `packages/engine/src/calc/rotation.ts` charges every use its own cast/attack time (from the skill's
    own rate), sums hit and DoT damage per cycle, and reports the cycle's average DPS next to the
    sidebar's "everything at 100% uptime" number. `BuildSkillGroup.usesPerCycle` (additive, optional)
    sets how often a skill is used; order is the Skills list order. Minion skills are reported apart
    ("always attacking, not scheduled") because their damage does not come per summon. DoTs run for their
    own duration from the game's constants (`SkillResult.dotDuration`, the longest ailment), so a cycle
    longer than the DoT shows the gaps instead of free damage. The tab draws a timeline (a block per use,
    a band per DoT window) and states its assumptions: no cooldowns, no mana/spirit limits, enemy stays
    inside the damage. Verified on a four-skill test build: 3 s cycle, 645 damage, 215 DPS vs 628 sidebar,
    minions +2,956; two Fireball uses gave a 4.2 s cycle and 944 damage.
16. **Sharing builds (3 Dec):** poe.ninja cannot be pushed to — its build pages come from public ladder
    characters, and its builds/profiles API is closed (the project does not touch it). The planner's
    **Import / export** now offers **Copy share link** (the `p2s1_` code in the URL hash; the planner
    loads it on open and clears the hash) and **Make PoB code** (`packages/import/src/pobexport.ts`,
    XML → zlib → base64 over our game ids and item text), next to the existing JSON download.
    `pobexport` is round-trip tested against our own PoB importer with the mini game data
    (`packages/import/test/pobexport.test.ts`: class, level, ascendancy, tree, weapon sets, attribute
    choices, gems/supports, enemy config, item base and mod ids) and checked on the real planner bundle
    through `POST /api/planner/import` (Witch/Necromancer, Fireball, item mod `IncreasedLife1`).
    Socketed runes and soul cores travel by name (`Rune: Desert Rune`) and come back as the same base
    ids; the packaged overlay (`pnpm --filter @poe2/overlay package`) was rebuilt with the new design.
17. **Design system (3 Dec):** `DESIGN.md` at the repo root is the contract for all three surfaces:
    tokens (warm near-black, one brass accent, damage colours only in the planner), type (Palatino
    stack for names, Segoe UI Variable for controls, Cascadia/Consolas for numbers, tabular figures),
    spacing 4/8/12/16/24/32/48, radius 4/8/12, the metal-edge shadow, interaction states, motion
    (140ms, reduced motion honoured) and accessibility constraints. Every `style.css` starts with the
    same token block; `CLAUDE.md` says to add a token before using it. Screens reworked against it:
    price check (item head spans the width, verdict beside searched mods, listings full width, price as
    a mono hero), stash (plates, chips, tab bars, sell list), planner (topbar, tabs, slots, editor,
    rotation cards, tree help folded into a `details`), overlay (same palette and fonts). Accepted debt
    and the skipped React dev-tooling gate are recorded in DESIGN.md §9.

18. **Overlay has all three tools (3 Dec):** the in-game panel now has **Craft / Price / Stash** tabs.
    Price runs the same `/api/price-check` through the main process and shows the suggested price,
    confidence, listings and the trade link; Stash reads `/api/stash` + snapshots and can re-price
    through `/api/stash/value`. Both go through new IPC (`stash`, `value-stash`) so the renderer keeps
    no network access. The `1-9` currency keys only act on the Craft tab. The packaged overlay was
    rebuilt and smoke-captured on all three tabs.

19. **Install and test path (3 Dec):** one click. `Start.cmd` checks Node (opening nodejs.org if it is
    missing), enables pnpm through corepack, and on a fresh checkout runs the setup itself: `pnpm
    install`, `.env` from the example, game data when `.cache/gamedata` is empty, the planner bundle +
    build, the web build, the packaged overlay, typecheck and tests. It then puts "PoE 2 tools" on the
    desktop and starts the API + built web on 8787, the planner preview on 5174 (Vite
    `preview.proxy` forwards `/api`), and the overlay, writing `.data/pids.json`. Later runs skip all of
    that and start in seconds. `Setup.cmd` re-runs the full setup with the contact-email prompt
    (`-Contact`, `-Quiet` for scripts); `Stop.cmd` kills the three process trees; `POE2_NO_BROWSER=1`
    keeps the launcher quiet. `pnpm smoke [craft|price|stash]` drives the packaged overlay through its
    smoke hooks and fails on a missing or tiny capture. `TESTING.md` has the three passes (automated,
    no-game on mock data with fixture paths, in-game) and the pass criteria table. Stopping is
    resilient: the id file is cleared of the read-only flag, falls back to `%TEMP%` when `.data` cannot
    be written (ACLs, a stale directory in its place), and `Stop.cmd` sweeps anything from this checkout
    still holding 8787/5174 plus the overlay. Starting while an instance is already up says so and
    exits instead of failing on the port; a named mutex stops two windows from setting up at once (the
    cause of pnpm's `EPERM ... _tmp_...`); the install clears stale `_tmp_*` files, runs
    `--frozen-lockfile` first and retries a plain install twice before printing what to do.

20. **One window, and a planner that finds the engine (3 Dec):** `PoE2Crafter.exe --hub` opens a normal
    framed window on the local web app (price check / stash) with a menu: Tools → Planner (`Ctrl+2`),
    Tools → Price check (`Ctrl+1`), Overlay → show/hide. `Start.cmd` launches it with the overlay panel
    in the same process, so the tools no longer open as browser tabs; the browser is only a fallback
    when the packaged app is missing. The planner no longer pins itself to mock numbers after one failed
    request (the usual case: the page loads before the API is up): every calculation retries with a 3 s
    backoff, and while on mock it retries by itself every 5 s, so starting the API switches an open
    planner to real numbers without a reload. `package.mjs` closes a running panel before repackaging
    instead of failing with EPERM. Range sliders use the brass accent.

21. **League can always be changed (3 Dec):** the price page and the overlay had league `<select>`s built
    from `/api/leagues`; when GGG rate-limited that call the list came back empty and the control showed
    only Standard. `/api/leagues` now answers with the last successful list (24 h) or the known leagues
    when the trade call fails, and all three league fields (price, stash, overlay) are text inputs with a
    suggestion list, so any league name can be typed before the list updates. Verified by typing
    "Forbidden Rites" into the built page and by the overlay capture showing the editable field.

22. **One origin: the planner is served by the API (3 Dec):** `http://127.0.0.1:8787/planner/` serves the
    built planner (the server handles `/planner/*` with an SPA fallback; `/planner` redirects so its
    relative `data/planner-data.json` resolves). The app is built with `base: "/planner/"`, its data
    fetch is relative, and its `/api/*` calls are same-origin — so there is no second preview server,
    no Vite proxy and no `ERR_CONNECTION_REFUSED` for the hub's Planner menu, which now points here.
    `Start.cmd` no longer starts a planner process; dev keeps `pnpm planner` on 5174. The launcher also
    rebuilds web, planner and overlay when their sources are newer than the build (and builds the
    planner data bundle when it is missing), so a pulled repo does not run a stale UI.

23. **One suite, and node deltas (3 Dec):** the same three-tab header (`PoE 2 tools · Price check · Stash ·
    Planner`) is rendered by the web app and by the planner, so the planner is a page of the suite
    rather than a separate app; `#stash` deep-links the stash page. Hovering a node in the tree now
    shows **vs now**: `calculate()` runs the build with that node and its shortest path taken (or
    without it when it is allocated and would be removed) and the tooltip prints DPS with its percent,
    life, ES, armour, evasion, spirit and resists, coloured by direction; nodes that change none of
    those say so. The comparison rules are unit-tested in `apps/planner/test/delta.test.ts` (4 cases);
    the hover itself could not be scripted — the browser tool can only hover an element's centre and
    the tree's centre holds no node — so it is verified by those tests plus a manual hover.

24. **Unified window, opt-in overlay (3 Dec):** the tools window is now the whole suite — one window with
    four tabs (`Price check · Stash · Planner · Craft`), the craft panel served at `/craft/` from the
    overlay build and rendered with the same suite header. `--hub` creates only that window; the
    always-on-top in-game panel is created on demand (`Overlay → Open or hide`, `Alt+X`, or the
    `show-overlay` IPC), so nothing opens at launch except the window the user asked for.
    `PoE2-Crafter.exe` without `--hub` still runs the standalone panel from `PoE2-Crafter.cmd`.
    Verified: `/`, `/planner/`, `/craft/` and the 1.45 MB craft data all return 200; hub captures show
    the four tabs on the price page and the craft page with the suite header and its onboarding.

25. **Three reviews, and what they turned up (4 Dec):** oracle reviews of the engine/planner, the
    price/stash core and the desktop shell found real defects; the ones fixed here:
    - **Planner/engine:** weapon-set passives in both sets counted as absent (`activeTreeNodes`);
      deallocating left ids in the weapon-set arrays so the engine reactivated them; minion level
      ignored the gem's game-data level; a second identical rune and a rune whose stat also came from
      an affix were both dropped; a jewel counted with its socket unallocated (and after a class
      switch); the item "vs now" comparison kept a stale answer when the equipped build changed.
    - **Class trees:** the extraction has **one** passive graph with 6 roots (12 classes share a
      root pair, e.g. Witch/Sorceress at 54447); what differs per class is the root and its
      ascendancy, which is a second tree. The ascendancy was a 300px overlay; it is now a full-height
      view with `Passive tree | <Ascendancy> tree` buttons in the tree toolbar, so switching class
      visibly switches trees.
    - **Hover deltas:** the tooltip build is now produced by the same `reduce()` the click uses, so
      attribute picks and weapon-set clicks are included; before, the tooltip could differ from the
      click.
    - **Price/stash:** the JSON store had unlocked read-modify-write (two saves could lose one); it now
      has a per-file queue and `update()`. Manual overrides were keyed by base type, so every rare on
      one base shared a price and the price followed the item into another league: they are keyed by
      `overrideKey` (base + mod hash for rares/magic) and stored as `<league>|<key>`. Stash items with
      no price now carry a `reason` ("no listings match it", "over the N-lookup limit", "trade lookups
      are off", "no price table knows this item") and the page says the total is a floor. The price
      page marks a result stale when the item or a control changes, links the search that was actually
      priced (the relaxed one when relaxed), names the strategy, and warns when no modifier matched so
      the price is only a base price. Later stash pages that failed used to import as empty tabs.
    - **Desktop shell:** hub now gets clipboard events (the Craft page in the hub never updated
      before); first `Alt+X` no longer creates then immediately hides the panel; closing the tools
      window quits the app; one instance only; window navigation and `setWindowOpenHandler` are
      limited to the local suite, and every IPC handler checks the sender frame; the HTTP API refuses
      a foreign `Host`/`Origin` and non-JSON mutations (403/415). `Setup.cmd` now builds the craft data
      (`public/craft-data.json`) before packaging — without it a fresh checkout had an empty craft
      page. `stop.ps1` verifies a recorded pid belongs to this checkout before killing it, and the
      `%TEMP%` pid file is namespaced per checkout.
    Verified: `pnpm test` 202 passed (4 new: override keys/league, store concurrency, failed update),
    typecheck, `/`, `/planner/`, `/craft/` 200, guard probes (same-origin 200, foreign origin 403,
    no content-type 415, spoofed Host 403), ascendancy tree capture, price page states, stash reasons
    from a live valuation (`unpriced=1`, reason "no listings match it", key `type:omen sceptre|mkfrus`).

## Launch schedule (Warsaw time, CET)

- **Wed 10 Dec 09:00**: launch dry run. Trigger the Game data workflow by hand (or `update` locally); target is extract + diff +
  coverage in under 30 minutes. The 15-minute patch checks run all of 10–12 Dec (UTC).
- **Thu 11 Dec, 1.0 launch**: when the workflow finds the new patch, read its change report, download the `gamedata-<patch>`
  artifact, `pnpm --filter @poe2/planner data --dir ...`, add the top new stats to `stats.ts`, re-check constants and minions in game.
  1.0 adds Shadow and Duelist and Acts 5–6, so expect a new tree and changed numbers.

## Gotchas

- **`pnpm --filter <pkg> update` is pnpm's updater, not our script.** pnpm runs its own command when the
  name matches one (`update`, `install`, `add`, …), so the documented gamedata refresh silently did
  nothing but re-resolve dependencies. The script is now also called `update-data`; always use
  `pnpm --filter @poe2/gamedata run update-data` (4 Dec, found while checking a tree complaint).
- **EPERM on this drive** (4 Dec): the machine refused writes in `apps/overlay/node_modules/.vite-temp`
  (Vite's config temp file) and `.data\pids.json` in the same run, and both paths were writable again
  seconds later — a scanner or filter driver holding new files, not a permissions problem. Vite's
  `--configLoader runner` removes the first (no temp file is written), the build steps retry once after
  clearing stale temp files, the pid write retries before falling back to the namespaced `%TEMP%` file,
  and `stop.ps1` now reads every pid file instead of the first. `package.mjs` retries the copy/rename
  operations and kills only this checkout's `PoE2Crafter.exe` (it used to kill every copy on the PC,
  which is the wrong thing with two checkouts). It also stamps the exe with the current time: `cpSync`
  keeps electron.exe's old timestamp, so the launcher used to call the package stale on every start.
  A rebuild that still fails leaves the previous build in place; the app keeps running.
- The scheduled workflow only runs from `main`.
- `pathofexile-dat` and PoB Lua were blocked in the cloud sessions; locally you can run `update` directly.
- GGG's 429 response carries no `X-Rate-Limit-*` headers, only `Retry-After`; the limiter falls back to
  that and keeps its default tiers until a 200 arrives, so a fresh process can fire once into a still-active
  IP penalty. Wait it out instead of restarting the server to "reset" the limit — the penalty is on the IP.
- poe2wiki answers 403 to automated fetches; poe2db works.
- Real live items' `explicitMods` in GGG item JSON are objects with a `description` that contains
  `[Type|Display]` markup (not plain strings); strip it when rebuilding copied text.
- GGG asks tools to send a descriptive User-Agent with contact info; keep all GGG/poe.ninja HTTP inside `TradeClient`.
- `POESESSID` is a password: only in `.env`, only sent to pathofexile.com, never committed.
- `/mnt/project-files/poe2-suite` in the cloud project is an old copy; GitHub `main` is the source of truth.
