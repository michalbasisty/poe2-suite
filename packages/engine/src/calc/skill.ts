import type { GameData } from "@poe2/gamedata";
import type { DamageType, HitSkill } from "./hit.ts";
import { DAMAGE_TYPES } from "./hit.ts";

/** Build the hit input for a player spell from its gem level stats (spell base damage, crit, cast time). */
export function spellHit(gd: GameData, skillId: string, level: number, statSet = 0): HitSkill {
  const skill = gd.skills.get(skillId);
  if (!skill) throw new Error(`Unknown skill ${skillId}`);
  const set = skill.statSets[statSet];
  const stats = set?.levels.get(level)?.stats ?? {};
  const base: HitSkill["base"] = {};
  for (const t of DAMAGE_TYPES) {
    const key = t.toLowerCase();
    const min = stats[`spell_minimum_base_${key}_damage`] ?? 0;
    const max = stats[`spell_maximum_base_${key}_damage`] ?? 0;
    if (min || max) base[t as DamageType] = { min, max };
  }
  return {
    name: skill.name,
    keywords: skill.types,
    base,
    baseRate: skill.castTime ? 1 / skill.castTime : 1,
    baseCrit: set?.critChance ?? 0,
  };
}
