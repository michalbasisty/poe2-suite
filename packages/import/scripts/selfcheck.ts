// Round-trip check on real game data: write every item mod as the game would show it (with
// our stat descriptions), read it back, and count how often we get the same stats back.
// Usage: pnpm --filter @poe2/import selfcheck [gamedata dir]
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { GameData } from "@poe2/gamedata";
import { StatMatcher } from "../src/statmatch.ts";

const root = resolve(import.meta.dirname, "../../../.cache/gamedata");
const dir = process.argv[2] ?? join(root, readdirSync(root).sort().at(-1)!);
const gd = GameData.fromDir(dir);
const sm = new StatMatcher(gd.translations.list);
let total = 0;
let ok = 0;
const fails = new Map<string, number>();
for (const mod of gd.mods.values()) {
  if (mod.domain !== "item" || !["prefix", "suffix", "unique", "corrupted"].includes(mod.generation)) continue;
  const stats = Object.fromEntries(mod.stats.map((s) => [s.id, s.max]));
  const lines = gd.translations.describe(stats).filter((l) => !/^\S+ -?\d+$/.test(l));
  if (!lines.length) continue;
  total++;
  const got: Record<string, number> = {};
  for (const m of sm.matchLines(lines.flatMap((l) => l.split("\n")))) {
    const r = m.readings.find((r) => Object.entries(r.values).every(([id, v]) => (id in stats ? stats[id] === v : v === 0))) ?? m.readings[0];
    Object.assign(got, r?.values ?? {});
  }
  const good = Object.entries(stats).every(([id, v]) => got[id] === v || !gd.translations.get(id));
  if (good) ok++;
  else for (const l of lines) fails.set(l, (fails.get(l) ?? 0) + 1);
}
console.log(`${gd.version}: ${ok}/${total} item mods read back exactly (${((100 * ok) / total).toFixed(1)}%)`);
for (const [l, n] of [...fails].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${n}x ${l}`);
