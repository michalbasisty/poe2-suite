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
