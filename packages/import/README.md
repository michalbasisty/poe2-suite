# @poe2/import

Turns outside data into the build model (`packages/engine/src/build.ts`), using game ids only.

| What | Entry point |
|---|---|
| Our build file (JSON) and share code (`p2s1_...`) | `writeBuildFile`, `readBuildFile`, `encodeShareCode`, `decodeShareCode` |
| Path of Building (PoE 2) build code or XML, pobb.in links | `importPob`, `fetchPobCode` |
| GGG character (poe2 realm) JSON, public profile fetch | `importGggCharacter`, `fetchGggCharacter` |
| Item text (Ctrl+C / Ctrl+Alt+C) to mod ids | `itemFromText` (uses `@poe2/core`'s parser) |

Every import returns the build plus a report: warnings, and per item the lines that no stat
description matched (`unreadLines`) and lines read into stats but not tied to a mod (`modlessLines`,
kept in `extraStats` so the engine still counts them).

## How item text becomes mod ids

1. `StatMatcher` compiles every variant of the game's stat descriptions into a pattern, and reads a
   line back into raw stat values (undoing the display handlers: negate, per-minute, permyriad, ...).
   Lines can have several readings (local and global stats share wording).
2. `ItemResolver` matches readings to mods that can roll on the base (domain, generation, spawn tags,
   item level, one mod per mod group), hybrids first.
3. Advanced copy (Ctrl+Alt+C) headers pin each mod by affix name and prefix/suffix.
4. A line two mods add up to (a hybrid and a plain mod of the same stat) is split between them; the
   split is an estimate and the report says so.

`pnpm --filter @poe2/import selfcheck` writes every item mod of the fetched game data as the game
shows it and reads it back: 98.5% exact on 0.5.5.10. Most of the rest are flavour-like lines and
stats whose display handler gamedata's `describe` doesn't apply yet.

## Not verified live yet

GGG and PoB endpoints are blocked from the cloud. `fetchGggCharacter` (character-window with
`realm=poe2`) and `fetchPobCode` (pobb.in) need a check on a home PC; pasting the JSON or the code
works without them. The PoB format was taken from PathOfBuilding-PoE2's save code.
