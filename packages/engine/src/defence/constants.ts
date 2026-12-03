/**
 * Character numbers the game keeps in code or in files RePoE doesn't export. Each one says where
 * it came from and whether it has been checked in game. When our own extraction reaches the
 * character default stats (Characters.dat / the default .ot stats), these should be read from
 * there instead; until then they live here, in one place, and unverified ones show as warnings.
 */

export interface GameConstant {
  value: number;
  /** Game stat id, when the game has one for it. */
  stat?: string;
  source: string;
  verified: boolean;
}

const c = (value: number, source: string, verified: boolean, stat?: string): GameConstant => ({ value, source, verified, stat });
const POE2DB = "poe2db Character class 'Character Default' table (0.5)";

export const CHARACTER = {
  /** Class base life / mana come from game data (characters.json); these are what level adds. */
  lifePerLevel: c(12, POE2DB, false, "life_per_level"),
  manaPerLevel: c(4, POE2DB, false, "mana_per_level"),
  accuracyPerLevel: c(3, POE2DB, false, "accuracy_rating_per_level"),
  baseEvasion: c(27, POE2DB, false, "base_evasion_rating"),
  lifePerStrength: c(2, "PoE 2 attribute tooltip (+2 Life per Strength)", false),
  manaPerIntelligence: c(2, "PoE 2 attribute tooltip (+2 Mana per Intelligence)", false),
  accuracyPerDexterity: c(6, "PoE 2 attribute tooltip (+6 Accuracy per Dexterity)", false),
  /** +5 to the chosen attribute on "+5 to any Attribute" tree nodes. */
  attributeNodeValue: c(5, "tree node text (+5 to any Attribute)", true),

  maxResist: c(75, POE2DB, false, "base_maximum_all_resistances_%"),
  resistHardCap: c(90, "PoE 2 maximum resistance cap", false),
  maxBlock: c(75, POE2DB, false, "object_inherent_base_maximum_block_%_from_ot"),
  maxEvade: c(95, "GameConstants.DefaultMaxEvadeChancePercent (read from game data at runtime)", true, "base_maximum_chance_to_evade_%"),
  maxPhysicalReduction: c(90, POE2DB, false, "maximum_physical_damage_reduction_%"),
  /** Armour reduction = armour / (armour + factor x hit). */
  armourFactor: c(10, "mobalytics armour guide (AR / (AR + 10 x damage)), 0.3", false),
  /** Share of a deflected hit's damage that is prevented. */
  deflectPrevented: c(40, "GameConstants.BasePercentDamageDeflected (read from game data at runtime)", true),
  energyShieldRechargePerMinute: c(750, POE2DB, false, "energy_shield_recharge_rate_per_minute_%"),
  manaRegenPerMinute: c(240, POE2DB, false, "character_inherent_mana_regeneration_rate_per_minute_%"),

  /** Spirit from campaign quests when the build is set to "campaign done". */
  questSpirit: c(100, "campaign quest rewards (30 + 30 + 40)", false),
  /** Resistance penalty after the campaign, by config counter "resistPenalty". */
  resistPenalty: c(0, "no fixed penalty assumed; set config counter resistPenalty", false),
} as const;

export type CharacterConstant = keyof typeof CHARACTER;

export function unverifiedConstants(): string[] {
  return Object.entries(CHARACTER)
    .filter(([, v]) => !v.verified)
    .map(([k, v]) => `${k} = ${v.value} (${v.source})`);
}
