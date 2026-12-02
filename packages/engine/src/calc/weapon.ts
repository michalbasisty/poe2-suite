import type { GameData } from "@poe2/gamedata";
import { context, ModStore, type Modifier } from "../mods.ts";
import type { BuildItem } from "../build.ts";
import { interpretStats } from "../stats.ts";
import { DAMAGE_TYPES, type DamageType, type HitSkill } from "./hit.ts";

/**
 * A weapon's own numbers after its local mods: base damage per type, attack time, crit chance.
 * Local mods ("Adds 10 to 20 Physical Damage", "30% increased Physical Damage" on the weapon)
 * only change this weapon; everything else on the item goes to the character as global mods.
 */
export interface Weapon {
  name: string;
  itemClass: string;
  damage: Partial<Record<DamageType, { min: number; max: number }>>;
  attackTime: number;
  critChance: number;
  range: number;
  /** Non-local modifiers from the weapon, for the character. */
  globalMods: Modifier[];
}

function prop(p: Record<string, unknown>, key: string, fallback = 0): number {
  const v = p[key];
  if (typeof v === "number") return v;
  if (v && typeof v === "object" && "max" in v) return Number((v as { max: number }).max);
  return fallback;
}

export function weaponFromItem(gd: GameData, item: BuildItem, source = "Weapon"): Weapon {
  const base = gd.baseItems.get(item.baseId);
  if (!base) throw new Error(`Unknown base ${item.baseId}`);
  const p = base.properties as Record<string, unknown>;

  const stats: Record<string, number> = {};
  const mods = [...base.implicits.map((id) => ({ id, values: undefined as number[] | undefined })), ...item.mods];
  for (const ref of mods) {
    const mod = gd.mods.get(ref.id);
    mod?.stats.forEach((st, i) => (stats[st.id] = (stats[st.id] ?? 0) + (ref.values?.[i] ?? st.max)));
  }
  for (const [k, v] of Object.entries(item.extraStats ?? {})) stats[k] = (stats[k] ?? 0) + v;

  const interpreted = interpretStats(stats, { translations: gd.translations, source: `item:${source}` });
  const all = interpreted.flatMap((i) => i.mods);
  const local = new ModStore().add(...all.filter((m) => m.name.startsWith("Local")));
  const globalMods = all.filter((m) => !m.name.startsWith("Local"));
  const ctx = context([]);

  const damage: Weapon["damage"] = {};
  for (const t of DAMAGE_TYPES) {
    const key = t.toLowerCase();
    let min = prop(p, `${key}_damage_min`) + local.sum("BASE", [`Local${t}Min`], ctx);
    let max = prop(p, `${key}_damage_max`) + local.sum("BASE", [`Local${t}Max`], ctx);
    if (t === "Physical") {
      // Quality on weapons is increased physical damage.
      const inc = local.sum("INC", ["LocalPhysicalDamage"], ctx) + (item.quality ?? 0);
      min *= 1 + inc / 100;
      max *= 1 + inc / 100;
    }
    if (min > 0 || max > 0) damage[t] = { min: Math.round(min), max: Math.round(max) };
  }
  const baseTime = prop(p, "attack_time", 1000) / 1000;
  const speedInc = local.sum("INC", ["LocalAttackSpeed"], ctx);
  const baseCrit = prop(p, "critical_strike_chance", 500) / 100;
  const crit = baseCrit + local.sum("BASE", ["LocalCritChance"], ctx) + baseCrit * (local.sum("INC", ["LocalCritChance"], ctx) / 100);

  return {
    name: item.name ?? base.name,
    itemClass: base.itemClass,
    damage,
    attackTime: baseTime / (1 + speedInc / 100),
    critChance: crit,
    range: prop(p, "range"),
    globalMods,
  };
}

/** Hit input for an attack skill with a weapon: weapon damage x the skill's damage multiplier. */
export function attackHit(gd: GameData, skillId: string, level: number, weapon: Weapon, statSet = 0): HitSkill {
  const skill = gd.skills.get(skillId);
  if (!skill) throw new Error(`Unknown skill ${skillId}`);
  const set = skill.statSets[statSet];
  const lvl = set?.levels.get(level);
  const mult = (lvl?.damageMultiplier ?? 100) / 100;
  const base: HitSkill["base"] = {};
  for (const [t, r] of Object.entries(weapon.damage)) base[t as DamageType] = { min: r.min * mult, max: r.max * mult };
  return {
    name: skill.name,
    keywords: [...skill.types, ...weaponKeywords(weapon.itemClass)],
    base,
    baseRate: 1 / weapon.attackTime,
    baseCrit: weapon.critChance,
    addedEffectiveness: mult,
  };
}

/**
 * Keywords an attack with this weapon class carries, matching the stat names:
 * "Two Hand Mace" -> TwoHandMace, Mace, TwoHanded, Melee ("mace_damage_+%", "two_handed_...").
 */
export function weaponKeywords(itemClass: string): string[] {
  const out = [itemClass.replace(/\s+/g, "")];
  const m = /^(One|Two) Hand (\w+)$/.exec(itemClass);
  const family = m ? m[2]! : itemClass.replace(/\s+/g, "");
  if (m) out.push(family, m[1] === "One" ? "OneHanded" : "TwoHanded");
  else if (["Bow", "Crossbow", "Staff", "Quarterstaff", "Spear"].includes(family)) out.push("TwoHanded");
  else out.push("OneHanded");
  if (!["Bow", "Crossbow", "Wand", "Staff", "Sceptre"].includes(family)) out.push("Melee");
  return [...new Set(out)];
}
