# Own calculation engine: plan

Goal: our own PoE 2 build calculator, not Path of Building's, covering the whole passive tree,
all base items, uniques, rare and magic mods, gems, and minions as first-class actors. It has to
stay current after every patch.

## Principles

1. **Game data, not hand-typed data.** Everything comes from the game files, keyed by the game's
   ids. Stats are game stat ids with numbers, never English text.
2. **The game's wording decides how a stat stacks.** Whether a stat is "increased", "more" or a
   flat "+X", and its units, come from the game's stat descriptions. Only "what is this stat
   about" (damage, crit, speed...) is ours, in one table (`packages/engine/src/stats.ts`).
3. **Nothing is silently ignored.** Every stat the engine doesn't understand is listed for the
   build ("not calculated" panel), and `pnpm --filter @poe2/engine coverage` reports coverage
   for the whole game.
4. **Every number has a breakdown.** Each modifier remembers its stat id and source.
5. **Minions are actors.** Each minion gets its own modifier store and runs the same pipeline as
   the player, for every minion skill.
6. **Truth is the game.** Tests use numbers checked in game. PoB can be an optional second
   opinion, never the reference.

## Data sources

| Data | Source now | Later |
|---|---|---|
| Tree, base items, mods, skills/gems per level, classes, monster level table, stat descriptions | RePoE PoE 2 export (extracted from the game with PyPoE), `pnpm --filter @poe2/gamedata fetch` | Same, or our own extraction |
| Minion base stats (life/damage multipliers, attack time, resists, skills) | 2 seed entries copied from PoB, labelled | Our extraction of MonsterVarieties (M1) |
| Unique item mods | missing (RePoE lists names only) | Our extraction (M1) |

GGG's patch CDN serves the game's bundle index for 0.5.5.10 from this environment, and
`pathofexile-dat` (MIT) reads those bundles, so M1 can run in the cloud on each patch.

## Milestones

Estimates assume the current pace (one developer with Claude) and include testing.

| | Milestone | Size | Done when |
|---|---|---|---|
| M0 | **Foundation** (this PR): game data package, stat descriptions, stat interpreter + coverage, hit pipeline, minion actor, tree connectivity, item stat sums | done | Fireball and a Raised Zombie calc from game data |
| M1 | **Own extraction**: MonsterVarieties for every minion, unique mods, support gem data, diff report per patch | 1-2 weeks | Every minion gem has base stats from the game; patch diff lists changed numbers |
| M2 | **Damage complete**: weapons + local mods, attacks, support gems, conversion / gain as, penetration, DoTs and ailments, per-X stats, skill-specific stats, minion command skills, hit chance verified | 3-4 weeks | 20 builds checked against in-game tooltips within 1% |
| M3 | **Defences**: life/mana/ES from class, level and attributes; armour, evasion, deflection, block, resist caps, recoup, regen; same for minions | 2-3 weeks | Character sheet matches game for test characters |
| M4 | **Builds in and out**: our build format, import from GGG character API and PoB codes, item text to stat ids (shared with the price checker) | 2 weeks | Paste a character, get a calc |
| M5 | **Coverage push**: understood stat uses above 90% on tree and items; growing test corpus | 2-4 weeks, then ongoing | Coverage report in CI |
| M6 | **UI**: tree, items, skills, minion panel (after the desktop/web decision) | 4-6 weeks | Usable planner |

Usable minion damage planner: about 8-10 weeks (M1-M4). Broad coverage: 4-5 months.

## Where we are (game 0.5.5.10)

- Stat uses understood: 48.7% on the passive tree, 37.9% on item mods (most of the rest are
  mechanics not modelled yet: ailments, stun, recoup, regen, ...).
- Hit chance uses PoE 1 constants until verified for PoE 2 (only matters against evasive enemies).
- Minion level from gem level isn't modelled; it's an input for now.
