// How much of the game's stats the engine understands, by where they appear.
// Usage: pnpm --filter @poe2/engine coverage [gamedata dir]
import { GameData } from "@poe2/gamedata";
import { coverage } from "../src/stats.ts";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../../.cache/gamedata");
const dir = process.argv[2] ?? join(root, readdirSync(root).sort().pop()!);
const gd = GameData.fromDir(dir);
const opts = { translations: gd.translations };

const count = (ids: Iterable<string>) => {
  const m = new Map<string, number>();
  for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  return m;
};
const treeIds = count(
  [...gd.tree.nodes.values()].flatMap((n) => [
    ...Object.keys(n.stats),
    // A node can carry a different payload per class (Witch's "Spell and Minion Damage"); those stats
    // are allocated exactly like the base ones, so they must be counted too.
    ...Object.values(n.variants ?? {}).flatMap((v) => Object.keys(v.stats)),
    ...Object.values(n.ascendancyVariants ?? {}).flatMap((v) => Object.keys(v.stats)),
  ]),
);
const itemIds = count([...gd.mods.values()].filter((m) => m.domain === "item" || m.generation === "unique").flatMap((m) => m.stats.map((s) => s.id)));
const skillIds = count(
  [...gd.skills.values()].flatMap((s) => s.statSets.flatMap((set) => [...set.levels.values()].flatMap((l) => Object.keys(l.stats)))),
);
const allIds = count(gd.translations.list.flatMap((t) => t.ids));

const pct = (n: number, d: number) => `${((n / Math.max(d, 1)) * 100).toFixed(1)}%`;
for (const [label, ids, o] of [
  ["Passive tree", treeIds, opts],
  ["Item mods", itemIds, opts],
  ["Skill stats", skillIds, { ...opts, skill: true }],
  ["All stat descriptions", allIds, opts],
] as const) {
  const c = coverage(ids, o, Number(process.env.TOP ?? 25));
  console.log(`\n${label} (game ${gd.version}): ${c.total} distinct stats`);
  console.log(`  by use: ${pct(c.usesCovered, c.uses)} of ${c.uses} stat uses understood (ignored ones excluded)`);
  console.log(`  understood ${c.ok} (${pct(c.ok, c.total)}), conditional ${c.conditional}, ignored ${c.ignored}, behaviour flags ${c.metadata}, unknown ${c.unknown}`);
  console.log(`  named but not calculated: ${c.unmodelled}`);
  console.log(`  most used unknown:`);
  for (const u of c.topUnknown) console.log(`    ${String(u.uses).padStart(4)}  ${u.stat}`);
  if (c.topUnmodelled.length) {
    console.log(`  most used not calculated (impact first):`);
    for (const u of c.topUnmodelled) console.log(`    ${String(u.uses).padStart(4)}  ${u.stat}  ->  ${u.name}`);
  }
}
