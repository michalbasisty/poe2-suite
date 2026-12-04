// Item-mod coverage: every item mod, on a base it can spawn on and whose values it can scale, must change
// a number, be reported, or at least be applied by the calculation. Usage:
//   pnpm --filter @poe2/engine mods [gamedata dir] [limit]
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { GameData } from "@poe2/gamedata";
import { calcBuild, classStartNode, emptyBuild, modApplied, type Build, type ItemSlot } from "@poe2/engine";

const cache = join(import.meta.dirname, "../../../.cache/gamedata");
const dir = process.argv[2] ?? join(cache, readdirSync(cache).sort().pop()!);
const limit = Number(process.argv[3] ?? 0);
const gd = GameData.fromDir(dir);

const className = "Witch";
const start = classStartNode(gd, className);
const best = (itemClass: string) =>
  [...gd.baseItems.values()].filter((b) => b.itemClass === itemClass).sort((a, b) => (b.dropLevel ?? 0) - (a.dropLevel ?? 0))[0];

/** Slot an item class goes in. */
const slotFor = (itemClass: string): ItemSlot | undefined => {
  if (/Body Armour/i.test(itemClass)) return "Body Armour";
  if (/Helmet/i.test(itemClass)) return "Helmet";
  if (/Gloves/i.test(itemClass)) return "Gloves";
  if (/Boots/i.test(itemClass)) return "Boots";
  if (/Ring/i.test(itemClass)) return "Ring 1";
  if (/Amulet/i.test(itemClass)) return "Amulet";
  if (/Belt/i.test(itemClass)) return "Belt";
  if (/Shield|Quiver/i.test(itemClass)) return "Offhand 1";
  if (/Wand|Sceptre|Staff|Mace|Sword|Axe|Bow|Crossbow|Spear|Flail|Dagger|Claw/i.test(itemClass)) return "Weapon 1";
  return undefined;
};

/** Baseline in the other slots, so a percentage or a recharge rate has something to act on. */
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
  additional_strength: 100,
  additional_dexterity: 100,
  additional_intelligence: 100,
};

/** A base that can carry the mod, preferring one whose own values the mod scales. */
const baseFor = (mod: { id: string; type?: string; spawnWeights?: { tag: string; weight: number }[] }) => {
  // Implicits and unique mods often carry no spawn tag but name their item class in the id
  // ("MaceImplicitEnemiesExplodeOnCrit1"), and a local weapon stat on an armour piece is invisible.
  const named: Record<string, string> = {
    Mace: "One Hand Mace",
    Sword: "One Hand Sword",
    Axe: "One Hand Axe",
    Bow: "Bow",
    Wand: "Wand",
    Staff: "Staff",
    Claw: "Claw",
    Dagger: "Dagger",
    Spear: "Spear",
    Flail: "Flail",
    Sceptre: "Sceptre",
    Quiver: "Quiver",
    Shield: "Shield",
    Helmet: "Helmet",
    Gloves: "Gloves",
    Boots: "Boots",
    Body: "Body Armour",
    Ring: "Ring",
    Amulet: "Amulet",
    Belt: "Belt",
  };
  const prefix = Object.keys(named).find((p) => mod.id.startsWith(p));
  if (prefix) {
    const byClass = best(named[prefix]!);
    if (byClass) return byClass;
  }
  const tags = (mod.spawnWeights ?? []).filter((w) => w.weight > 0).map((w) => w.tag);
  const tagged = tags
    .map((tag) => [...gd.baseItems.values()].find((b) => (b.tags ?? []).includes(tag) && slotFor(b.itemClass)))
    .find(Boolean);
  const t = mod.type ?? "";
  const wants = /Evasion/i.test(t)
    ? (b: { properties?: Record<string, unknown> }) => !!b.properties?.evasion
    : /EnergyShield/i.test(t)
      ? (b: { properties?: Record<string, unknown> }) => !!b.properties?.energy_shield
      : /Block/i.test(t)
        ? (b: { properties?: Record<string, unknown> }) => !!b.properties?.block
        : /Armour|PhysicalDamageReduction/i.test(t)
          ? (b: { properties?: Record<string, unknown> }) => !!b.properties?.armour
          : undefined;
  // A weapon-local mod needs a weapon an attack can actually swing; otherwise the engine applies it and
  // nothing changes because the skill deals nothing with that base.
  const melee = best("Two Hand Mace");
  if (tagged && (!wants || wants(tagged))) {
    const isWeaponMod = /^Local/i.test(t) && /Weapon|Physical|Attack|Critical/i.test(t);
    if (isWeaponMod && melee && slotFor(tagged.itemClass) === "Weapon 1") return melee;
    return tagged;
  }
  if (wants) {
    const fitting = [...gd.baseItems.values()]
      .filter((b) => slotFor(b.itemClass) && wants(b))
      .sort((a, b) => (b.dropLevel ?? 0) - (a.dropLevel ?? 0))[0];
    if (fitting) return fitting;
  }
  return tagged ?? best("Body Armour");
};

function build(modId: string | undefined, baseId: string, slot: ItemSlot): Build {
  const b = emptyBuild(gd.version, className);
  b.level = 90;
  b.tree = { ...b.tree, nodes: start === undefined ? [] : [start] };
  const items: Build["items"] = {};
  for (const other of ["Body Armour", "Helmet", "Gloves", "Boots", "Ring 1", "Amulet"] as ItemSlot[]) {
    if (other === slot) continue;
    const base = best(other === "Ring 1" ? "Ring" : other);
    if (base) items[other] = { baseId: base.id, rarity: "Rare", mods: [], extraStats: { ...gearStats } };
  }
  // A weapon in the other hand when the mod under test is not one, so conversions and added damage have
  // physical damage to work on.
  if (slot !== "Weapon 1" && slot !== "Offhand 1") {
    const weapon = best("Two Hand Mace");
    if (weapon) items["Weapon 1"] = { baseId: weapon.id, rarity: "Normal", mods: [] };
  }
  items[slot] = { baseId, rarity: modId ? "Magic" : "Normal", mods: modId ? [{ id: modId }] : [] };
  b.items = items;
  // A spell, a generic melee attack that swings whatever weapon is equipped, and a bow attack: the three
  // ways an item mod shows up in a number.
  b.skills = [
    { active: { skillId: "FireballPlayer", level: 20 }, supports: [] },
    { active: { skillId: "MeleePlayer", level: 20 }, supports: [] },
    { active: { skillId: "LightningArrowPlayer", level: 20 }, supports: [] },
  ];
  b.mainSkill = 0;
  // An enemy that resists the elements, so a conversion changes the effective damage instead of the total.
  b.config = { ...b.config, enemy: { ...b.config.enemy, resists: { Fire: 40, Cold: 40, Lightning: 40, Chaos: 0 } } };
  return b;
}

/**
 * What the calculation did with the mod: numbers, newly reported stats, and whether the mod's own
 * modifiers were matched by any read. A mod whose effect needs a base the item cannot provide (ignite
 * chance with no ignite source) is still "applied": the engine acted on it, the context had nothing to
 * scale, which is also true in game.
 */
const state = (modId: string | undefined, baseId: string, slot: ItemSlot, stats: { id: string }[] = []) => {
  const r = calcBuild(gd, build(modId, baseId, slot), { quiet: true });
  // Keyed on the stat id, not the whole modifier: the probe does not know the item's rolled value.
  const ids = stats.map((s) => s.id);
  return {
    numbers: JSON.stringify({
      defence: r.defence,
      skills: r.skills.map((s) => ({ dps: Math.round(s.totalDps ?? 0), damage: s.damage })),
    }),
    reported: r.notCalculated.map((n) => n.stat),
    applied: [...modApplied].some((k) => ids.some((id) => k.startsWith(`${id}|`))),
  };
};

const mods = [...gd.mods.values()].filter((m) => m.domain === "item" && (m.stats?.length ?? 0) > 0);
const sample = limit ? mods.slice(0, limit) : mods;
const silent: { id: string; base: string; stats: string[] }[] = [];
let byEffect = 0;
let byReport = 0;
let byApplied = 0;
let byMetadata = 0;
let alreadyImplicit = 0;
let skipped = 0;

for (const mod of sample) {
  let base = baseFor(mod);
  // Many implicits are already on the base the tag leads to ("a belt implicit"), so adding the mod again
  // changes nothing; prefer a base without it, and otherwise skip it as already-present.
  if (base && (base.implicits ?? []).includes(mod.id)) {
    base = [...gd.baseItems.values()].find((b) => b.itemClass === base!.itemClass && !(b.implicits ?? []).includes(mod.id)) ?? undefined;
    if (!base) {
      alreadyImplicit++;
      continue;
    }
  }
  const slot = base ? slotFor(base.itemClass) : undefined;
  if (!base || !slot) {
    skipped++;
    continue;
  }
  const plain = state(undefined, base.id, slot);
  const withMod = state(mod.id, base.id, slot, mod.stats);
  if (withMod.numbers !== plain.numbers) byEffect++;
  else if (withMod.reported.some((s) => !plain.reported.includes(s))) byReport++;
  else if (withMod.applied) byApplied++;
  // "hidden" / "display" lines are metadata by design: the game does not show them either.
  else if (mod.stats.every((s) => /hidden|display/i.test(s.id))) byMetadata++;
  else silent.push({ id: mod.id, base: base.name, stats: mod.stats.map((s) => s.id) });
}

console.log(
  `item mods ${sample.length} | change a number: ${byEffect} | reported: ${byReport} | applied with no base: ${byApplied} | metadata: ${byMetadata} | already a base implicit: ${alreadyImplicit} | no usable base: ${skipped} | silent: ${silent.length}`,
);
const groups = new Map<string, { count: number; examples: string[] }>();
for (const s of silent) {
  const key = s.stats.join("+");
  const g = groups.get(key) ?? { count: 0, examples: [] };
  g.count++;
  if (g.examples.length < 2) g.examples.push(`${s.id}@${s.base}`);
  groups.set(key, g);
}
for (const [stat, g] of [...groups.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20)) {
  console.log(`  ${String(g.count).padStart(4)}  ${stat}   e.g. ${g.examples.join(", ")}`);
}
if (silent.length) process.exit(1);
