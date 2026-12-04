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
| Tree, base items, mods, skills/gems per level, classes, monster level table, stat descriptions | Our own extraction from GGG's patch CDN (`dump` + `build-data`, run by the Game data workflow). Checked against the RePoE export: identical on 0.5.5.10 except where RePoE truncates (see `compare`) | RePoE export stays as a cross-check and for trade site ids |
| Minion base stats (life/damage multipliers, attack time, resists, skills) | Our extraction of MonsterVarieties, skill to minion links from `seed/minion-links.json` + name matching | Same |
| Unique item mods | poe2db.tw unique list (one page), each line matched back to the game's unique mod ids (`uniques`); about 96% of lines match, the rest are kept as text | Same |

GGG's patch CDN serves the game's bundles from GitHub Actions, and `pathofexile-dat` (MIT) reads
them there. The cloud session itself does not run third-party code, so extraction runs in the
workflow (or `pnpm --filter @poe2/gamedata run update-data` on a local machine as a backup).

## Target: PoE 2 1.0 on 11 December 2026

1.0 adds Shadow and Duelist and Acts 5 and 6, so the tree and many numbers will change. Plan:

| Dates | Work | Done when |
|---|---|---|
| Dec 1 | **Foundation** (done): game data package, stat descriptions, stat interpreter + coverage, hit pipeline, minion actor | Fireball and a Raised Zombie calc from game data |
| Dec 2-5 | **Own extraction + patch diff** (code done, first real run pending): minion base stats from MonsterVarieties via GGG's patch CDN, skill to minion link, change report between versions, scheduled GitHub workflow that finds new patches | Every minion gem has extracted base stats; seed check passes |
| Dec 5-9 | **Minion planner**: support gems, minion level from gem level, tree + item minion stats, per-X and conditional stats used by minion builds, empowered/command skills, minion defences | 10 minion setups checked against in-game numbers |
| Dec 10 | Dry run of launch-day pipeline | Extract + diff + coverage in under 30 min |
| **Dec 11** | **Launch day**: extract 1.0 as soon as it is on the CDN, read the change report, add new stats, re-check minions in game | Minion numbers on 1.0 data |

After launch:

| | Milestone | Size |
|---|---|---|
| M2 | Damage complete for all skills: weapons + local mods, attacks, conversion / gain as, penetration, DoTs and ailments | 3-4 weeks |
| M3 | Defences for player and minions | 2-3 weeks |
| M4 | Builds in and out: our format, GGG character import, PoB code import, item text to stat ids | 2 weeks |
| M5 | Coverage above 90% of stat uses, coverage in CI | 2-4 weeks, then ongoing |
| M6 | UI (after the desktop/web decision) | 4-6 weeks |

Risks for launch day:
- The RePoE export may lag 1.0 by days. We no longer depend on it: our extraction covers the
  tree, items, mods, skills, gems and minions.
- Unique item mods are not stored in the client's data files. We read them from poe2db, which
  usually updates within a day of a patch; until then new uniques show only their name.
- The scheduled workflow only runs from main, so this branch and PR #3 must be merged before Dec 10.

## Where we are (game 0.5.5.10)

- Stat uses understood: 81.3% on the passive tree, 60.8% on item mods. "Understood" means the stat
  becomes a named total; some totals (leech, stun buildup, flask recovery, ...) aren't read by a
  calculation yet.
- Hit chance uses PoE 1 constants until verified for PoE 2 (only matters against evasive enemies).
- Minion level comes from GrantedEffectsPerLevel.ActorLevel (extracted). Until the extraction has
  run, results mark it as assumed.
- Minion skills with their own damage numbers (minion spells, command skills like Shattering Roar)
  aren't scaled to minion level yet: RePoE's per-level values for them grow implausibly (5.8M at
  level 40), so the real formula has to come from the game tables. They're marked "not checked"
  and left out of the best-skill pick. Cooldowns come from the same table.
