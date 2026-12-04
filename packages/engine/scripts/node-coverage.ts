// Behavioural coverage: every passive notable the player can allocate must either change a number or be
// reported as not applied. A node that does neither is "silently does nothing" — the rule the project
// forbids. Usage: pnpm --filter @poe2/engine nodes [gamedata dir]
//
// The probe is deliberately broad: a Witch at 90 with rare gear, a two-handed mace and a bow equipped,
// and a spell, a melee attack, a bow attack, a DoT and a minion, with each node's own conditions on.
// Exit code 1 lists the nodes that are still silent.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { GameData } from "@poe2/gamedata";
// Everything through the package entry point: mixing "../src/x.ts" and "@poe2/engine" loads the
// registries in src/stats.ts twice, and stats registered by the defence modules go missing.
import { calcBuild, classStartNode, emptyBuild, interpretStats, type Build, type ItemSlot } from "@poe2/engine";

const cache = join(import.meta.dirname, "../../../.cache/gamedata");
const dir = process.argv[2] ?? join(cache, readdirSync(cache).sort().pop()!);
const gd = GameData.fromDir(dir);

const className = "Witch";
const start = classStartNode(gd, className);
const best = (itemClass: string) =>
  [...gd.baseItems.values()].filter((b) => b.itemClass === itemClass).sort((a, b) => (b.dropLevel ?? 0) - (a.dropLevel ?? 0))[0];

/** Gear the probe assumes: enough base life, ES, armour, deflection, regen and block for percentages to show. */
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
  "base_spell_block_chance_%": 20,
};

function probeBuild(nodes: number[], conditions: string[], ascendancy?: string): Build {
  const b = emptyBuild(gd.version, className);
  b.level = 90;
  // Nodes with an ascendancy variant only show that payload when the ascendancy is chosen.
  if (ascendancy) b.ascendancy = ascendancy;
  b.tree = { ...b.tree, nodes: start === undefined ? [] : [start, ...nodes] };
  const items: Build["items"] = {};
  const mace = best("Two Hand Mace");
  if (mace) items["Weapon 1"] = { baseId: mace.id, rarity: "Normal", mods: [] };
  const bow = best("Bow");
  if (bow) items["Weapon 2"] = { baseId: bow.id, rarity: "Normal", mods: [] };
  for (const slot of ["Body Armour", "Helmet", "Gloves", "Boots"] as ItemSlot[]) {
    const base = best(slot);
    if (base) items[slot] = { baseId: base.id, rarity: "Rare", mods: [], extraStats: { ...gearStats } };
  }
  b.items = items;
  b.skills = [
    { active: { skillId: "FireballPlayer", level: 20 }, supports: [] },
    { active: { skillId: "BoneshatterPlayer", level: 20 }, supports: [] },
    { active: { skillId: "LightningArrowPlayer", level: 20 }, supports: [] },
    { active: { skillId: "ContagionPlayer", level: 20 }, supports: [] },
    { active: { skillId: "RaiseZombiePlayer", level: 20 }, supports: [] },
  ];
  b.mainSkill = 0;
  b.config = { ...b.config, conditions };
  return b;
}

/** Everything a person would look at: the whole defence block and each skill's DPS. */
function state(nodes: number[], conditions: string[], ascendancy?: string): string {
  const r = calcBuild(gd, probeBuild(nodes, conditions, ascendancy), { quiet: true });
  return JSON.stringify({ defence: r.defence, dps: r.skills.map((s) => Math.round(s.totalDps ?? 0)) });
}

/** What the build reports as not applied, for the second half of the rule. */
function reported(nodes: number[], conditions: string[], ascendancy?: string): string[] {
  const r = calcBuild(gd, probeBuild(nodes, conditions, ascendancy), { quiet: true });
  return r.notCalculated.map((n) => n.stat).sort();
}

const notable = [...gd.tree.nodes.values()].filter(
  (n) => (n.kind === "notable" || n.kind === "keystone") && Object.keys(n.stats ?? {}).length && (!process.env.ONLY || n.key === process.env.ONLY),
);
const variantNodes = notable.filter((n) => (n.variants && Object.keys(n.variants).length) || (n.ascendancyVariants && Object.keys(n.ascendancyVariants).length)).length;
const silent: { key: string; name: string; stats: string[] }[] = [];
let byEffect = 0;
let byReport = 0;

for (const node of notable) {
  // Conditions the node's own stats ask for: "while low life" gets its switch on, or it can never act.
  const mods = interpretStats(node.stats, { translations: gd.translations, source: node.name });
  const conditions = [...new Set(mods.flatMap((s) => s.mods.map((m) => m.condition)).filter((c): c is string => !!c))];
  // A node with ascendancy variants is tested with the first ascendancy that has one.
  const ascendancy = Object.keys(node.ascendancyVariants ?? {})[0];
  const baseState = state([], conditions, ascendancy);
  const nodeState = state([node.id], conditions, ascendancy);
  if (nodeState !== baseState) {
    byEffect++;
    continue;
  }
  // No number moved; it is covered only if the node's stats are now in the "not calculated" list.
  const before = reported([], conditions, ascendancy);
  const after = reported([node.id], conditions, ascendancy);
  if (after.some((s) => !before.includes(s))) byReport++;
  else silent.push({ key: node.key ?? "?", name: node.name, stats: Object.keys(node.stats) });
}

console.log(
  `nodes ${notable.length} (${variantNodes} carry a class or ascendancy variant) | change a number: ${byEffect} | reported instead: ${byReport} | silent: ${silent.length}`,
);
if (silent.length) {
  console.log("Silent nodes (neither a number nor a report):");
  for (const s of silent) console.log(`  ${s.key}  ${s.name}  [${s.stats.join(", ")}]`);
  process.exit(1);
}
