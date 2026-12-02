import type { Translations } from "@poe2/gamedata";
import type { ModTarget, ModType, Modifier } from "./mods.ts";

/**
 * Stat interpreter: turns a game stat id + value into engine Modifiers.
 *
 * - Whether a stat is "increased", "more" or flat comes from the game's own wording (stat
 *   descriptions), with the id's suffix as fallback. Units (permyriad, ms, per minute) also come
 *   from the descriptions.
 * - What the stat is about (damage, crit, speed...) comes from the STEMS table below: that part is
 *   ours, and every stat the table doesn't know is reported, never silently dropped.
 * - "minion_" stats target minions. Anything after the type marker ("_if_enemy_hit_recently",
 *   "_while_shapeshifted") becomes a condition the user switches on.
 */

export type StatStatus = "ok" | "conditional" | "unknown" | "ignored";

export interface InterpretedStat {
  stat: string;
  value: number;
  status: StatStatus;
  mods: Modifier[];
}

interface Stem {
  name: string;
  keywords?: string[];
}

const DAMAGE_TYPES = ["physical", "fire", "cold", "lightning", "chaos"] as const;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Stem (id minus "minion_", minus the type marker and condition) -> engine stat. */
export const STEMS: Record<string, Stem> = {
  damage: { name: "Damage" },
  global_damage: { name: "Damage" },
  elemental_damage: { name: "ElementalDamage" },
  attack_damage: { name: "Damage", keywords: ["Attack"] },
  spell_damage: { name: "Damage", keywords: ["Spell"] },
  melee_damage: { name: "Damage", keywords: ["Melee"] },
  projectile_damage: { name: "Damage", keywords: ["Projectile"] },
  area_damage: { name: "Damage", keywords: ["Area"] },
  attack_area_damage: { name: "Damage", keywords: ["Attack", "Area"] },
  hit_damage: { name: "Damage", keywords: ["Hit"] },
  spell_physical_damage: { name: "PhysicalDamage", keywords: ["Spell"] },
  commanded_skill_damage: { name: "Damage", keywords: ["Command"] },

  attack_speed: { name: "Speed", keywords: ["Attack"] },
  active_skill_attack_speed: { name: "Speed", keywords: ["Attack"] },
  base_cast_speed: { name: "Speed", keywords: ["Spell"] },
  cast_speed: { name: "Speed", keywords: ["Spell"] },
  active_skill_cast_speed: { name: "Speed", keywords: ["Spell"] },
  attack_and_cast_speed: { name: "Speed" },
  skill_speed: { name: "Speed" },
  action_speed: { name: "ActionSpeed" },

  critical_strike_chance: { name: "CritChance" },
  spell_critical_strike_chance: { name: "CritChance", keywords: ["Spell"] },
  attack_critical_strike_chance: { name: "CritChance", keywords: ["Attack"] },
  additional_base_critical_strike_chance: { name: "CritChanceBase" },
  base_critical_strike_multiplier: { name: "CritBonus" },
  critical_strike_multiplier: { name: "CritBonus" },
  base_spell_critical_strike_multiplier: { name: "CritBonus", keywords: ["Spell"] },
  attack_critical_strike_multiplier: { name: "CritBonus", keywords: ["Attack"] },
  critical_hit_damage_bonus: { name: "CritBonus" },

  accuracy_rating: { name: "Accuracy" },
  base_accuracy_rating: { name: "Accuracy" },

  maximum_life: { name: "Life" },
  base_maximum_life: { name: "Life" },
  maximum_mana: { name: "Mana" },
  base_maximum_mana: { name: "Mana" },
  maximum_energy_shield: { name: "EnergyShield" },
  base_maximum_energy_shield: { name: "EnergyShield" },
  evasion_rating: { name: "Evasion" },
  base_evasion_rating: { name: "Evasion" },
  physical_damage_reduction_rating: { name: "Armour" },
  base_physical_damage_reduction_rating: { name: "Armour" },
  armour: { name: "Armour" },
  global_defences: { name: "Defences" },
  spirit: { name: "Spirit" },
  base_spirit: { name: "Spirit" },

  additional_strength: { name: "Str" },
  additional_dexterity: { name: "Dex" },
  additional_intelligence: { name: "Int" },
  additional_all_attributes: { name: "AllAttributes" },
  additional_strength_and_dexterity: { name: "StrDex" },
  additional_strength_and_intelligence: { name: "StrInt" },
  additional_dexterity_and_intelligence: { name: "DexInt" },

  base_fire_damage_resistance: { name: "FireResist" },
  fire_damage_resistance: { name: "FireResist" },
  base_cold_damage_resistance: { name: "ColdResist" },
  cold_damage_resistance: { name: "ColdResist" },
  base_lightning_damage_resistance: { name: "LightningResist" },
  lightning_damage_resistance: { name: "LightningResist" },
  base_chaos_damage_resistance: { name: "ChaosResist" },
  chaos_resistance: { name: "ChaosResist" },
  chaos_damage_resistance: { name: "ChaosResist" },
  elemental_resistance: { name: "ElementalResist" },
  resist_all_elements: { name: "ElementalResist" },

  movement_speed: { name: "MovementSpeed" },
  damage_taken: { name: "DamageTaken" },
  base_movement_velocity: { name: "MovementSpeed" },
  skill_area_of_effect: { name: "AreaOfEffect" },
  base_skill_area_of_effect: { name: "AreaOfEffect" },
  skill_effect_duration: { name: "Duration" },
  block: { name: "BlockChance" },
  additional_physical_damage_reduction: { name: "PhysicalDamageReduction" },
  base_penetrate_elemental_resistances: { name: "ElementalPenetration" },
  penetrate_elemental_resistance: { name: "ElementalPenetration" },
  base_attack_damage_penetrates_elemental_resist: { name: "ElementalPenetration", keywords: ["Attack"] },
  deal_no_elemental_damage: { name: "DealNoElemental" },
  base_deal_no_chaos_damage: { name: "DealNoChaos" },
  deal_no_chaos_damage: { name: "DealNoChaos" },
  deal_no_physical_damage: { name: "DealNoPhysical" },
  base_deal_no_physical_damage: { name: "DealNoPhysical" },
  chain_hit_damage: { name: "Damage", keywords: ["Hit"] },
  damage_vs_enemies_on_low_life: { name: "Damage", keywords: ["EnemyLowLife"] },
  minion_command_skill_cooldown_speed: { name: "CooldownRecovery", keywords: ["Command"] },
  command_skill_cooldown_speed: { name: "CooldownRecovery", keywords: ["Command"] },
};

Object.assign(STEMS, {
  base_strength: { name: "Str" },
  base_dexterity: { name: "Dex" },
  base_intelligence: { name: "Int" },
  base_resist_all_elements: { name: "ElementalResist" },
  block_chance: { name: "BlockChance" },
  attack_area_of_effect: { name: "AreaOfEffect", keywords: ["Attack"] },
  area_of_effect: { name: "AreaOfEffect" },
  mana_regeneration_rate: { name: "ManaRegen" },
  life_regeneration_rate: { name: "LifeRegen" },
  base_life_regeneration_rate_per_minute: { name: "LifeRegenFlat" },
  energy_shield_delay: { name: "EnergyShieldDelay" },
  energy_shield_recharge_rate: { name: "EnergyShieldRecharge" },
  stun_threshold: { name: "StunThreshold" },
  evasion_and_physical_damage_reduction_rating: { name: "ArmourAndEvasion" },
  armour_and_evasion_rating: { name: "ArmourAndEvasion" },
  evasion_rating_and_energy_shield: { name: "EvasionAndEnergyShield" },
  ignite_chance: { name: "IgniteChance" },
  base_chance_to_ignite: { name: "IgniteChance" },
  base_chance_to_inflict_bleeding: { name: "BleedChance" },
  base_chance_to_poison_on_hit: { name: "PoisonChance" },
  chance_to_poison_on_hit: { name: "PoisonChance" },
  ignite_damage: { name: "IgniteDamage" },
  burn_damage: { name: "IgniteDamage" },
  bleeding_damage: { name: "BleedDamage" },
  base_bleeding_damage: { name: "BleedDamage" },
  poison_damage: { name: "PoisonDamage" },
  base_poison_damage: { name: "PoisonDamage" },
  damage_over_time: { name: "Damage", keywords: ["DamageOverTime"] },
  base_ailment_duration: { name: "AilmentDuration" },
  ailment_duration: { name: "AilmentDuration" },
  base_poison_duration: { name: "PoisonDamageDuration" },
  bleeding_duration: { name: "BleedDamageDuration" },
  ignite_duration: { name: "IgniteDamageDuration" },
  shock_chance: { name: "ShockChance" },
  freeze_chance: { name: "FreezeChance" },
  bleed_chance: { name: "BleedChance" },
  poison_chance: { name: "PoisonChance" },
  ailment_chance: { name: "AilmentChance" },
  cooldown_speed: { name: "CooldownRecovery" },
  base_cooldown_speed: { name: "CooldownRecovery" },
  cooldown_recovery: { name: "CooldownRecovery" },
  presence_area: { name: "PresenceArea" },
  skill_gem_level: { name: "GemLevel" },
  resummon_speed: { name: "ResummonSpeed" },
  reservation_efficiency: { name: "ReservationEfficiency" },
  base_reduce_enemy_fire_resistance: { name: "FirePenetration" },
  base_reduce_enemy_cold_resistance: { name: "ColdPenetration" },
  base_reduce_enemy_lightning_resistance: { name: "LightningPenetration" },
  reduce_enemy_elemental_resistance: { name: "ElementalPenetration" },
  base_maximum_fire_damage_resistance: { name: "FireResistMax" },
  base_maximum_cold_damage_resistance: { name: "ColdResistMax" },
  base_maximum_lightning_damage_resistance: { name: "LightningResistMax" },
  maximum_all_elemental_resistances: { name: "ElementalResistMax" },
  // Local item stats: kept on the item for its own armour / weapon numbers.
  local_physical_damage: { name: "LocalPhysicalDamage" },
  local_attack_speed: { name: "LocalAttackSpeed" },
  local_critical_strike_chance: { name: "LocalCritChance" },
  local_critical_strike_multiplier: { name: "LocalCritBonus" },
  local_armour: { name: "LocalArmour" },
  local_physical_damage_reduction_rating: { name: "LocalArmour" },
  local_base_physical_damage_reduction_rating: { name: "LocalArmour" },
  local_evasion_rating: { name: "LocalEvasion" },
  local_base_evasion_rating: { name: "LocalEvasion" },
  local_energy_shield: { name: "LocalEnergyShield" },
  local_armour_and_evasion: { name: "LocalArmourAndEvasion" },
  local_armour_and_energy_shield: { name: "LocalArmourAndEnergyShield" },
  local_evasion_and_energy_shield: { name: "LocalEvasionAndEnergyShield" },
  local_accuracy_rating: { name: "LocalAccuracy" },
});

// Second batch from the coverage report's most used unknown stats (0.5.5.10). These are summed
// into named totals; the ones the calcs don't read yet show as stat lines only.
Object.assign(STEMS, {
  base_deflection_rating_of_evasion_rating: { name: "DeflectionFromEvasion" },
  hit_damage_stun_multiplier: { name: "StunBuildup", keywords: ["Hit"] },
  hit_damage_freeze_multiplier: { name: "FreezeBuildup", keywords: ["Hit"] },
  base_slow_potency: { name: "SlowPotency" },
  flask_life_to_recover: { name: "FlaskLifeRecovery" },
  flask_life_recovery_rate: { name: "FlaskLifeRecoveryRate" },
  base_life_leech_amount: { name: "LifeLeech" },
  base_mana_leech_amount: { name: "ManaLeech" },
  ailment_threshold: { name: "AilmentThreshold" },
  armour_break_amount: { name: "ArmourBreak" },
  base_poison_effect: { name: "PoisonMagnitude" },
  base_ignite_effect: { name: "IgniteMagnitude" },
  shock_effect: { name: "ShockEffect" },
  chill_effect: { name: "ChillEffect" },
  totem_damage: { name: "Damage", keywords: ["Totem"] },
  base_projectile_speed: { name: "ProjectileSpeed" },
  projectile_speed: { name: "ProjectileSpeed" },
  companion_damage: { name: "Damage", keywords: ["Companion"] },
  companion_maximum_life: { name: "Life", keywords: ["Companion"] },
  base_chance_to_daze: { name: "DazeChance" },
  empowered_attack_damage: { name: "Damage", keywords: ["Attack", "Empowered"] },
  warcry_speed: { name: "WarcrySpeed" },
  base_spirit_from_equipment: { name: "Spirit" },
  life_regeneration_rate_per_minute: { name: "LifeRegenPercent" },
  base_damage_taken: { name: "DamageTaken" },
  local_additional_block_chance: { name: "LocalBlockChance" },
  local_block_chance: { name: "LocalBlockChance" },
  local_spirit: { name: "LocalSpirit" },
  recover_maximum_life_on_kill: { name: "LifeOnKillPercent" },
  base_life_gained_on_enemy_death: { name: "LifeOnKill" },
  base_mana_gained_on_enemy_death: { name: "ManaOnKill" },
  stance_movement_speed: { name: "MovementSpeed", keywords: ["Stance"] },
  elemental_damage_with_attack_skills: { name: "ElementalDamage", keywords: ["Attack"] },
  energy_generated: { name: "EnergyGeneration" },
  glory_generation: { name: "GloryGeneration" },
  aura_effect: { name: "AuraEffect" },
  curse_effect: { name: "CurseEffect" },
  curse_effect_on_self: { name: "CurseEffectOnSelf" },
  base_debuff_slow_magnitude: { name: "SlowMagnitude" },
  warcry_cooldown_speed: { name: "CooldownRecovery", keywords: ["Warcry"] },
  hit_damage_pin_multiplier: { name: "PinBuildup", keywords: ["Hit"] },
  hit_damage_electrocute_multiplier: { name: "ElectrocuteBuildup", keywords: ["Hit"] },
  maximum_rage: { name: "MaximumRage" },
  thorns_damage: { name: "Damage", keywords: ["Thorns"] },
  base_mana_cost_efficiency: { name: "ManaCostEfficiency" },
  totem_life: { name: "Life", keywords: ["Totem"] },
  flask_mana_to_recover: { name: "FlaskManaRecovery" },
  flask_charges_gained: { name: "FlaskChargesGained" },
  knockback_distance: { name: "KnockbackDistance" },
  trap_damage: { name: "Damage", keywords: ["Trap"] },
  base_avoid_chill: { name: "AvoidChill" },
  local_chance_to_bleed_on_hit: { name: "LocalBleedChance" },
  summon_totem_cast_speed: { name: "Speed", keywords: ["TotemPlacement"] },
  remnant_pickup_range: { name: "RemnantPickupRange" },
  movement_speed_penalty: { name: "MovementSpeedPenalty" },
});

for (const t of DAMAGE_TYPES) {
  STEMS[`${t}_damage`] = { name: `${cap(t)}Damage` };
  STEMS[`spell_${t}_damage`] = { name: `${cap(t)}Damage`, keywords: ["Spell"] };
  STEMS[`attack_${t}_damage`] = { name: `${cap(t)}Damage`, keywords: ["Attack"] };
}

/** Stats about other game systems (maps, atlas, heist...) that never touch a character. */
const IGNORED_PREFIXES = [
  "map_", "atlas_", "heist_", "expedition_", "sanctum_", "delve_", "ritual_", "breach_", "display_",
  "monster_", "chest_", "tablet_", "endgame_", "is_", "skill_can_", "virtual_", "cannot_be_", "dummy_stat",
  "base_actor_scale", "light_radius", "base_item_found", "item_found",
  // Monster / map-boss stats that appear on mods but never on a player.
  "summoned_monster_rarity", "i_am_boss_of_tier", "number_of_packs_to_summon", "unique_map_boss_",
];

/**
 * Ids whose "%" sits mid-name, so the marker split would cut them wrongly:
 * "base_deflection_rating_%_of_evasion_rating" is one BASE stat, not a stat with a condition.
 */
const EXACT: Record<string, Stem> = {
  "base_deflection_rating_%_of_evasion_rating": { name: "DeflectionFromEvasion" },
  "recover_%_maximum_life_on_kill": { name: "LifeOnKillPercent" },
  "damage_taken_goes_to_life_over_4_seconds_%": { name: "DamageRecoupLife" },
  "damage_taken_goes_to_life_mana_es_over_4_seconds_%": { name: "DamageRecoupAll" },
  "base_skill_cost_life_instead_of_mana_%": { name: "CostAsLife" },
  "base_block_%_damage_taken": { name: "BlockDamageTaken" },
};

/** Type markers in id order of precedence. Value sign: "-%" ids store reductions as positives. */
const MARKERS: { token: string; type: ModType; negate: boolean }[] = [
  { token: "_+%_final", type: "MORE", negate: false },
  { token: "_-%_final", type: "MORE", negate: true },
  { token: "_+%", type: "INC", negate: false },
  { token: "_-%", type: "INC", negate: true },
  { token: "_+", type: "BASE", negate: false },
  { token: "_%", type: "BASE", negate: false },
];

const CONVERT = /^(?:active_skill_base_|skill_|base_|active_skill_)?(physical|fire|cold|lightning|elemental)_damage_%_to_convert_to_(physical|fire|cold|lightning|chaos)(?:_(.+))?$/;
const GAIN = /^(?:non_skill_base_|base_|skill_)?(all|physical|fire|cold|lightning|elemental)_damage_%_to_gain_as_(physical|fire|cold|lightning|chaos)(?:_(.+))?$/;

const ADDED = /^(attack_|spell_|global_|local_)?(minimum|maximum)_added_(physical|fire|cold|lightning|chaos)_damage$/;

/**
 * Support gems prefix their stats with the support's name: "support_brutality_physical_damage".
 * Drop leading words after "support_" until what is left is a stem we know.
 */
const WEAPON_PREFIXES: [string, string[]][] = [
  ["one_handed_melee_", ["OneHanded", "Melee"]],
  ["two_handed_melee_", ["TwoHanded", "Melee"]],
  ["one_handed_", ["OneHanded"]],
  ["two_handed_", ["TwoHanded"]],
  ...["sword", "axe", "mace", "bow", "crossbow", "spear", "quarterstaff", "staff", "dagger", "claw", "wand", "sceptre", "flail", "talisman"].map(
    (w) => [`${w}_`, [cap(w)]] as [string, string[]],
  ),
  ["unarmed_", ["Unarmed"]],
];

function supportStem(stem: string): Stem | undefined {
  // "cold_spell_skill_gem_level" -> GemLevel [Cold, Spell]
  const gem = /^(.+)_skill_gem_level$/.exec(stem);
  if (gem) return { name: "GemLevel", keywords: gem[1]!.split("_").map(cap) };
  // "mace_damage", "one_handed_melee_attack_speed", "bow_accuracy_rating": a weapon scope on a known stem.
  for (const [prefix, kw] of WEAPON_PREFIXES) {
    if (!stem.startsWith(prefix)) continue;
    const inner = STEMS[stem.slice(prefix.length)];
    if (inner) return { name: inner.name, keywords: [...(inner.keywords ?? []), ...kw] };
  }
  if (!stem.startsWith("support_")) return undefined;
  const words = stem.slice("support_".length).split("_");
  for (let i = 1; i < words.length; i++) {
    const rest = words.slice(i).join("_");
    if (STEMS[rest]) return STEMS[rest];
  }
  return undefined;
}

export interface InterpretOptions {
  translations?: Translations;
  source?: string;
}

const EMPOWERED = /^power_charged_(?:zombies?|skeletons?|minions?)_/;

export function splitStatId(id: string): { target: ModTarget; stem: string; marker?: (typeof MARKERS)[number]; condition?: string } {
  let rest = id;
  let target: ModTarget = "self";
  let pre: string | undefined;
  if (rest.startsWith("minion_")) {
    target = "minion";
    rest = rest.slice("minion_".length);
  }
  // Summoning gems talk about their own minions: "power_charged_zombie_hit_damage_+%_final"
  // is "[Empowered] Zombies deal X% more damage with Hits".
  const own = EMPOWERED.exec(rest);
  if (own) {
    target = "minion";
    pre = "Empowered";
    rest = rest.slice(own[0].length);
  }
  const join = (a?: string, b?: string) => [a, b].filter(Boolean).join("_") || undefined;
  for (const marker of MARKERS) {
    const at = rest.indexOf(marker.token);
    if (at > 0) {
      const after = rest.slice(at + marker.token.length).replace(/^_/, "");
      return { target, stem: rest.slice(0, at), marker, condition: join(pre, after) };
    }
  }
  return { target, stem: rest, condition: pre };
}

export function interpretStat(id: string, rawValue: number, opts: InterpretOptions = {}): InterpretedStat {
  const source = opts.source ?? "unknown";
  const base = { stat: id, value: rawValue };
  if (IGNORED_PREFIXES.some((p) => id.startsWith(p))) return { ...base, status: "ignored", mods: [] };

  const exact = EXACT[id];
  if (exact) {
    const v = opts.translations ? opts.translations.displayValue(id, rawValue) : rawValue;
    return { ...base, status: "ok", mods: [{ name: exact.name, type: "BASE", value: v, keywords: exact.keywords ?? [], target: "self", stat: id, source }] };
  }
  const { target, stem, marker, condition } = splitStatId(id);
  const value = opts.translations ? opts.translations.displayValue(id, rawValue) : rawValue;

  // Conversion and gain-as: "physical_damage_%_to_convert_to_lightning", "non_skill_base_physical_damage_%_to_gain_as_fire".
  const idNoMinion = target === "minion" ? id.slice("minion_".length) : id;
  for (const [re, verb] of [[CONVERT, "Convert"], [GAIN, "Gain"]] as const) {
    const m = re.exec(idNoMinion);
    if (!m) continue;
    const [, from, to, rest] = m;
    const scoped = rest === "with_attacks" ? ["Attack"] : rest === "with_spells" ? ["Spell"] : [];
    const cond = rest && !scoped.length ? rest : undefined;
    const name = `${verb}${cap(from!)}${verb === "Convert" ? "To" : "As"}${cap(to!)}`;
    return { ...base, status: cond ? "conditional" : "ok", mods: [{ name, type: "BASE", value, keywords: scoped, condition: cond, target, stat: id, source }] };
  }

  // Flat added damage: "attack_minimum_added_fire_damage" -> FireMin BASE [Attack].
  const added = ADDED.exec(stem);
  if (added && !marker) {
    const [, scope, minMax, dmgType] = added;
    const local = scope === "local_";
    const keywords = scope === "attack_" ? ["Attack"] : scope === "spell_" ? ["Spell"] : [];
    const name = `${local ? "Local" : ""}${cap(dmgType!)}${minMax === "minimum" ? "Min" : "Max"}`;
    return { ...base, status: "ok", mods: [{ name, type: "BASE", value, keywords, target, stat: id, source }] };
  }

  const known = STEMS[stem] ?? supportStem(stem);
  if (!known) return { ...base, status: "unknown", mods: [] };

  // Wording beats the id suffix: "base_critical_strike_multiplier_+" reads "increased".
  let type: ModType = marker?.type ?? "BASE";
  const wording = opts.translations?.wording(id);
  if (wording === "increased") type = "INC";
  else if (wording === "more") type = "MORE";
  else if (wording === "flat" || wording === "chance") type = "BASE";
  else if (wording === "flag") type = "FLAG";

  const signed = marker?.negate ? -value : value;
  const mod: Modifier = {
    name: known.name,
    type,
    value: signed,
    keywords: known.keywords ?? [],
    condition,
    target,
    stat: id,
    source,
  };
  return { ...base, status: condition ? "conditional" : "ok", mods: [mod] };
}

export function interpretStats(stats: Record<string, number>, opts: InterpretOptions = {}): InterpretedStat[] {
  return Object.entries(stats).map(([id, v]) => interpretStat(id, v, opts));
}

export interface Coverage {
  total: number;
  /** Share of all uses (a stat on 70 nodes counts 70 times) that is understood or conditional. */
  usesCovered: number;
  uses: number;
  ok: number;
  conditional: number;
  ignored: number;
  unknown: number;
  /** Unknown stats, most used first. */
  topUnknown: { stat: string; uses: number }[];
}

/** How much of a set of stat ids (with use counts) the interpreter understands. */
export function coverage(statUses: Map<string, number>, opts: InterpretOptions = {}, top = 30): Coverage {
  const c: Coverage = { total: 0, usesCovered: 0, uses: 0, ok: 0, conditional: 0, ignored: 0, unknown: 0, topUnknown: [] };
  const unknown: { stat: string; uses: number }[] = [];
  for (const [stat, uses] of statUses) {
    c.total++;
    const r = interpretStat(stat, 1, opts);
    c[r.status]++;
    if (r.status !== "ignored") {
      c.uses += uses;
      if (r.status !== "unknown") c.usesCovered += uses;
    }
    if (r.status === "unknown") unknown.push({ stat, uses });
  }
  c.topUnknown = unknown.sort((a, b) => b.uses - a.uses).slice(0, top);
  return c;
}
