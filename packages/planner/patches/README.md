# Patch layer

Our corrections on top of Path of Building PoE2's data. Use it when a game patch changes
numbers (minion base damage, gem levels, a mod) before PoB ships an update, or when PoB has a
value we know is wrong.

Each `*.json` file here holds one patch or an array of patches. They are applied in memory when
the planner starts. PoB's files are never edited.

```json
{
  "id": "0.4.1-zombie-damage",
  "gameVersion": "0.4.1",
  "title": "Raised Zombie base damage +20%",
  "source": "https://www.pathofexile.com/forum/view-thread/...",
  "pobBase": "601768b",
  "changes": [
    { "op": "set", "root": "minions", "id": "RaisedZombie", "path": ["damage"], "value": 0.9, "expect": 0.75 },
    { "op": "mod", "line": "Minions have 10% increased Attack Speed" }
  ]
}
```

| op | what it does |
|---|---|
| `set` | Overwrites one value in PoB's data. `root` is `minions`, `spectres`, `skills` (granted effects) or `gems`; `id` is the key in that table (see `src/Data/Minions.lua`, `src/Data/Skills/*.lua` in PoB); `path` walks into the entry, e.g. `["levels", 20, "critChance"]`. |
| `mod` | Adds a modifier line to every calculation, parsed by PoB's own parser. Good for global changes ("Minions deal 15% increased Damage"). |

Always set `expect` on a `set` change to the value PoB had when you wrote it. After a PoB
update the planner reports each change as:

- **applied**: our value is in use.
- **upstream**: PoB already has our value, so the change can be deleted.
- **conflict**: PoB changed the value to something else. Ours is skipped until someone checks it.
- **missing / error**: the id is gone, or PoB can't parse the mod line.

`pnpm plan` prints this on every run, so stale patches show up straight away.

Only put real numbers here, with a `source`. There are no patches yet; the file in
`test/fixtures/patches` is an example for tests only.
