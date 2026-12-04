// Item-mod coverage: each item mod, on a base it can spawn on, must change a number or be reported.
// Usage: pnpm --filter @poe2/engine mods [gamedata dir] [limit]
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { GameData } from "@poe2/gamedata";
import { calcBuild, classStartNode, emptyBuild, type Build, type ItemSlot } from "@poe2/engine";

const cache = join(import.meta.dirname, "../../../.cache/gamedata");
const dir = process.argv[2] ?? join(cache, readdirSync(cache).sort().pop()!);
const limit = Number(process.argv[3] ?? 0);
const gd = GameData.fromDir(dir);

/** Same baseline the node coverage uses, so percentages and recharge rates have a base. */
const gearStats = {
  base_maximum_life: 120,
  base_maximum_energy_shield: 120,
  base_physical_damage_reduction_rating: 300,
  base_maximum_mana: 80,
  deflection_rating: 300,
  base_life_regeneration_rate_per_minute: 120,
  base_mana_regeneration_rate_per_minute: 60,
  "base_fire_damage_resistance_%": 40,
  "base_cold_damage_resistance_%": 40,
  "base_lightning_damage_resistance_%": 40,
  "base_chaos_damage_resistance_%": 20,
};

const className = "Witch";
const start = classStartNode(gd, className);
const best = (itemClass: string) =>
  [...gd.baseItems.values()].filter((b) => b.itemClass === itemClass).sort((a, b) => (b.dropLevel ?? 0) - (a.dropLevel ?? 0))[0];

/** Slot an item class goes in, for the probe's one equipped piece. */
const slotFor = (itemClass: string): ItemSlot | undefined => {
  if (/Body Armour/i.test(itemClass)) return "Body Armour";
  if (/Helmet/i.test(itemClass)) return "Helmet";
  if (/Gloves/i.test(itemClass)) return "Gloves";
  if (/Boots/i.test(itemClass)) return "Boots";
  if (/Ring/i.test(itemClass)) return "Ring 1";
  if (/Amulet/i.test(itemClass)) return "Amulet";
  if (/Belt/i.test(itemClass)) return "Belt";
  if (/Shield/i.test(itemClass)) return "Offhand 1";
  if (/Wand|Sceptre|Staff|Mace|Sword|Axe|Bow|Crossbow|Spear|Flail|Dagger|Claw/i.test(itemClass)) return "Weapon 1";
  return undefined;
};

/** A base item that can carry a mod with this spawn tag. */
const baseForTag = (tag: string) => [...gd.baseItems.values()].find((b) => (b.tags ?? []).includes(tag) && slotFor(b.itemClass));

function build(modId: string | undefined, baseId: string, slot: ItemSlot): Build {
  const b = emptyBuild(gd.version, className);
  b.level = 90;
  b.tree = { ...b.tree, nodes: start === undefined ? [] : [start] };
  // A baseline set in the other slots, so a percentage or a recharge rate has something to act on;
  // the mod under test sits alone in its own slot.
  const items: Build["items"] = {};
  for (const other of ["Body Armour", "Helmet", "Gloves", "Boots", "Ring 1", "Amulet"] as ItemSlot[]) {
    if (other === slot) continue;
    const base = best(other === "Ring 1" ? "Ring" : other);
    if (base) items[other] = { baseId: base.id, rarity: "Rare", mods: [], extraStats: { ...gearStats } };
  }
  items[slot] = { baseId, rarity: modId ? "Magic" : "Normal", mods: modId ? [{ id: modId }] : [] };
  b.items = items;
  b.skills = [{ active: { skillId: "FireballPlayer", level: 20 }, supports: [] }];
  b.mainSkill = 0;
  return b;
}

const state = (modId: string | undefined, baseId: string, slot: ItemSlot) => {
  const r = calcBuild(gd, build(modId, baseId, slot), { quiet: true });
  return { numbers: JSON.stringify({ defence: r.defence, dps: Math.round(r.totalDps ?? 0) }), reported: r.notCalculated.map((n) => n.stat) };
};

const mods = [...gd.mods.values()].filter((m) => m.domain === "item" && (m.stats?.length ?? 0) > 0);
const sample = limit ? mods.slice(0, limit) : mods;
const silent: { id: string; base: string; stats: string[] }[] = [];
let byEffect = 0;
let byReport = 0;
let skipped = 0;

for (const mod of sample) {
  const tag = mod.spawnWeights?.find((w) => w.weight > 0)?.tag;
  const base = tag ? baseForTag(tag) : best("Body Armour");
  const slot = base ? slotFor(base.itemClass) : undefined;
  if (!base || !slot) {
    skipped++;
    continue;
  }
  const plain = state(undefined, base.id, slot);
  const withMod = state(mod.id, base.id, slot);
  if (withMod.numbers !== plain.numbers) byEffect++;
  else if (withMod.reported.some((s) => !plain.reported.includes(s))) byReport++;
  else silent.push({ id: mod.id, base: base.name, stats: mod.stats.map((s) => s.id) });
}

console.log(`item mods ${sample.length} | change a number: ${byEffect} | reported: ${byReport} | no usable base: ${skipped} | silent: ${silent.length}`);
for (const s of silent.slice(0, 20)) console.log(`  SILENT ${s.id} on ${s.base} [${s.stats.join(", ")}]`);
