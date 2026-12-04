# Testing poe2-suite

Three passes: automated checks (a minute), a no-game pass on mock data (ten minutes), and an in-game
pass that needs Path of Exile 2. Run the first two before trusting any number; the third is what
checks the numbers against the real game.

Starting point: double-click **`Start.cmd`**. On a fresh checkout it sets itself up first; when the
builds exist it just starts everything (API + web 8787, planner 5174, overlay). `Setup.cmd` forces a
full setup again. Stop with the window, Ctrl+C, or `Stop.cmd`.

## 1. Automated checks

```bash
pnpm typecheck                              # whole repo, no output = clean
pnpm test                                   # 194 tests, offline
pnpm --filter @poe2/engine coverage         # 100.0% of stat uses understood, in all four reports
pnpm --filter @poe2/gamedata verify-client  # 8 tables MATCH the installed client
pnpm --filter @poe2/import selfcheck        # 7,720/7,788 item mod lines read back (99.1%)
pnpm smoke craft                            # overlay screenshot to .data/smoke/overlay-craft.png
```

`pnpm smoke price` and `pnpm smoke stash` need the local API running (`pnpm dev:mock`) and capture
those tabs. The script fails if the image is missing or suspiciously small, so it catches a panel that
starts but renders nothing.

What the tests cover, so you know what a failure means: the engine's hit/DoT/defence maths, stat
interpretation and coverage, the trade client's rate limiter and price summary, the stash valuation,
item text → mod ids, PoB import **and export** (round trip), build import, and the rotation maths.

## 2. No-game pass (mock data)

```bash
pnpm dev:mock     # API + web on http://localhost:5173, nothing is sent to GGG
```

**Price check** — paste the fixture, press *Price check*:

| Paste | Expect |
|---|---|
| `packages/core/test/fixtures/rare-chest.txt` | a price, "Mock data, not real prices", six mods matched, one unmatched line ("Some brand new mod nobody has seen") |
| `packages/core/test/fixtures/currency.txt` | a currency price from the exchange table, not a listing search |

After a result, change the league or a toggle: the result dims and a bar says the prices are for the
last check with a "check again" link. When nothing matches every modifier, the link opens **the search
that was priced** (the relaxed one), and the line under it names the strategy. If no modifier matched
at all, a bar says the price is only a base price.

**Stash** — paste `packages/core/test/fixtures/unique.txt` or the JSON in
`packages/core/test/fixtures/stash-tab.json`, then *Price stash*: a total in exalted, per-tab bars,
a "Worth listing" list with `~price` notes. Items without a price show **why** under Source ("no
listings match it", "over the N-lookup limit", "trade lookups are off", "no price table knows this
item") and the total says it is a floor when anything is unpriced. Changing the base currency or the
lookup count marks the numbers stale until you price again. *Set price* writes an override for that
exact item (two rares on one base keep their own prices) in that league only.

**Planner** - `pnpm planner` (bundle + API + http://localhost:5174), or **Tools → Planner** in the tools
window (`http://127.0.0.1:8787/planner/`, the same build served by the local server):

- *Import / export* → drop a PoB code or a build JSON → item names and the tree appear.
- *Tree*: hover a node before taking it: the tooltip's **vs now** block lists what that node and its path change (DPS with percent, life, ES, armour, evasion, spirit, resists). Allocated nodes show what removing them would cost. The number matches what clicking gives, attribute pick included.
- *Trees per class*: every class starts at its own root on one shared passive tree; pick an ascendancy in the header and the toolbar shows **Passive tree | <Ascendancy> tree** — the second button shows that ascendancy's own tree full height. Switching class moves the view to the new root. Paired classes share a root but not always the passives: with Witch selected the Intelligence start reads **Spell and Minion Damage**, with Sorceress **Spell Damage** — same node, same links, different text and stats.
- *Rotation*: check the arithmetic holds — average DPS ≈ damage per cycle ÷ cycle time; set a skill to
  2 uses and the cycle time grows by that skill's cast time; a DoT band appears only while its
  duration runs.
- *Items*: pick a slot with an item, *Compare with a copied item*, paste the rare chest → Now / After /
  Change for life, ES, resists and DPS.
- *Share*: *Make PoB code* → copy it into the import box → the same build loads back. *Copy share
  link* → open it in a new tab → the build is there and the address is cleaned.
- *Not calculated*: read the rows. Every one should be a real gap, not an internal flag.

**Overlay** — with `pnpm dev:mock` running:

```bash
pnpm smoke price    # opens the packaged panel on the Price tab, captures it
pnpm smoke stash    # same for Stash
```

Or run it for real: `PoE2-Crafter.cmd` (or `pnpm overlay`).

## 3. In-game pass

1. **Copy an item** (hover + Ctrl+C) with the overlay open. The Craft tab should show the item's base,
   prefix/suffix pips, matched mods, and currency chips with odds. Ctrl+Alt+C also copies affix
   headers, which the panel uses for exact slots.
2. **Price tab**: the same item prices itself when you open the tab. Check the number against the
   trade site; a rare with unusual mods may say "relaxed to 60% of the mods".
3. **Check price** in Craft, and the cost target: *17.44% per use · about 6× Exalted Orb · ≈ 0.02
   divine* — the divine figure comes from poe.ninja for the selected league.
4. **Stash**: import tabs on the web page (paste item texts), *Price stash*, then open the overlay's
   Stash tab — same total, per-tab split.
5. **Planner**: *Import / export* → GGG account + character, name spelled exactly, profile public.
   Import a character you know and compare life, resistances and a main-skill hit against the in-game
   sheet. Disagreements go in `BuildResult.unverified` — that list is the to-do for constants.
6. **Hotkeys and click-through**: `Alt+D` copies the hovered item and prices it (one Ctrl+C sent on your
   key press, Awakened-PoE-Trade style); `Alt+X` reads the clipboard instead and shows or hides the panel;
   `Alt+Z` lets clicks reach the game. The overlay never polls the clipboard (GGG's overlay rules allow
   one read per manual key press), so a second copy needs another press. 1–9 switch currency on the Craft
   tab only.

## 4. Launch day (11 Dec 2026)

- Trigger the **Game data** workflow by hand; read its report; expect new stats in *Not calculated*.
- `pnpm --filter @poe2/planner data` with the new patch, then re-check a character in game.
- Re-run section 1; `verify-client` must MATCH before the numbers mean anything.

## Pass criteria, in one table

| Check | Pass looks like |
|---|---|
| `pnpm test` | 194 passed, 0 failed |
| `pnpm typecheck` | no output |
| coverage | 100.0% by use in all four reports |
| `verify-client` | 8 rows, all MATCH |
| `selfcheck` | ≥ 99% of item mod lines |
| `pnpm smoke` | "OK: <bytes>" and an image you can read |
| price check (mock) | a number, a confidence, the matched mods, one unmatched line |
| planner rotation | damage ÷ cycle time = average DPS |
| PoB round trip | export → import gives the same class, tree, gems and item mods |
| in game | planner life/resists within a point of the character sheet |
