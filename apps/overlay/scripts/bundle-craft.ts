// Write the overlay's data bundle (public/craft-data.json): bases and the prefix/suffix mods that can
// roll on them. Usage: pnpm --filter @poe2/overlay data [--dir .cache/gamedata/<version>]
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { GameData } from "@poe2/gamedata";
import type { CraftBase, CraftData, CraftMod } from "@poe2/craft";

const root = resolve(import.meta.dirname, "../../..");
const args = process.argv.slice(2);
const dirArg = args.indexOf("--dir");
const cache = join(root, ".cache/gamedata");
const newest = () =>
  existsSync(cache)
    ? readdirSync(cache)
        .map((d) => join(cache, d))
        .filter((d) => statSync(d).isDirectory() && existsSync(join(d, "mods.min.json")))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    : undefined;
const dir = dirArg >= 0 ? resolve(args[dirArg + 1]!) : newest();
if (!dir) throw new Error("No game data: run `pnpm --filter @poe2/gamedata update` first");

const gd = GameData.fromDir(dir);
const EQUIPMENT = /^(Body Armour|Helmet|Gloves|Boots|Shield|Buckler|Focus|Quiver|Ring|Amulet|Belt|Jewel|.*Flask|Charm|One Hand .*|Two Hand .*|Bow|Crossbow|Spear|Flail|Warstaff|Staff|Wand|Sceptre|Dagger|Claw|Talisman)$/;

const bases: CraftBase[] = [...gd.baseItems.values()]
  .filter((b) => b.releaseState === "released" && EQUIPMENT.test(b.itemClass) && b.name)
  .map((b) => ({ id: b.id, name: b.name, itemClass: b.itemClass, tags: b.tags }));

const mods: CraftMod[] = [];
for (const m of gd.mods.values()) {
  const craftable = m.generation === "prefix" || m.generation === "suffix" || m.generation === "corrupted";
  if (!craftable) continue;
  if (m.domain !== "item" && m.domain !== "flask" && m.domain !== "misc") continue;
  if (!m.text || !m.spawnWeights.length) continue;
  mods.push({
    id: m.id,
    text: m.text,
    gen: m.generation,
    group: m.groups[0] ?? m.type,
    level: m.requiredLevel,
    stats: m.stats.map((s) => ({ id: s.id, min: s.min, max: s.max })),
    spawn: m.spawnWeights.map((w) => ({ tag: w.tag, weight: w.weight })),
  });
}

const data: CraftData = { version: gd.version, bases, mods, essences: [...gd.essences.values()].map((e) => ({ id: e.id, name: e.name, tier: e.tier, perfect: e.perfect, description: e.description, rarities: e.rarities, byClass: e.byClass })), omens: [...gd.omens.values()].map((o) => ({ name: o.name, description: o.description })) };
const out = join(import.meta.dirname, "../public");
mkdirSync(out, { recursive: true });
const json = JSON.stringify(data);
writeFileSync(join(out, "craft-data.json"), json);
console.log(`Craft data ${gd.version}: ${bases.length} bases, ${mods.length} prefix/suffix mods, ${(json.length / 1e6).toFixed(1)} MB`);
