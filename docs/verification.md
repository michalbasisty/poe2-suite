# Checking our numbers against the game

The engine's numbers come from the game's data files; a few character constants and one formula do not
exist there, so they are kept in `packages/engine/src/defence/constants.ts` with `verified: false`.
Flipping one to `true` is a real improvement: `BuildResult.unverified` shrinks and the warning goes away.

## What is allowed, and what is not

GGG's third-party policy (`pathofexile.com/developer/docs`, "API Policies and Third-Party
Requirements") allows an app to read the clipboard or the screen **once per manual key press**, and
forbids apps that interact with the running game. So:

- **Fine:** copy an item in game with `Ctrl+C` and paste it to us; take a screenshot of a character
  sheet, an item tooltip or a node; give us a character/stash export.
- **Not fine, and we will not do it:** automating the client, sending it input, reading its memory,
  or polling the screen on a timer. (The overlay used to poll the clipboard every 700 ms; that was
  removed on 4 Dec for exactly this reason.)
- Reading the **installed files** while the game is closed (`pnpm --filter @poe2/gamedata
  verify-client`) does not touch the running game; it is the same extraction PoB does, and our CDN dump
  matches it table for table.

## What to send

One of: a screenshot of the character sheet's defence tab, the tooltip hovered, or the item copied with
`Ctrl+C` (paste the text). A screenshot is enough — the values are read visually.

## Checklist

| Constant (file) | We use | What to do in game | What to report |
|---|---|---|---|
| `lifePerLevel` | 12 | Character sheet → Life, at two levels with the same gear (e.g. 1 and 10) | both Life values and levels |
| `manaPerLevel` | 4 | same, Mana | both values |
| `accuracyPerLevel` | 3 | same, Accuracy | both values |
| `baseEvasion` | 27 | a fresh character with no gear, sheet → Evasion | the number |
| `lifePerStrength` / `manaPerIntelligence` / `accuracyPerDexterity` | 2 / 2 / 6 | hover Strength / Intelligence / Dexterity on the sheet | the tooltip lines |
| `maxResist` | 75 | item tooltip / sheet with overcapped resistances | the shown maximum |
| `resistHardCap` | 90 | same, with +max resist gear | the shown maximum |
| `maxBlock` | 75 | equip a shield, sheet → Block | the shown maximum |
| `maxPhysicalReduction` | 90 | stack armour, hover Armour on the sheet | the shown maximum |
| `armourFactor` | 10 | hover Armour: the sheet states the physical damage reduction for a hit | the % and the hit it names |
| `energyShieldRechargePerMinute` | 750 | sheet → Energy Shield Recharge | the number |
| `manaRegenPerMinute` | 240 | sheet → Mana Regeneration | the number |
| `questSpirit` | 100 | a campaign-complete character, sheet → Spirit with nothing reserving | the number |
| `resistPenalty` | 0 | a campaign-complete character with known gear, sheet resistances | the resistances shown |

## Behaviour worth confirming

These are implemented and need one look each to prove it:

| What | Where | Check |
|---|---|---|
| Chaos Inoculation | sheet with the keystone | Life reads **1**, Chaos Resistance **100%** |
| Iron Reflexes | sheet with the keystone | Evasion **0**, Armour includes the converted evasion |
| Bonded runes | Shaman with *Wisdom of the Maji* + a rune | the bonded line appears on the item and in the sheet |
| Minion skill damage | a summon whose skill has its own numbers (Navira's djinn, Contagion) | the minion's damage in game versus the planner's number — this is the one figure we know is a floor, not the real value |

## Turning a confirmation into a change

Say the number and the situation; the constant's `value` and `verified: true` are updated together, the
warning disappears from `BuildResult.unverified`, and a test pins it.
