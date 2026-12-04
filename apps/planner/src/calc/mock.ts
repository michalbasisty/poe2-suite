/**
 * A stand-in for calcBuild (stream B) so the UI can be built and tried before the engine lands.
 * It reads the real build (tree nodes, item mods, gems) and handles a handful of common stats so
 * numbers move when you click things, with breakdowns from the real sources. Every number it
 * returns is marked unverified, and everything it doesn't handle goes to "not calculated".
 * Do not trust these numbers: the UI shows a MOCK banner while this is in use.
 */
import type { Build, BuildResult, MinionDetail, SkillResult, StatLine } from "@poe2/engine/build";
import { ATTRIBUTE_CHOICE, type PlannerData } from "../data/types.ts";
import { connected, nodeView, TreeIndex } from "../tree/logic.ts";

interface Source {
  source: string;
  stat: string;
  value: number;
  text: string;
}

const HANDLED: Record<string, string> = {
  base_maximum_life: "life.flat",
  "maximum_life_+%": "life.inc",
  base_maximum_mana: "mana.flat",
  "maximum_mana_+%": "mana.inc",
  base_maximum_energy_shield: "es.flat",
  "maximum_energy_shield_+%": "es.inc",
  base_physical_damage_reduction_rating: "armour.flat",
  "physical_damage_reduction_rating_+%": "armour.inc",
  base_evasion_rating: "evasion.flat",
  "evasion_rating_+%": "evasion.inc",
  "base_fire_damage_resistance_%": "res.fire",
  "base_cold_damage_resistance_%": "res.cold",
  "base_lightning_damage_resistance_%": "res.lightning",
  "base_chaos_damage_resistance_%": "res.chaos",
  "base_resist_all_elements_%": "res.all",
  base_strength: "attr.str",
  base_dexterity: "attr.dex",
  base_intelligence: "attr.int",
  additional_strength: "attr.str",
  additional_dexterity: "attr.dex",
  additional_intelligence: "attr.int",
  additional_all_attributes: "attr.all",
  "base_movement_velocity_+%": "move.inc",
  "minion_maximum_life_+%": "minion.life.inc",
  "minion_damage_+%": "minion.damage.inc",
  "minion_attack_speed_+%": "minion.speed.inc",
  "minion_attack_and_cast_speed_+%": "minion.speed.inc",
  "minion_elemental_resistance_%": "minion.res.ele",
  "minion_chaos_resistance_%": "minion.res.chaos",
  "minion_movement_speed_+%": "minion.move.inc",
  "base_spirit": "spirit.flat",
  "damage_+%": "damage.inc",
  "spell_damage_+%": "damage.inc",
  "attack_speed_+%": "speed.inc",
  "critical_strike_chance_+%": "crit.inc",
};

/** Mod stat values for an item mod: the rolled values or the middle of the range. */
function modValues(data: PlannerData, modId: string, values?: number[]): { id: string; value: number }[] {
  const mod = modIndex(data).get(modId);
  if (!mod) return [];
  return mod.stats.map((s, i) => ({ id: s.id, value: values?.[i] ?? Math.round((s.min + s.max) / 2) }));
}

const modCache = new WeakMap<PlannerData, Map<string, PlannerData["mods"][number]>>();
function modIndex(data: PlannerData) {
  let m = modCache.get(data);
  if (!m) modCache.set(data, (m = new Map(data.mods.map((x) => [x.id, x]))));
  return m;
}
const treeCache = new WeakMap<PlannerData, TreeIndex>();
export function treeIndex(data: PlannerData): TreeIndex {
  let t = treeCache.get(data);
  if (!t) treeCache.set(data, (t = new TreeIndex(data.tree.nodes)));
  return t;
}

export function mockCalc(data: PlannerData, build: Build): BuildResult {
  const idx = treeIndex(data);
  const cls = data.classes.find((c) => c.name === build.className) ?? data.classes[0]!;
  const sources: Source[] = [];
  const allocated = new Set(build.tree.nodes);
  const live = connected(idx, cls, allocated);
  const orphanIds = [...allocated].filter((id) => idx.has(id) && !live.has(id) && idx.get(id)!.kind !== "classStart" && idx.get(id)!.kind !== "ascendancyStart");
  const missing = [...allocated].filter((id) => !idx.has(id));

  for (const id of live) {
    const n = nodeView(idx.get(id)!, cls.name, build.ascendancy);
    const one = Object.keys(n.stats).length === 1;
    for (const [stat, value] of Object.entries(n.stats)) {
      if (stat === "display_passive_attribute_text") continue;
      sources.push({ source: `Tree: ${n.name || n.id}`, stat, value, text: one ? (n.lines[0] ?? stat) : n.lines.join(" / ") });
    }
    if (n.attribute) {
      const pick = build.tree.choices?.[id];
      const name = pick === ATTRIBUTE_CHOICE.str ? "strength" : pick === ATTRIBUTE_CHOICE.dex ? "dexterity" : pick === ATTRIBUTE_CHOICE.int ? "intelligence" : undefined;
      if (name) sources.push({ source: `Tree: ${n.name}`, stat: `base_${name}`, value: 5, text: `+5 to ${name[0]!.toUpperCase()}${name.slice(1)}` });
    }
  }
  for (const [slot, item] of Object.entries(build.items)) {
    if (!item) continue;
    const base = data.bases.find((b) => b.id === item.baseId);
    const label = `${slot}: ${item.name || item.uniqueName || base?.name || "item"}`;
    for (const m of item.mods) {
      const mod = modIndex(data).get(m.id);
      for (const s of modValues(data, m.id, m.values)) sources.push({ source: label, stat: s.id, value: s.value, text: mod?.text ?? s.id });
    }
    for (const [stat, value] of Object.entries(item.extraStats ?? {})) sources.push({ source: label, stat, value, text: stat });
    // Base defences.
    const prop = (k: string) => {
      const v = base?.props[k];
      return typeof v === "number" ? v : v ? (v.min + v.max) / 2 : 0;
    };
    if (prop("armour")) sources.push({ source: label, stat: "base_physical_damage_reduction_rating", value: prop("armour"), text: `Armour: ${prop("armour")}` });
    if (prop("evasion")) sources.push({ source: label, stat: "base_evasion_rating", value: prop("evasion"), text: `Evasion: ${prop("evasion")}` });
    if (prop("energy_shield")) sources.push({ source: label, stat: "base_maximum_energy_shield", value: prop("energy_shield"), text: `Energy Shield: ${prop("energy_shield")}` });
  }

  const by = (key: string) => sources.filter((s) => HANDLED[s.stat] === key);
  const sum = (key: string) => by(key).reduce((a, s) => a + s.value, 0);
  const parts = (key: string, kind: "flat" | "inc") => by(key).map((s) => ({ source: s.source, value: s.value, kind, text: s.text }));
  const breakdowns: Record<string, StatLine> = {};

  // Attributes
  const attr = (k: "str" | "dex" | "int") => cls[k] + sum(`attr.${k}`) + sum("attr.all");
  const str = attr("str");
  const dex = attr("dex");
  const int = attr("int");
  for (const [k, v] of [["str", str], ["dex", dex], ["int", int]] as const) {
    breakdowns[`defence.attributes.${k}`] = { value: v, label: k.toUpperCase(), formula: "class base + flat", parts: [{ source: `Class: ${cls.name}`, value: cls[k], kind: "base" }, ...parts(`attr.${k}`, "flat"), ...parts("attr.all", "flat")] };
  }

  const pool = (path: string, label: string, base: { source: string; value: number }[], key: string) => {
    const flat = base.reduce((a, b) => a + b.value, 0) + sum(`${key}.flat`);
    const inc = sum(`${key}.inc`);
    const value = Math.round(flat * (1 + inc / 100));
    breakdowns[path] = {
      value,
      label,
      formula: "(base + flat) x (1 + increased)",
      parts: [...base.map((b) => ({ ...b, kind: "base" as const })), ...parts(`${key}.flat`, "flat"), ...parts(`${key}.inc`, "inc")],
    };
    return value;
  };
  const life = pool("defence.life", "Life", [{ source: `Class: ${cls.name}`, value: 28 }, { source: `Level ${build.level}`, value: 12 * (build.level - 1) }, { source: `Strength ${str}`, value: Math.floor(str / 2) * 2 }].filter((b) => b.value), "life");
  const mana = pool("defence.mana", "Mana", [{ source: `Class: ${cls.name}`, value: 30 }, { source: `Level ${build.level}`, value: 4 * (build.level - 1) }, { source: `Intelligence ${int}`, value: Math.floor(int / 2) * 2 }].filter((b) => b.value), "mana");
  const energyShield = pool("defence.energyShield", "Energy Shield", [], "es");
  const armour = pool("defence.armour", "Armour", [], "armour");
  const evasion = pool("defence.evasion", "Evasion", [], "evasion");
  const spirit = pool("defence.spirit", "Spirit", [], "spirit");
  const cap = { fire: 75, cold: 75, lightning: 75, chaos: 75 };
  const res = (k: keyof typeof cap) => {
    const own = parts(`res.${k}`, "flat");
    const all = k === "chaos" ? [] : parts("res.all", "flat");
    const raw = [...own, ...all].reduce((a, b) => a + b.value, 0);
    const value = Math.min(cap[k], raw);
    breakdowns[`defence.resists.${k}`] = { value, label: `${k} resistance`, formula: `min(cap ${cap[k]}, sum)`, parts: [...own, ...all] };
    return value;
  };
  const resists = { fire: res("fire"), cold: res("cold"), lightning: res("lightning"), chaos: res("chaos") };

  // Skills
  const enemy = build.config.enemy;
  const skills: SkillResult[] = build.skills.map((g, i) => {
    const skill = data.skills[g.active.skillId];
    const supports = g.supports.filter((s) => s.enabled !== false);
    const supportMore = 1 + supports.length * 0.15;
    if (skill?.minion) {
      const count = g.minionCount ?? 3;
      const level = g.minionLevel ?? Math.min(90, 10 + g.active.level * 3);
      const lifeInc = sum("minion.life.inc");
      const dmgInc = sum("minion.damage.inc");
      const speedInc = sum("minion.speed.inc");
      const mLife = Math.round((200 + level * 40) * (1 + lifeInc / 100));
      const hit = (8 + level * 1.6) * (1 + dmgInc / 100) * supportMore;
      const speed = 1.2 * (1 + speedInc / 100);
      const crit = 5;
      const dps = hit * speed * (1 + (crit / 100) * 1);
      const minionPath = `skills.${i}.minions.0`;
      breakdowns[`${minionPath}.life`] = { value: mLife, label: "Minion life", formula: "level table x variety multiplier x (1 + increased)", parts: [{ source: `Monster level ${level}`, value: 200 + level * 40, kind: "base" }, ...parts("minion.life.inc", "inc")] };
      breakdowns[`${minionPath}.skills.0.dps`] = {
        value: dps,
        label: "Minion DPS (one)",
        formula: "average hit x speed x crit factor",
        parts: [
          { source: `Monster level ${level}`, value: 8 + level * 1.6, kind: "base" },
          ...parts("minion.damage.inc", "inc"),
          ...supports.map((s) => ({ source: `Support: ${data.skills[s.skillId]?.name ?? s.skillId}`, value: 15, kind: "more" as const })),
          ...parts("minion.speed.inc", "inc").map((p) => ({ ...p, text: `${p.text} (speed)` })),
        ],
      };
      const minionMods = sources.filter((s) => s.stat.startsWith("minion_"));
      const minion: MinionDetail = {
        id: `${g.active.skillId}Minion`,
        name: skill.name.replace(/^(Summon|Raise) /, ""),
        count,
        level,
        life: mLife,
        energyShield: 0,
        armour: Math.round(level * 12),
        evasion: Math.round(level * 8),
        block: 0,
        movementSpeed: 1 + sum("minion.move.inc") / 100,
        accuracy: Math.round(level * 15),
        resists: { fire: sum("minion.res.ele"), cold: sum("minion.res.ele"), lightning: sum("minion.res.ele"), chaos: sum("minion.res.chaos") },
        skills: [
          { name: "Basic attack", dps, totalDps: dps * count, averageHit: hit, critChance: crit, critMultiplier: 200, speed, hitChance: 90, damage: { Physical: { min: hit * 0.8, max: hit * 1.2 } }, ailments: [{ name: "Bleed", dps: hit * 0.1 }] },
          { name: "Command skill", dps: 0, totalDps: 0, averageHit: hit * 3, critChance: crit, critMultiplier: 200, speed: 0.25, kind: "command" },
        ],
        modifiers: [
          ...minionMods.map((s) => ({ source: s.source, text: s.text, applied: HANDLED[s.stat] !== undefined })),
          ...supports.map((s) => ({ source: `Support: ${data.skills[s.skillId]?.name ?? s.skillId}`, text: "Support stats (mock: 15% more damage)", applied: true })),
        ],
        dataSource: "mock",
      };
      return {
        group: i,
        name: skill.name,
        hitDps: dps * count,
        dotDps: (hit * 0.1) * count,
        totalDps: dps * count + hit * 0.1 * count,
        averageHit: hit,
        critChance: crit,
        critMultiplier: 200,
        speed,
        hitChance: 90,
        minions: [minion],
        minionLimit: count,
      };
    }
    const inc = sum("damage.inc");
    const avg = (10 + g.active.level * 6) * (1 + inc / 100) * supportMore * (1 - (enemy.resists.Fire ?? 0) / 100);
    const speed = 1.4 * (1 + sum("speed.inc") / 100);
    const critChance = Math.min(100, 5 * (1 + sum("crit.inc") / 100));
    const hitDps = avg * speed * (1 + critChance / 100);
    breakdowns[`skills.${i}.hitDps`] = {
      value: hitDps,
      label: "Hit DPS",
      formula: "average hit x speed x (1 + crit chance x (crit multi - 1))",
      parts: [{ source: `Gem level ${g.active.level}`, value: 10 + g.active.level * 6, kind: "base" }, ...parts("damage.inc", "inc"), ...supports.map((s) => ({ source: `Support: ${data.skills[s.skillId]?.name ?? s.skillId}`, value: 15, kind: "more" as const }))],
    };
    return { group: i, name: skill?.name ?? g.active.skillId, hitDps, dotDps: 0, totalDps: hitDps, averageHit: avg, critChance, critMultiplier: 200, speed, hitChance: 95 };
  });

  const notCalculated = sources.filter((s) => !HANDLED[s.stat]).map((s) => ({ source: s.source, stat: s.stat, text: s.text }));
  const conditionsAvailable = [
    ...new Set(
      sources.flatMap((s) => {
        const m = /_(while|if|when|on)_(.+?)(?:_recently)?$/.exec(s.stat);
        return m ? [`${m[1]} ${m[2]!.replace(/_/g, " ")}`] : [];
      }),
    ),
  ].sort();

  const main = skills[build.mainSkill];
  return {
    gameVersion: data.version,
    defence: {
      life,
      mana,
      energyShield,
      spirit,
      armour,
      evasion,
      block: 0,
      resists,
      maxResists: cap,
      attributes: { str, dex, int },
      movementSpeed: 1 + sum("move.inc") / 100,
      breakdown: Object.fromEntries(
        Object.entries(breakdowns)
          .filter(([k]) => k.startsWith("defence."))
          .map(([k, v]) => [k.replace(/^defence\.(resists\.)?(attributes\.)?/, "").replace(/^(fire|cold|lightning|chaos)$/, "$1Resist"), v]),
      ),
    },
    skills,
    main,
    totalDps: skills.filter((s, i) => build.skills[i]?.includeInTotal !== false).reduce((a, s) => a + s.totalDps, 0),
    conditionsAvailable,
    notCalculated,
    treeIssues: { orphans: orphanIds, missing },
    warnings: ["Numbers come from the mock calculator, not the engine."],
    breakdowns: Object.fromEntries(Object.entries(breakdowns).filter(([k]) => !k.startsWith("defence."))),
    unverified: Object.keys(breakdowns),
  };
}
