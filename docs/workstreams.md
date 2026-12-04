# Full planner by 11 December: workstreams

Five streams run in parallel. They share one contract, the build model in
`packages/engine/src/build.ts` (`Build` in, `BuildResult` out). Change it only with a note here.
Every stream works on its own branch off `own-engine` (or `main` once PR #3 is merged), owns its
own folders, and opens its own PR.

| Stream | Owns | Delivers by | Depends on |
|---|---|---|---|
| **A. Damage** | `packages/engine/src/calc/*` | Dec 8 | gamedata |
| | Attacks with weapons and local mods, spells, conversion and gain-as, penetration, ailments and DoTs (ignite, bleed, poison), supports for all skills, minion level, empowered/command minion skills, hit chance check | | |
| **B. Defences and character** | `packages/engine/src/defence/*`, `calcBuild()` in `packages/engine/src/calc/build.ts` | Dec 8 | A's ModStore, gamedata |
| | Life/mana/ES/spirit from class, level, attributes; armour, evasion, deflection, block, resists and caps; the same for minions; `calcBuild(build) -> BuildResult` tying A and B together | | |
| **C. Import and items** | `packages/import/*` | Dec 7 | build model, core item parser |
| | Our build file (JSON + share code), PoB PoE2 code import, GGG character import (poe2 realm, public profile), item text to mod ids and rolls through the game's stat descriptions (shared with the price checker) | | |
| **D. UI** | `apps/planner/*` (React + Vite, later inside Tauri) | Dec 10 | build model (can mock results until B lands) |
| | Passive tree viewer and allocation, item editor, skill groups with supports, minion panel, config (conditions, enemy), stat breakdowns, "not calculated" panel | | |
| **E. Data on launch day** | `packages/gamedata/*`, `.github/workflows/gamedata.yml` | Dec 6 | PR #3 merged |
| | First real extraction run, then extract the tree, skills, mods and bases ourselves so launch day doesn't wait on RePoE; unique item mods from another source; dry run of the launch pipeline on Dec 10 | | |

Integration: Dec 9-10 (A + B + C + D on one branch), launch run Dec 11.

## Risks

| Risk | Impact | Plan |
|---|---|---|
| 1.0 changes mechanics, not just numbers (new classes, new stats) | Day-one numbers wrong for new things | Change report + coverage on patch day; fix the top new stats first |
| Formulas not in game data (hit chance, armour, ailment magnitudes, minion level) | Some numbers off | Mark each as unverified in the result; Michał checks in game on Dec 11 |
| Unique mods not in client data | Uniques without stats | Read from poe2db and matched to mod ids (`uniques`); manual entry in the item editor as fallback |
| Running the extractor | No real data until the GitHub workflow runs | Workflow builds our own data on every push to `gamedata-launch`; the schedule needs PR #3 and Stream E merged to main; `update` locally as backup |
| Coverage | "Not calculated" list will not be empty on day one | Target 80% of stat uses on tree and items by Dec 11 |
| UI scope | Tree viewer is the largest UI piece | Start on Dec 2 with game tree coordinates; plain rendering first |

## Contract changes

- **Dec 2 (stream B):** additive only. `DefenceResult` gained optional `uncappedResists`, `spiritReserved`,
  `accuracy`, `mitigation` (evade / deflect / block chances, armour vs hit sizes, armour vs elements,
  mana before life), `recovery` and `breakdown` (StatLine per stat). Minion entries in `SkillResult`
  gained optional `energyShield`, `armour`, `evasion`, `maxResists`. `Modifier` gained optional
  `per: { stat, div }` ("+1% per 50 Strength"), `ModContext` optional `values`, and
  `ModStore.resolved(values)` turns per-modifiers into plain ones before the hit pipeline.
  `SkillLevel` gained `reservations` (spirit). `stats.ts` gained `EXACT_STATS` and generic
  `_per_N_<attribute|level|charge>` parsing.
- **Dec 2 (stream D):** additive only. `StatLine` gained optional `label`, `formula`, and `kind` / `text`
  on parts. Minion entries are now the named type `MinionDetail` (stream B's fields kept) with optional
  `block`, `movementSpeed`, `accuracy`, `modifiers` (player mods that reached the minion, used or not)
  and `dataSource`; their skills are `MinionSkillDetail` with optional `hitChance`, `damage` per type,
  `ailments` and `kind`. `SkillResult` gained `minionLimit`. `BuildResult` gained `breakdowns` (StatLines
  for skill and minion numbers keyed by path, e.g. `skills.0.minions.1.skills.0.dps`) and `unverified`
  (paths of numbers resting on formulas not checked in game). The planner reads
  `DefenceResult.breakdown` for defences and calls `POST /api/planner/calc` on the local server.
- **Dec 3 (rotation):** additive only. `BuildSkillGroup` gained optional `usesPerCycle` (how often the
  skill is used in one rotation cycle; default 1, 0 leaves it out of the cycle). `AilmentResult` gained
  `duration` (seconds after modifiers), and `SkillResult` gained optional `dotDuration` (the longest
  ailment a hit applies), which is what the rotation uses to end a DoT between casts. Importers need not
  set `usesPerCycle`; the planner's Rotation tab edits it. `packages/engine` exports
  `rotationOf(result, uses)` (cycle time, damage per cycle, average DPS, per-skill share and DoT windows,
  minion skills kept apart) — it reads a `BuildResult`, so it changes nothing for the existing streams.
- **Config counters used by `calcBuild`:** `weaponSet` (1/2), `questSpirit` (default 100),
  `resistPenalty` (negative, default 0), plus any charge counts (`EnduranceCharge`, ...).
- **Tree choices:** `tree.choices[node]` is the option node hash for ascendancy choice nodes, and
  `ATTRIBUTE_CHOICE` (1 Str, 2 Dex, 3 Int) for "+5 to any Attribute" nodes.
- **Dec 4 (class data, keystones, minions):** additive only. `MinionSkillDetail` gained optional `note`
  (how a number was derived when it is not fully verified — the minion spells that are computed from
  their own base row). `DefenceOptions` gained optional `chaosInoculation` and `ironReflexes`, read from
  the allocated nodes rather than from a stat value. Outside the engine: `PassiveNode` gained optional
  `variants` / `ascendancyVariants` (`PassiveVariant` = name, stats, kind, grantedSkill) keyed by class
  name and by ascendancy row id/display name, and `CurrencyStats` gained `sellers` (the field is required
  on the type; the summary always fills it). Builds keep the same shape: a node id still means the same
  position for every class, only its payload differs.

## Stream C notes (import)

- `packages/import` writes builds with these conventions, which the engine and UI should read the same way:
  - `tree.nodes` holds every allocated node, weapon-set ones included; `tree.weaponSet1/2` list the
    weapon-set subsets (PoB's `WeaponSetN` and GGG's `specialisations.setN`).
  - "+5 to any Attribute" nodes go in `tree.choices[node]` as `ATTRIBUTE_CHOICE` (1 Str, 2 Dex, 3 Int),
    as stream B's `calcBuild` reads them.
  - Jewel slots are named `Jewel <socket node hash>` (as PoB does), and `tree.jewels[hash]` points at them.
  - Item mods carry `kind`; imported implicits are written as mods with `kind: "implicit"`, so calcBuild
    uses the real implicit rolls. Lines no mod explains go to `extraStats` and are listed in the import report.
- Additive change in gamedata: `Translations.list` (every stat description, file order), used to read
  item text back to stat ids.
- Needed from stream E: GGG's jewel slot order (`jewelSlots` in the tree export). GGG's character JSON
  gives jewels by index into that list; until it's in game data the importer guesses and says so.
