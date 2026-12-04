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

export type StatStatus = "ok" | "conditional" | "unknown" | "ignored" | "metadata";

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
  // Third batch.
  gain_x_rage_on_melee_hit: { name: "RageOnMeleeHit" },
  gain_x_rage_when_hit: { name: "RageWhenHit" },
  base_physical_damage_reduction_rating_no_display: { name: "Armour" },
  shield_armour_evasion_energy_shield: { name: "Defences", keywords: ["Shield"] },
  global_armour_evasion_energy_shield: { name: "Defences" },
  hit_damage_immobilisation_multiplier: { name: "ImmobiliseBuildup", keywords: ["Hit"] },
  recoup_speed: { name: "RecoupSpeed" },
  archon_duration: { name: "Duration", keywords: ["Archon"] },
  archon_effect_on_you: { name: "ArchonEffect" },
  spell_area_of_effect: { name: "AreaOfEffect", keywords: ["Spell"] },
  broken_armour_and_sundered_armour_debuff_effect: { name: "ArmourBreakEffect" },
  base_frenzy_charge_duration: { name: "FrenzyChargeDuration" },
  endurance_charge_duration: { name: "EnduranceChargeDuration" },
  power_charge_duration: { name: "PowerChargeDuration" },
  charge_duration: { name: "ChargeDuration" },
  parried_magnitude: { name: "ParriedEffect" },
  damaging_ailment_duration: { name: "AilmentDuration", keywords: ["DamagingAilment"] },
  debuff_time_passed: { name: "DebuffExpiry" },
  totem_skill_cast_speed: { name: "Speed", keywords: ["Totem", "Spell"] },
  totem_skill_attack_speed: { name: "Speed", keywords: ["Totem", "Attack"] },
  chance_to_inflict_incision_on_attack_hit: { name: "IncisionChance", keywords: ["Attack"] },
  triggered_spell_spell_damage: { name: "Damage", keywords: ["Triggered", "Spell"] },
  base_life_cost: { name: "LifeCost" },
  hazard_damage: { name: "Damage", keywords: ["Hazard"] },
  hazard_duration: { name: "Duration", keywords: ["Hazard"] },
  hazard_area_of_effect: { name: "AreaOfEffect", keywords: ["Hazard"] },
  base_bleeding_effect: { name: "BleedMagnitude" },
  base_curse_duration: { name: "Duration", keywords: ["Curse"] },
  ignite_effect_on_self: { name: "SelfIgniteEffect" },
  chill_effectiveness_on_self: { name: "SelfChillEffect" },
  shocked_effect_on_self: { name: "SelfShockEffect" },
  channelled_skill_damage: { name: "Damage", keywords: ["Channelling"] },
  ailment_effect: { name: "AilmentMagnitude" },
  base_damaging_ailment_effect: { name: "AilmentMagnitude", keywords: ["DamagingAilment"] },
  non_damaging_ailment_effect: { name: "NonDamagingAilmentEffect" },
  arcane_surge_effect_on_self: { name: "ArcaneSurgeEffect" },
  freeze_threshold: { name: "FreezeThreshold" },
  exposure_effect: { name: "ExposureEffect" },
  base_stun_recovery: { name: "StunRecovery" },
  spell_area_damage: { name: "Damage", keywords: ["Spell", "Area"] },
  infusion_duration: { name: "Duration", keywords: ["Infusion"] },
  plant_skill_damage: { name: "Damage", keywords: ["Plant"] },
  grenade_skill_damage: { name: "Damage", keywords: ["Grenade"] },
  grenade_skill_cooldown_speed: { name: "CooldownRecovery", keywords: ["Grenade"] },
  life_flask_charges_gained: { name: "FlaskChargesGained", keywords: ["Life"] },
  base_minion_duration: { name: "Duration", keywords: ["Minion"] },
  flask_life_and_mana_to_recover: { name: "FlaskRecovery" },
  flask_mana_recovery_rate: { name: "FlaskManaRecoveryRate" },
  reload_speed: { name: "ReloadSpeed" },
  ancestral_boosted_attack_damage: { name: "Damage", keywords: ["Attack", "AncestrallyBoosted"] },
  ancestral_boosted_area_of_effect: { name: "AreaOfEffect", keywords: ["AncestrallyBoosted"] },
  base_life_leech_rate: { name: "LifeLeechRate" },
  chill_duration: { name: "ChillDuration" },
  shock_duration: { name: "ShockDuration" },
  base_self_critical_strike_multiplier: { name: "SelfCritBonusTaken" },
  quiver_mod_effect: { name: "QuiverEffect" },
  offering_life: { name: "Life", keywords: ["Offering"] },
  global_item_attribute_requirements: { name: "AttributeRequirements" },
  banner_area_of_effect: { name: "AreaOfEffect", keywords: ["Banner"] },
  banner_duration: { name: "Duration", keywords: ["Banner"] },
  flask_duration: { name: "FlaskDuration" },
  charm_duration: { name: "CharmDuration" },
  charm_effect: { name: "CharmEffect" },
  curse_area_of_effect: { name: "AreaOfEffect", keywords: ["Curse"] },
  curse_delay: { name: "CurseDelay" },
  energy_shield_from_focus: { name: "EnergyShield", keywords: ["Focus"] },
  blind_effect: { name: "BlindEffect" },
  mark_effect: { name: "MarkEffect" },
  mark_use_speed: { name: "Speed", keywords: ["Mark"] },
  global_chance_to_blind_on_hit: { name: "BlindChance" },
  attacks_chance_to_blind_on_hit: { name: "BlindChance", keywords: ["Attack"] },
  base_bleed_duration: { name: "BleedDamageDuration" },
  bleed_duration: { name: "BleedDamageDuration" },
  remnant_effect: { name: "RemnantEffect" },
  companion_area_of_effect: { name: "AreaOfEffect", keywords: ["Companion"] },
  companion_elemental_resistance: { name: "ElementalResist", keywords: ["Companion"] },
  parry_area_of_effect: { name: "AreaOfEffect", keywords: ["Parry"] },
  parry_skill_effect_duration: { name: "Duration", keywords: ["Parry"] },
  sprint_movement_speed: { name: "MovementSpeed", keywords: ["Sprint"] },
  culling_strike_threshold: { name: "CullingThreshold" },
  ballista_damage: { name: "Damage", keywords: ["Ballista"] },
  trap_critical_strike_chance: { name: "CritChance", keywords: ["Trap"] },
  trap_critical_strike_multiplier: { name: "CritBonus", keywords: ["Trap"] },
  trap_throwing_speed: { name: "Speed", keywords: ["Trap"] },
  rage_decay_speed: { name: "RageDecay" },
  max_power_charges: { name: "PowerChargesMax" },
  max_frenzy_charges: { name: "FrenzyChargesMax" },
  max_endurance_charges: { name: "EnduranceChargesMax" },
  all_attributes: { name: "AllAttributes" },
  strength: { name: "Str" },
  dexterity: { name: "Dex" },
  intelligence: { name: "Int" },
  base_strength_and_dexterity: { name: "StrDex" },
  spell_skill_projectile_speed: { name: "ProjectileSpeed", keywords: ["Spell"] },
  attack_speed_while_dual_wielding: { name: "Speed", keywords: ["Attack", "DualWielding"] },
  pin_duration: { name: "PinDuration" },
  invocation_spell_damage: { name: "Damage", keywords: ["Invocation", "Spell"] },
  cold_attack_damage: { name: "ColdDamage", keywords: ["Attack"] },
  warcry_monster_power: { name: "WarcryPower" },
  life_recovery_rate: { name: "LifeRecoveryRate" },
  deflection_rating: { name: "Deflection" },
  base_mana_cost: { name: "ManaCost" },
  base_maximum_chaos_damage_resistance: { name: "ChaosResistMax" },
  additional_maximum_all_elemental_resistances: { name: "ElementalResistMax" },
  additional_maximum_block: { name: "BlockChanceMax" },
  additional_block: { name: "BlockChance" },
  base_additional_physical_damage_reduction: { name: "PhysicalDamageReduction" },
  number_of_additional_curses_allowed: { name: "CurseLimit" },
  number_of_additional_totems_allowed: { name: "TotemLimit" },
  base_avoid_ignite: { name: "AvoidIgnite" },
  base_avoid_stun: { name: "AvoidStun" },
  base_avoid_shock: { name: "AvoidShock" },
  base_avoid_freeze: { name: "AvoidFreeze" },
  avoid_all_elemental_status: { name: "AvoidElementalAilments" },
  base_chance_to_freeze: { name: "FreezeChance" },
  base_chance_to_shock: { name: "ShockChance" },
  flask_charges_used: { name: "FlaskChargesUsed" },
  charm_charges_gained: { name: "CharmChargesGained" },
  charm_charges_used: { name: "CharmChargesUsed" },
  base_mana_reservation_efficiency: { name: "ReservationEfficiency", keywords: ["Mana"] },
  life_gained_on_block: { name: "LifeOnBlock" },
  mana_gained_on_block: { name: "ManaOnBlock" },
  base_life_gain_per_target: { name: "LifeOnHit" },
  base_mana_leech_from_physical_attack_damage: { name: "ManaLeech", keywords: ["Physical", "Attack"] },
  base_life_leech_from_physical_attack_damage: { name: "LifeLeech", keywords: ["Physical", "Attack"] },
  local_life_leech_from_physical_damage: { name: "LocalLifeLeech" },
  local_mana_leech_from_physical_damage: { name: "LocalManaLeech" },
  local_life_gain_per_target: { name: "LocalLifeOnHit" },
  local_mana_gain_per_target: { name: "LocalManaOnHit" },
  local_hit_damage_stun_multiplier: { name: "LocalStunBuildup" },
  local_poison_on_hit: { name: "LocalPoisonChance" },
  local_weapon_range: { name: "LocalWeaponRange" },
  local_attribute_requirements: { name: "LocalAttributeRequirements" },
  local_strength_requirement: { name: "LocalStrRequirement" },
  local_armour_and_evasion_and_energy_shield: { name: "LocalDefences" },
  local_charges_used: { name: "LocalChargesUsed" },
  local_base_stun_duration: { name: "LocalStunDuration" },
  thorns_minimum_base_physical_damage: { name: "ThornsPhysicalMin" },
  thorns_maximum_base_physical_damage: { name: "ThornsPhysicalMax" },
  self_bleed_duration: { name: "SelfBleedDuration" },
  self_poison_duration: { name: "SelfPoisonDuration" },
  base_self_ignite_duration: { name: "SelfIgniteDuration" },
  base_self_freeze_duration: { name: "SelfFreezeDuration" },
  base_self_chill_duration: { name: "SelfChillDuration" },
  base_self_shock_duration: { name: "SelfShockDuration" },
  emerge_speed: { name: "EmergeSpeed" },
  physical_attack_damage_taken: { name: "PhysicalAttackDamageTaken" },
});

for (const t of DAMAGE_TYPES) {
  STEMS[`${t}_damage`] = { name: `${cap(t)}Damage` };
  STEMS[`spell_${t}_damage`] = { name: `${cap(t)}Damage`, keywords: ["Spell"] };
  STEMS[`attack_${t}_damage`] = { name: `${cap(t)}Damage`, keywords: ["Attack"] };
}

// Fourth batch (2 Dec): the most used item-mod stats the live coverage report flagged. Names are
// what the stat is about; the ones no calc reads yet still show as stat lines, never silently.
Object.assign(STEMS, {
  movement_velocity: { name: "MovementSpeed" },
  physical_damage_to_return_to_melee_attacker: { name: "Damage", keywords: ["Thorns", "Physical"] },
  physical_damage_taken: { name: "DamageTaken", keywords: ["Physical"] },
  physical_damage_taken_on_minion_death: { name: "DamageTaken", keywords: ["Physical", "OnMinionDeath"] },
  fire_and_cold_damage_resistance: { name: "FireAndColdResist" },
  fire_and_lightning_damage_resistance: { name: "FireAndLightningResist" },
  fire_and_chaos_damage_resistance: { name: "FireAndChaosResist" },
  chance_to_fire_1_additional_projectile: { name: "AdditionalProjectileChance" },
  chance_to_fork_extra_projectile: { name: "ForkChance" },
  chance_to_intimidate_on_hit: { name: "IntimidateChance" },
  chance_to_fortify_on_melee_hit: { name: "FortifyChance" },
  chance_to_be_ignited: { name: "IgnitedChance" },
  chance_to_be_shocked: { name: "ShockedChance" },
  chance_to_gain_endurance_charge_on_block: { name: "EnduranceChargeOnBlockChance" },
  chance_to_gain_power_charge_on_stun: { name: "PowerChargeOnStunChance" },
  add_frenzy_charge_on_skill_hit: { name: "FrenzyChargeOnHitChance" },
  add_endurance_charge_on_skill_hit: { name: "EnduranceChargeOnHitChance" },
  add_power_charge_on_skill_hit: { name: "PowerChargeOnHitChance" },
  add_frenzy_charge_on_kill: { name: "FrenzyChargeOnKillChance" },
  add_power_charge_on_kill: { name: "PowerChargeOnKillChance" },
  base_onlsaught_on_hit: { name: "OnslaughtChance" },
  bleed_on_hit: { name: "BleedChance" },
  base_number_of_zombies_allowed: { name: "ZombieLimit" },
  base_number_of_spectres_allowed: { name: "SpectreLimit" },
  base_number_of_skeletons_allowed: { name: "SkeletonLimit" },
  base_number_of_golems_allowed: { name: "GolemLimit" },
  base_number_of_essence_spirits_allowed: { name: "EssenceSpiritLimit" },
  base_number_of_crossbow_bolts: { name: "CrossbowBolts" },
  number_of_additional_projectiles: { name: "AdditionalProjectiles" },
  number_of_additional_arrows: { name: "AdditionalArrows" },
  number_of_chains: { name: "AdditionalChains" },
  number_of_additional_poison_stacks: { name: "AdditionalPoisonStacks" },
  number_of_additional_curses_allowed_on_self: { name: "SelfCurseLimit" },
  number_of_monsters_to_summon: { name: "MinionsSummoned" },
  hand_wraps_evasion_rating_and_energy_shield: { name: "LocalEvasionAndEnergyShield" },
  hand_wraps_damage_taken: { name: "DamageTaken" },
  hand_wraps_attack_damage: { name: "Damage", keywords: ["Attack"] },
  local_hand_wraps_evasion_rating: { name: "LocalEvasion" },
  local_hand_wraps_energy_shield: { name: "LocalEnergyShield" },
  local_hand_wraps_ward: { name: "LocalWard" },
  local_hand_wraps_player_level_to_use: { name: "LocalLevelRequirement" },
  melee_range: { name: "MeleeRange" },
  block_while_dual_wielding: { name: "BlockChance", keywords: ["DualWielding"] },
  additional_block_chance_against_projectiles: { name: "BlockChance", keywords: ["Projectile"] },
  additional_maximum_all_resistances: { name: "ElementalResistMax" },
  local_intelligence_requirement: { name: "LocalIntRequirement" },
  self_curse_duration: { name: "Duration", keywords: ["Curse", "Self"] },
  curse_cast_speed: { name: "Speed", keywords: ["Curse"] },
  spell_maximum_action_distance: { name: "SpellRange" },
  attack_maximum_action_distance: { name: "AttackRange" },
  trap_trigger_radius: { name: "TrapRadius" },
  base_maximum_ward: { name: "Ward" },
  ward_regeneration_rate: { name: "WardRegen" },
  local_ward: { name: "LocalWard" },
  generate_x_charges_for_mana_flasks_per_minute: { name: "FlaskChargesGained", keywords: ["Mana"] },
  generate_x_charges_for_life_flasks_per_minute: { name: "FlaskChargesGained", keywords: ["Life"] },
  generate_x_charges_for_charms_per_minute: { name: "CharmChargesGained" },
  generate_x_charges_for_any_flask_per_minute: { name: "FlaskChargesGained" },
  all_skill_gem_quality: { name: "GemQuality" },
  experience_gain: { name: "ExperienceGain" },
  essence_grants_armour_evasion_energy_shield: { name: "Defences" },
  freeze_duration: { name: "FreezeDuration" },
  base_chaos_damage_taken_per_minute: { name: "ChaosDamageTaken", keywords: ["PerMinute"] },
  base_spell_mana_cost_efficiency: { name: "ManaCostEfficiency", keywords: ["Spell"] },
  local_flask_amount_to_recover: { name: "LocalFlaskAmount" },
  local_flask_duration: { name: "Duration", keywords: ["Flask"] },
  local_flask_recovery_speed: { name: "FlaskRecoveryRate" },
  local_flask_gain_endurance_charges_on_use: { name: "LocalFlaskCharges" },
  local_flask_effect_not_removed_at_full_life: { name: "FlaskEffectNotRemoved" },
  local_chance_to_blind_on_hit: { name: "LocalBlindChance" },
  local_chance_to_gain_onslaught_on_killing_blow: { name: "LocalOnslaughtChance" },
  local_maim_on_hit: { name: "LocalMaimChance" },
  maim_on_hit: { name: "MaimChance" },
  local_additional_charm_slots: { name: "CharmSlots" },
  local_weapon_daze_chance: { name: "LocalDazeChance" },
  local_weapon_roll_crits_twice: { name: "LocalCritsTwice" },
  local_weapon_no_physical_damage: { name: "DealNoPhysical" },
  energy_shield_recovery_rate: { name: "EnergyShieldRecoveryRate" },
  energy_shield_recharges_on_kill: { name: "EnergyShieldRechargeOnKill" },
  energy_shield_gain_per_target: { name: "EnergyShieldOnHit" },
  energy_shield_of_armour_rating_gained_on_block: { name: "EnergyShieldOnBlock" },
  gold: { name: "GoldFromEnemies" },
  damage_taken_on_minion_death: { name: "DamageTaken", keywords: ["OnMinionDeath"] },
  life_gained_on_attack_hit: { name: "LifeOnHit", keywords: ["Attack"] },
  life_gained_on_spell_hit: { name: "LifeOnHit", keywords: ["Spell"] },
  base_life_gained_on_spell_hit: { name: "LifeOnHit", keywords: ["Spell"] },
  base_life_cost_efficiency: { name: "LifeCostEfficiency" },
  // Fifth batch: recovery, auras, charges, leech rates, weapon/ailment families.
  recover: { name: "Recover" },
  recover_life: { name: "LifeRecovery" },
  recover_mana: { name: "ManaRecovery" },
  non_curse_aura_effect: { name: "AuraEffect", keywords: ["NonCurse"] },
  reflect_shocks: { name: "ReflectShock" },
  base_mana_leech_rate: { name: "ManaLeechRate" },
  attacks_inflict_bleeding_on_hit: { name: "BleedChance", keywords: ["Attack"] },
  melee_splash: { name: "MeleeSplash" },
  mana_cost: { name: "ManaCost" },
  base_all_ailment_duration: { name: "AilmentDuration" },
  curse_skill_effect_duration: { name: "Duration", keywords: ["Curse"] },
  offering_duration: { name: "Duration", keywords: ["Offering"] },
  base_spell_cooldown_speed: { name: "CooldownRecovery", keywords: ["Spell"] },
  player_gain_rampage_stacks: { name: "Rampage" },
  base_spirit_reservation_efficiency: { name: "ReservationEfficiency", keywords: ["Spirit"] },
  base_reservation_efficiency: { name: "ReservationEfficiency" },
  elemental_damage_taken: { name: "DamageTaken", keywords: ["Elemental"] },
  minimum_physical_damage_to_return_on_block: { name: "ThornsPhysicalMin", keywords: ["OnBlock"] },
  maximum_physical_damage_to_return_on_block: { name: "ThornsPhysicalMax", keywords: ["OnBlock"] },
  base_energy_shield_regeneration_rate_per_minute: { name: "EnergyShieldRegen" },
  self_elemental_status_duration: { name: "SelfElementalAilmentDuration" },
  onslaught_buff_duration_on_kill: { name: "OnslaughtDurationOnKill" },
  unique_body_armour_item_rarity_only: { name: "ItemRarity", keywords: ["BodyArmour"] },
  attack_added_physical_damage: { name: "PhysicalDamage", keywords: ["Attack"] },
  ignore_hexproof: { name: "IgnoreHexproof" },
  kill_enemy_on_hit_if_under_life: { name: "CullingStrike" },
  melee_weapon_critical_strike_multiplier: { name: "CritBonus", keywords: ["Melee", "Weapon"] },
  regenerate_energy_shield_instead_of_life: { name: "RegenerateEnergyShieldInsteadOfLife" },
  mana: { name: "Mana" },
  elemental_ailment_types_apply_damage_taken: { name: "AilmentDamageTaken" },
  killed_monster_dropped_item_rarity: { name: "ItemRarity", keywords: ["OnKill"] },
  life_degeneration: { name: "LifeDegeneration" },
  life_regeneration_per_minute: { name: "LifeRegenPercent" },
  base_chaos_damage: { name: "ChaosDamage" },
  projectile_chance_to_chain_1_extra_time_from_terrain: { name: "ChainChance", keywords: ["Terrain"] },
  global_poison_on_hit: { name: "PoisonChance", keywords: ["Global"] },
  explode_on_death: { name: "ExplodeOnDeath" },
  base_mana_leech_rate_permyriad: { name: "ManaLeechRate" },
  base_life_leech_rate_permyriad: { name: "LifeLeechRate" },
  // Aliases the game uses next to the longer names.
  evasion: { name: "Evasion" },
  armour_evasion: { name: "ArmourAndEvasion" },
  armour_evasion_energy_shield: { name: "Defences" },
  global_armour_evasion_energy_shield_while_in_presence_of_companion: { name: "Defences", keywords: ["Presence", "Companion"] },
  weapon_damage: { name: "Damage", keywords: ["Weapon"] },
  attack_skills_damage: { name: "Damage", keywords: ["Attack"] },
  stun_duration_on_self: { name: "StunDuration", keywords: ["Self"] },
  base_aura_area_of_effect: { name: "AreaOfEffect", keywords: ["Aura"] },
  damaging_ailments_deal_damage_faster: { name: "AilmentSpeed" },
  base_global_chance_to_knockback: { name: "KnockbackChance" },
  base_melee_critical_strike_chance_while_unarmed: { name: "CritChance", keywords: ["Melee", "Unarmed"] },
  corrupted_blood_on_hit: { name: "Damage", keywords: ["CorruptedBlood"] },
  corrupted_blood_on_hit_duration: { name: "Duration", keywords: ["CorruptedBlood"] },
  local_maximum_quality: { name: "LocalQuality" },
  essence_grants_additional_attributes: { name: "AllAttributes" },
  spells_cost_life_instead_of_mana: { name: "CostAsLife", keywords: ["Spell"] },
  mana_gain_per_target: { name: "ManaOnHit" },
  frozen_monsters_take_increased_damage: { name: "DamageTaken", keywords: ["Frozen"] },
  physical_ranged_attack_damage_taken: { name: "DamageTaken", keywords: ["Physical", "Ranged", "Attack"] },
  local_weapon_base_crit_chance_permyriad_override: { name: "LocalCritChance" },
  dodge_roll_base_travel_distance: { name: "DodgeDistance" },
  attacks_num_of_additional_chains: { name: "AdditionalChains", keywords: ["Attack"] },
  melee_attacks_number_of_additional_projectiles: { name: "AdditionalProjectiles", keywords: ["Melee", "Attack"] },
  grenade_skill_number_of_additional_projectiles: { name: "AdditionalProjectiles", keywords: ["Grenade"] },
  arrow_base_number_of_targets_to_pierce: { name: "PierceCount" },
  number_of_skeletons_allowed_per_2_old: { name: "SkeletonLimit" },
  main_hand_base_maximum_attack_distance: { name: "AttackRange", keywords: ["MainHand"] },
  off_hand_base_maximum_attack_distance: { name: "AttackRange", keywords: ["OffHand"] },
  local_level_requirement: { name: "LocalLevelRequirement" },
  local_dexterity_requirement: { name: "LocalDexRequirement" },
  mine_laying_speed: { name: "Speed", keywords: ["Mine"] },
  local_life_and_mana_gain_per_target: { name: "LocalLifeOnHit" },
  attack_damage_vs_bleeding_enemies: { name: "Damage", keywords: ["Attack", "VsBleeding"] },
  fire_dot_multiplier: { name: "DoTMultiplier", keywords: ["Fire"] },
  dot_multiplier: { name: "DoTMultiplier" },
  power_frenzy_or_endurance_charge_on_kill: { name: "ChargeOnKillChance" },
  local_use_skill_on_hit: { name: "TriggerOnHit" },
  lightning_ailment_duration: { name: "Duration", keywords: ["Lightning", "Ailment"] },
  lightning_ailment_effect: { name: "AilmentMagnitude", keywords: ["Lightning"] },
  spirit_charge_tier: { name: "SpiritChargeTier" },
  maximum_spirit_charges: { name: "SpiritChargesMax" },
  base_skill_cost_efficiency: { name: "ManaCostEfficiency" },
  deflected_hit_damage_taken_recouped_as_life: { name: "RecoupLife", keywords: ["Deflected"] },
  projectiles_fork_chance: { name: "ForkChance" },
  charge_skip_consume_chance: { name: "ChargeSkipChance" },
  temporary_minion_limit: { name: "MinionLimit", keywords: ["Temporary"] },
  warcry_damage: { name: "Damage", keywords: ["Warcry"] },
  warcry_skill_area_of_effect: { name: "AreaOfEffect", keywords: ["Warcry"] },
  base_energy_shield_gained_on_enemy_death: { name: "EnergyShieldOnKill" },
  base_elemental_status_ailment_duration: { name: "AilmentDuration", keywords: ["Elemental"] },
  base_rage_regeneration_per_minute: { name: "RageRegen" },
  base_gain_x_rage_on_hit: { name: "RageOnHit" },
  cold_damage_to_return_to_melee_attacker: { name: "Damage", keywords: ["Thorns", "Cold"] },
  lightning_damage_to_return_to_melee_attacker: { name: "Damage", keywords: ["Thorns", "Lightning"] },
  // Sixth batch: the remaining recurring families after the 2 Dec pass.
  life_gained_on_enemy_death: { name: "LifeOnKill" },
  mana_gained_on_enemy_death: { name: "ManaOnKill" },
  fire_damage_taken: { name: "DamageTaken", keywords: ["Fire"] },
  cold_damage_taken: { name: "DamageTaken", keywords: ["Cold"] },
  lightning_damage_taken: { name: "DamageTaken", keywords: ["Lightning"] },
  chaos_damage_taken: { name: "DamageTaken", keywords: ["Chaos"] },
  cold_and_lightning_damage_resistance: { name: "ColdAndLightningResist" },
  cold_and_lightning_resist: { name: "ColdAndLightningResist" },
  base_lightning_damage: { name: "LightningDamage" },
  base_fire_damage: { name: "FireDamage" },
  base_cold_damage: { name: "ColdDamage" },
  base_physical_damage: { name: "PhysicalDamage" },
  enemies_in_presence: { name: "EnemyDebuff", keywords: ["Presence"] },
  charm_possesed_by: { name: "CharmEffect" },
  chance_to_gain: { name: "ChargeChance" },
  chance_to_grant: { name: "GrantToAlliesChance" },
  gain_arcane_surge: { name: "ArcaneSurgeChance" },
  gain_frenzy_charge: { name: "FrenzyChargeGain" },
  gain_power_charge: { name: "PowerChargeGain" },
  gain_endurance_charge: { name: "EnduranceChargeGain" },
  gain_maximum_endurance_charges_on_endurance_charge_gained: { name: "EnduranceChargeMaxOnGainChance" },
  gain_maximum_frenzy_charges_on_frenzy_charge_gained: { name: "FrenzyChargeMaxOnGainChance" },
  gain_maximum_power_charges_on_power_charge_gained: { name: "PowerChargeMaxOnGainChance" },
  base_life_leech: { name: "LifeLeech" },
  base_mana_leech: { name: "ManaLeech" },
  unique_boss_curse_effect_on_self: { name: "CurseEffectOnSelf" },
  local_soul_core_effect: { name: "SocketedRuneEffect" },
  local_soul_core_gain_benefits_from_helmet_as_well: { name: "SocketedRuneHelmet" },
  local_soul_core_gain_benefits_from_gloves_as_well: { name: "SocketedRuneGloves" },
  local_soul_core_gain_benefits_from_boots_as_well: { name: "SocketedRuneBoots" },
  companion_damage_as_cold: { name: "CompanionDamageAsCold" },
  companion_damage_as_chaos: { name: "CompanionDamageAsChaos" },
  companion_damage_as_fire: { name: "CompanionDamageAsFire" },
  companion_movement_speed: { name: "MovementSpeed", keywords: ["Companion"] },
  critical_strike_multiplier_vs_enemies_on_full_life: { name: "CritBonus", keywords: ["VsFullLife"] },
  critical_strike_multiplier_vs_humanoids: { name: "CritBonus", keywords: ["VsHumanoids"] },
  critical_hit_chance_vs_humanoids: { name: "CritChance", keywords: ["VsHumanoids"] },
  invoke_spell_critical_strike_multiplier: { name: "CritBonus", keywords: ["Invocation"] },
  // Seventh batch: item effects, flask triggers and remaining item-side families.
  local_flask_use: { name: "FlaskUseTrigger" },
  local_flask_gain: { name: "FlaskChargesGained" },
  all_damage_taken: { name: "DamageTaken" },
  local_gain_x_rage_on_hit: { name: "RageOnHit" },
  consecrate_on_block: { name: "ConsecrateOnBlock" },
  base_all_damage_bypass_energy_shield: { name: "DamageBypassEnergyShield" },
  base_thorns_critical_strike_chance: { name: "ThornsCritChance" },
  base_thorns_critical_strike_multiplier: { name: "ThornsCritBonus" },
  gain_soul_eater: { name: "SoulEater" },
  gain_onslaught_for: { name: "OnslaughtOnCondition" },
  invocation_spell_critical_strike_multiplier: { name: "CritBonus", keywords: ["Invocation"] },
  invocation_spell_critical_strike_chance: { name: "CritChance", keywords: ["Invocation"] },
  recoup_elemental_damage_as_energy_shield: { name: "RecoupEnergyShield", keywords: ["Elemental"] },
  buff_time_passed: { name: "BuffDurationPassed" },
  parry_stun_threshold: { name: "StunThreshold", keywords: ["Parry"] },
  faster_burn: { name: "IgniteSpeed" },
  additional_combo_gain: { name: "ComboGainChance" },
  spell_skills_fire_2_additional_projectiles_final_chance: { name: "AdditionalProjectileChance", keywords: ["Spell"] },
  volatility_on_kill: { name: "VolatilityOnKill" },
  surpassing_chance_to_gain_1_puppeteer_stack_on_using_command_skill: { name: "PuppeteerStackChance" },
  body_armour_grants: { name: "BodyArmourGrant" },
  physical_hit_and_dot_damage: { name: "DamageTaken" },
  defend_with: { name: "DefendWith" },
  chance_to_not_consume: { name: "NotConsumeChance" },
  aggravate_bleeding: { name: "AggravateBleedingChance" },
  stone_skin_grants: { name: "StoneSkinGrant" },
  seal_gain_frequency: { name: "SealGainFrequency" },
  charges_gained: { name: "ChargeGain" },
  banner_aura_effect: { name: "AuraEffect", keywords: ["Banner"] },
  puppet_master_effect: { name: "PuppetMasterEffect" },
  armour_break_taken: { name: "ArmourBreakTaken" },
  armour_break_and_sundered_armour_duration: { name: "Duration", keywords: ["ArmourBreak"] },
  one_handed_attack_ailment_chance: { name: "AilmentChance", keywords: ["OneHanded", "Attack"] },
  ballista_hit_damage_immobilisation_multiplier: { name: "ImmobiliseBuildup", keywords: ["Ballista", "Hit"] },
  gain_x_instilling_lightning_when_charge_is_consumed: { name: "Instilling", keywords: ["Lightning"] },
  gain_x_instilling_cold_when_charge_is_consumed: { name: "Instilling", keywords: ["Cold"] },
  gain_x_instilling_fire_when_charge_is_consumed: { name: "Instilling", keywords: ["Fire"] },
  life_recovery: { name: "LifeRecovery" },
  bleeding_effect: { name: "BleedMagnitude" },
  // Eighth batch: item effects and the remaining common tree families.
  mana_reservation_efficiency: { name: "ReservationEfficiency" },
  desecrate_on_block: { name: "DesecrateOnBlock" },
  chance: { name: "ChanceEffect" },
  projectiles_from_spells: { name: "ProjectileBehaviour", keywords: ["Spell"] },
  life_gained_on_hit: { name: "LifeOnHit" },
  life_gained_on_killing: { name: "LifeOnKill" },
  ice_damage: { name: "ColdDamage" },
  thunder_damage: { name: "LightningDamage" },
  ash_damage: { name: "FireDamage" },
  local_socketed_gems: { name: "SocketedGem" },
  rage_loss_delay: { name: "RageLossDelay" },
  energy_shield: { name: "EnergyShield" },
  flask_mana_charges_used: { name: "FlaskChargesUsed", keywords: ["Mana"] },
  flask_life_charges_used: { name: "FlaskChargesUsed", keywords: ["Life"] },
  volatility_detonation_delay: { name: "VolatilityDelay" },
  additional_infusion_gain: { name: "InfusionGainChance" },
  jagged_ground_effect: { name: "JaggedGroundEffect" },
  spells_impale_on_hit: { name: "ImpaleChance", keywords: ["Spell"] },
  detonator_skill_area_of_effect: { name: "AreaOfEffect", keywords: ["Detonator"] },
  freeze_applies_cold_resistance: { name: "FreezeColdResist" },
  freeze_applies_cold_damage_taken: { name: "DamageTaken", keywords: ["Cold", "Frozen"] },
  gain_fire_damage: { name: "FireDamage" },
  damaging_ailments_deal_damage: { name: "AilmentSpeed" },
  level_33_or_lower_life: { name: "Life", keywords: ["LowLevel"] },
  level_33_or_lower_damage: { name: "Damage", keywords: ["LowLevel"] },
  unique_jewel_specific_skill_level: { name: "GemLevel", keywords: ["Jewel"] },
  // Ninth batch: every remaining normal-item stat (1-2 uses each) plus the biggest tree families.
  chaos_dot_multiplier: { name: "DoTMultiplier", keywords: ["Chaos"] },
  cold_dot_multiplier: { name: "DoTMultiplier", keywords: ["Cold"] },
  physical_dot_multiplier: { name: "DoTMultiplier", keywords: ["Physical"] },
  grenade_skill_cooldown_count: { name: "CooldownCharges", keywords: ["Grenade"] },
  additional_maximum_infusion_stacks: { name: "InfusionStacksMax" },
  surpassing_chance: { name: "PuppeteerStackChance" },
  critical_hit_damaging_ailment_effect: { name: "AilmentMagnitude", keywords: ["Crit"] },
  reduce_enemy_chaos_resistance_with_weapons: { name: "ChaosPenetration" },
  projectile_base_number_of_targets_to_pierce: { name: "PierceCount" },
  your_marks_spread_to_a_nearby_enemies_on_consume: { name: "MarksSpread" },
  marked_enemy_damage_taken: { name: "DamageTaken", keywords: ["Marked"] },
  base_rage_cost_efficiency: { name: "RageCostEfficiency" },
  restore_life_on_warcry: { name: "LifeRecovery", keywords: ["Warcry"] },
  withered_magnitude: { name: "WitheredEffect" },
  mark_skill_duration: { name: "Duration", keywords: ["Mark"] },
  weapon_swap_speed: { name: "WeaponSwapSpeed" },
  elemental_penetration: { name: "ElementalPenetration" },
  reflect_damage_taken_and_minion_reflect_damage_taken: { name: "DamageTaken", keywords: ["Reflect"] },
  power_charge_on_block: { name: "PowerChargeOnBlockChance" },
  nearby_enemies_chilled_on_block: { name: "ChillOnBlock" },
  "recover_10%_of_maximum_mana_on_skill_use": { name: "ManaRecovery" },
  max_fortification: { name: "FortificationMax" },
  chance_to_crush_on_hit: { name: "CrushChance" },
  gain_alchemists_genius_on_flask_use: { name: "AlchemistsGenius" },
  unique_gain_onslaught_when_hit_duration: { name: "OnslaughtDurationOnHit" },
  apply_anaemia_magnitude_on_hit: { name: "AnaemiaMagnitude" },
  fire_spell_additional_critical_strike_chance: { name: "CritChance", keywords: ["Fire", "Spell"] },
  base_maximum_seals_for_skill: { name: "SealMax" },
  offering_spells_effect: { name: "OfferingEffect" },
  minion_armour_break_physical_damage_dealt_as_armour_break: { name: "ArmourBreak", keywords: ["Minion"] },
  minion_command_skill_skill_speed: { name: "Speed", keywords: ["Minion", "Command"] },
  invocation_skill_maximum_energy: { name: "InvocationEnergyMax" },
  spell_impale_magnitude: { name: "ImpaleMagnitude", keywords: ["Spell"] },
  spell_elemental_ailment_magnitude: { name: "AilmentMagnitude", keywords: ["Spell", "Elemental"] },
  minions_are_gigantic_if_have_revived_recently: { name: "MinionsGigantic" },
  damage_removed_from_spectres_before_life_or_es: { name: "SpectreDamageBuffer" },
  maximum_ward: { name: "Ward" },
  recover_x_ward_on_block: { name: "WardOnBlock" },
  recover_x_ward_on_charm_use: { name: "WardOnCharm" },
  local_additional_attack_chain_chance: { name: "ChainChance", keywords: ["Local", "Attack"] },
  base_all_attributes: { name: "AllAttributes" },
  elemental_skill_limit: { name: "SkillLimit", keywords: ["Elemental"] },
  "chance_to_retain_40%_of_glory_on_use": { name: "GloryRetention" },
  bell_hit_limit: { name: "BellHitLimit" },
  max_puppet_master_stacks: { name: "PuppetMasterStacksMax" },
  additional_ballista_totems_allowed: { name: "TotemLimit", keywords: ["Ballista"] },
  strength_and_dexterity: { name: "StrDex" },
  strength_and_intelligence: { name: "StrInt" },
  dexterity_and_intelligence: { name: "DexInt" },
  base_poison_chance_is_bleed_chance_instead: { name: "PoisonChanceIsBleed" },
  base_bleed_chance_is_poison_chance_instead: { name: "BleedChanceIsPoison" },
  life_leech_can_overcap_life: { name: "LifeLeechOvercap" },
  add_power_charge_on_critical_strike: { name: "PowerChargeOnCritChance" },
  mana_gained_on_attack_hit_vs_cursed_enemies: { name: "ManaOnHit", keywords: ["Attack", "Cursed"] },
  deflected_hit_damage_taken: { name: "DamageTaken", keywords: ["Deflected"] },
  attack_added_chaos_damage: { name: "ChaosDamage", keywords: ["Attack"] },
  poison_on_critical_strike: { name: "PoisonOnCrit" },
  damage_vs_cursed_enemies_per_enemy_curse: { name: "Damage", keywords: ["VsCursed"] },
  attack_skills_have_added_lightning_damage_equal_to: { name: "LightningDamage", keywords: ["Attack"] },
  local_chaos_penetration: { name: "ChaosPenetration", keywords: ["Local"] },
  cold_and_chaos_damage_resistance: { name: "ColdAndChaosResist" },
  lightning_and_chaos_damage_resistance: { name: "LightningAndChaosResist" },
  local_explicit_elemental_damage_mod_effect: { name: "ElementalModEffect" },
  // Tree families.
  parry_damage: { name: "Damage", keywords: ["Parry"] },
  grenade_fuse_duration: { name: "Duration", keywords: ["Grenade"] },
  recover_x_life_on_block: { name: "LifeRecovery", keywords: ["OnBlock"] },
  critical_hit_bleeding_effect: { name: "BleedMagnitude", keywords: ["Crit"] },
  enemies_you_blind_have_critical_strike_chance: { name: "CritChance", keywords: ["BlindedEnemies"] },
  base_chance_to_not_consume_corpse: { name: "NotConsumeChance", keywords: ["Corpse"] },
  ballista_critical_hit_chance: { name: "CritChance", keywords: ["Ballista"] },
  ballista_critical_damage: { name: "CritBonus", keywords: ["Ballista"] },
  armour_break_equal_to_physical_damage_dealt_on_critical_strike_with_spells: { name: "ArmourBreak", keywords: ["Spell", "Crit"] },
  life_leech_amount: { name: "LifeLeechAmount" },
  lightning_skill_additional_chain_chance: { name: "ChainChance", keywords: ["Lightning"] },
  ignite_shock_chill_duration: { name: "AilmentDuration" },
  damage_while_dual_wielding: { name: "Damage", keywords: ["DualWielding"] },
  active_block_maximum_distance: { name: "BlockDistance" },
  grenade_skill_area_of_effect: { name: "AreaOfEffect", keywords: ["Grenade"] },
  parry_hit_damage_stun_multiplier: { name: "StunBuildup", keywords: ["Parry"] },
  owl_feather_max_bonus_to_stack: { name: "OwlFeatherMax" },
  distance_scaled_accuracy_rating_penalty: { name: "AccuracyPenalty" },
  num_charm_slots: { name: "CharmSlots" },
  your_slam_aftershock_chance: { name: "AftershockChance" },
  your_mace_slam_aftershock_chance: { name: "AftershockChance" },
  body_armour: { name: "Armour" },
  poison_effect_vs_non_poisoned_enemies: { name: "PoisonMagnitude", keywords: ["VsNonPoisoned"] },
  companion_takes_damage_before_you: { name: "CompanionDamageShare" },
  gain_x_rage_on_ignite_hit: { name: "RageOnIgnite" },
  flasks_chance_to_not_consume_charges: { name: "FlaskChargesNotConsumed" },
  "local_gain_X_rage_on_hit": { name: "RageOnHit" },
  minion_armour_break_physical_damage: { name: "ArmourBreak", keywords: ["Minion"] },
  armour_break_physical_damage: { name: "ArmourBreak", keywords: ["Minion"] },
  command_skill_skill_speed: { name: "Speed", keywords: ["Command"] },
  "recover_X_ward_on_block": { name: "WardOnBlock" },
  "recover_X_ward_on_charm_use": { name: "WardOnCharm" },
  // Tenth batch: unique-item mechanics the coverage report still flagged.
  local_flask: { name: "FlaskBehaviour" },
  chance_to_avoid_death: { name: "AvoidDeathChance" },
  chance_to_be_inflicted_with_an_ailment: { name: "AilmentChanceOnSelf" },
  ignite_effect: { name: "IgniteMagnitude" },
  chill_as_though_damage: { name: "ChillMagnitude" },
  electrocutes_as_though_dealt_damage: { name: "ElectrocuteMagnitude" },
  thunder_buff_effect: { name: "HeraldEffect" },
  ice_buff_effect: { name: "HeraldEffect" },
  ash_buff_effect: { name: "HeraldEffect" },
  thunder_mana_reservation_efficiency: { name: "ReservationEfficiency" },
  ice_mana_reservation_efficiency: { name: "ReservationEfficiency" },
  ash_mana_reservation_efficiency: { name: "ReservationEfficiency" },
  gain_x_rage: { name: "RageGain" },
  gain_x_fragile_regrowth: { name: "FragileRegrowth" },
  lose_all_power_charges_on_reaching_maximum_power_charges: { name: "LoseChargesAtMax" },
  lose_all_rage_on_reaching_maximum_rage: { name: "LoseRageAtMax" },
  lose_all_fragile_regrowth_when_hit: { name: "LoseFragileRegrowth" },
  number_of_additional_chains_for_spell_projectiles: { name: "AdditionalChains", keywords: ["Spell"] },
  number_of_zombies_allowed: { name: "ZombieLimit" },
  dodge_roll_speed: { name: "DodgeRollSpeed" },
  dodge_roll_travel_distance: { name: "DodgeRollDistance" },
  dodge_roll_phasing_without_visual: { name: "DodgeRollPhasing" },
  local_ring_nova_spells_area_of_effect: { name: "AreaOfEffect", keywords: ["Ring", "Spell"] },
  // Keystones the engine acts on. Every other `keystone_*` id is deliberately absent so it falls
  // through to `UnmodelledKeystoneX` and shows in "not calculated" instead of silently doing nothing.
  keystone_iron_reflexes: { name: "Keystone", keywords: ["IronReflexes"] },
  // "Maximum Life is 1; Immune to Chaos Damage and Bleeding" (0.5.5). The defence block applies it.
  keystone_chaos_inoculation: { name: "Keystone", keywords: ["ChaosInoculation"] },
  // Shaman's "Wisdom of the Maji": turns on the Bonded lines of socketed runes and idols.
  ascendancy_shaman_gain_additional_socketable_mods: { name: "Keystone", keywords: ["WisdomOfTheMaji"] },
  life_leech_maximum_life_on_spell_cast: { name: "LifeLeech", keywords: ["Spell"] },
  life_leech_also_recovers_based_on_lightning_damage: { name: "LifeLeech", keywords: ["Lightning"] },
  life_leech_excess_goes_to_energy_shield: { name: "LifeLeechToEnergyShield" },
  life_flask_recovery_is_instant: { name: "FlaskBehaviour", keywords: ["Instant"] },
  life_flask_recovery_can_overcap_life: { name: "FlaskBehaviour", keywords: ["Overcap"] },
  critical_strikes_ignore_elemental_resistances: { name: "CritIgnoreResistances" },
  critical_strikes_ignore_lightning_resistance: { name: "CritIgnoreResistances", keywords: ["Lightning"] },
  critical_strikes_deal_no_damage: { name: "CritDealsNoDamage" },
  gain_onslaught_during_flask_effect: { name: "Onslaught", keywords: ["Flask"] },
  gain_onslaught_while_you_have_fortify: { name: "Onslaught", keywords: ["Fortify"] },
  gain_onslaught_while_at_maximum_endurance_charges: { name: "Onslaught", keywords: ["EnduranceCharges"] },
  x_armour: { name: "Armour" },
  recover_x_life: { name: "LifeRecovery" },
  recover_x_mana: { name: "ManaRecovery" },
  reflect_chills: { name: "ReflectChill" },
  vaal_skill_effect_duration: { name: "Duration", keywords: ["Vaal"] },
  vaal_skill_soul_refund_chance: { name: "VaalSoulRefundChance" },
  vaal_skill_critical_strike_chance: { name: "CritChance", keywords: ["Vaal"] },
  modifiers_to_claw_damage_also_affect_unarmed_melee_damage: { name: "ModifierRedirect" },
  fire_and_cold_resist: { name: "FireAndColdResist" },
  fire_and_lightning_resist: { name: "FireAndLightningResist" },
  all_damage_to: { name: "Damage", keywords: ["AllDamage"] },
  // Eleventh batch: tree ascendancy/companion families and the remaining unique mechanics.
  gain_X_volatility_on_persistent_minion_death: { name: "VolatilityGain" },
  companion: { name: "CompanionEffect" },
  critical_hit_chance: { name: "CritChance" },
  critical_hit_damage: { name: "CritBonus" },
  armour_break: { name: "ArmourBreak" },
  armour_break_damage: { name: "ArmourBreak" },
  maximum_fire_resistance: { name: "FireResistMax" },
  maximum_cold_resistance: { name: "ColdResistMax" },
  maximum_lightning_resistance: { name: "LightningResistMax" },
  maximum_lightning_infusion_stacks: { name: "InfusionStacksMax" },
  vivid_stag_damage: { name: "Damage", keywords: ["VividStag"] },
  vivid_stag_shock_effect: { name: "ShockEffect", keywords: ["VividStag"] },
  vivid_stag_maximum_stag_wisps_allowed: { name: "VividStagWispsMax" },
  chance_to_poison_on_critical_strike_with_dagger: { name: "PoisonChance", keywords: ["Crit", "Dagger"] },
  chance_to_double_armour_effect_on_hit: { name: "ArmourDoubleChance" },
  chance_to_inflict_10_incision_on_attack_hit: { name: "IncisionChance", keywords: ["Attack"] },
  enemies_you: { name: "EnemyDebuff" },
  chance_for_extra_damage_roll: { name: "ExtraDamageRollChance" },
  chance_for_plants_to_be_overgrown: { name: "PlantOvergrowChance" },
  charms: { name: "CharmEffect" },
  fully_broken_armour_and_sundered_armour_you_inflict: { name: "ArmourBreakApplies" },
  allies_in_presence_have_explode: { name: "ExplodeOnKill", keywords: ["Allies"] },
  allies_in_presence_have_unholy_might: { name: "UnholyMight", keywords: ["Allies"] },
  allies_in_presence_regenerate_x_rage: { name: "RageRegen", keywords: ["Allies"] },
  tame_beasts_unique_damage: { name: "Damage", keywords: ["TamedBeast"] },
  tame_beasts_unique_skill_speed: { name: "Speed", keywords: ["TamedBeast"] },
  tame_beasts_unique_movement_velocity: { name: "MovementSpeed", keywords: ["TamedBeast"] },
  skills_gain_damage: { name: "Damage", keywords: ["SocketedSupports"] },
  skills_gain_skill_speed: { name: "Speed", keywords: ["SocketedSupports"] },
  skills_gain_critical_strike_chance: { name: "CritChance", keywords: ["SocketedSupports"] },
  blood_mage_life_flask_buff_charges_to_consume: { name: "FlaskChargesUsed", keywords: ["BloodMage"] },
  blood_mage_life_flask_buff_damage_to_gain_as_physical_per_charge_consumed: { name: "GainPhysicalAsDamage", keywords: ["BloodMage"] },
  blood_mage_life_flask_buff_duration: { name: "Duration", keywords: ["BloodMage"] },
  maximum_darkness: { name: "DarknessMax" },
  gain_accuracy_rating_equal_to_intelligence: { name: "Accuracy", keywords: ["EqualToInt"] },
  gain_accuracy_rating_equal_to_strength: { name: "Accuracy", keywords: ["EqualToStr"] },
  bleed_on_crit: { name: "BleedChance", keywords: ["Crit"] },
  poison_duration: { name: "PoisonDamageDuration" },
  damage_with_hits_is_lucky: { name: "LuckyDamage", keywords: ["Hit"] },
  can_apply_additional_shock: { name: "AdditionalShock" },
  can_apply_additional_chill: { name: "AdditionalChill" },
  // Unique families from the same report.
  local_attacks: { name: "LocalAttackBehaviour" },
  enemies_you_ignite_wither_does_not_expire: { name: "WitherNeverExpires" },
  enemies_you_curse_are_intimidated: { name: "EnemiesIntimidated" },
  enemies_you_shock_cast_speed: { name: "Speed", keywords: ["ShockedEnemies"] },
  number_of_vaal_side_area_bosses_to_summon: { name: "VaalBossSummons" },
  number_of_perandus_coin_stacks_to_drop: { name: "PerandusCoins" },
  number_of_golems_allowed_with_3_primordial_jewels: { name: "GolemLimit", keywords: ["PrimordialJewels"] },
  local_charm_slots: { name: "CharmSlots" },
  local_charm_trigger_when_cursed: { name: "CharmTrigger", keywords: ["Cursed"] },
  local_ring_duplicate_other_ring: { name: "RingDuplicate" },
  local_ring_disable_other_ring: { name: "RingDisable" },
  local_ring_attack_speed: { name: "Speed", keywords: ["Ring"] },
  unique_blood_barrier: { name: "UniqueBloodBarrier" },
  unique_blood_price_enemies_in_presence_have_at_least_life_reserved: { name: "EnemyLifeReserved" },
  apply_x_stacks_of_critical_weakness: { name: "CriticalWeaknessStacks" },
  apply_x_random_curses_on_hit: { name: "RandomCurseOnHit" },
  has_unique_fire_shrine_effect: { name: "ShrineEffect", keywords: ["Fire"] },
  has_unique_lightning_shrine_effect: { name: "ShrineEffect", keywords: ["Lightning"] },
  has_unique_cold_shrine_effect: { name: "ShrineEffect", keywords: ["Cold"] },
  vivisection_maximum_life: { name: "Life", keywords: ["Vivisection"] },
  vivisection_maximum_mana: { name: "Mana", keywords: ["Vivisection"] },
  x_armour_per_stackable_unique_jewel: { name: "Armour", keywords: ["PerJewel"] },
  x_armour_if_you_have_blocked_recently: { name: "Armour", keywords: ["IfBlocked"] },
  x_armour_per_active_totem: { name: "Armour", keywords: ["PerTotem"] },
  recover_x_mana_on_killing_frozen_enemy: { name: "ManaRecovery", keywords: ["OnKill"] },
  recover_x_life_on_enemy_ignited: { name: "LifeRecovery", keywords: ["OnIgnite"] },
  fire_beam_max_rotation_speed: { name: "FireBeamRotationSpeed" },
  fire_beam_start_angle_offset_variance: { name: "FireBeamAngleVariance" },
  fire_beam_length: { name: "FireBeamLength" },
  has_opulent_rune_mod: { name: "OpulentRuneMod" },
  chance_for_exerted_attacks_to_not_reduce_count: { name: "ExertedAttacksChance" },
  chance_for_double_items_from_heist_chests: { name: "HeistChestItemsChance" },
  local_apply_x_armour_break_on_crit: { name: "ArmourBreak", keywords: ["Local", "Crit"] },
  local_apply_x_armour_break_on_hit: { name: "ArmourBreak", keywords: ["Local", "Hit"] },
  local_apply_elemental_exposure_on_full_armour_break: { name: "ElementalExposure", keywords: ["Local"] },
  base_avoid_projectiles: { name: "AvoidProjectiles" },
  base_avoid_bleed: { name: "AvoidBleed" },
  base_avoid_poison: { name: "AvoidPoison" },
  spell_critical_hit_chance: { name: "CritChance", keywords: ["Spell"] },
  attack_projectiles_return_after_piercing_x_times: { name: "ProjectileReturn" },
  attack_projectiles_fork: { name: "ForkProjectiles", keywords: ["Attack"] },
  attack_projectiles_fork_additional_times: { name: "AdditionalForks", keywords: ["Attack"] },
  thorns_minimum_base_fire_damage: { name: "ThornsFireMin" },
  thorns_maximum_base_fire_damage: { name: "ThornsFireMax" },
  thorns_minimum_base_cold_damage: { name: "ThornsColdMin" },
  thorns_maximum_base_cold_damage: { name: "ThornsColdMax" },
  transfer_hexes_to_x_nearby_enemies_on_kill: { name: "TransferHexes" },
  melee_attack_deal_thorns_damage_chance: { name: "ThornsChance", keywords: ["Melee", "Attack"] },
  base_armour_applies_to_chaos_damage: { name: "ArmourAppliesToChaos" },
  base_armour_applies_to_lightning_damage: { name: "ArmourAppliesToLightning" },
  use_unique_blackflame_ignite_effect: { name: "UniqueIgniteEffect" },
  use_unique_purple_shock_effect: { name: "UniqueShockEffect" },
});

/**
 * Stat ids whose behaviour the engine implements by reading the allocated node (the modifier itself is
 * inert): Chaos Inoculation, Iron Reflexes, and the Shaman's Wisdom of the Maji. A tool that reports
 * "what does the engine do with this keystone" reads this set instead of keeping its own list.
 */
export const APPLIED_KEYSTONES: ReadonlySet<string> = new Set([
  "keystone_chaos_inoculation",
  "keystone_iron_reflexes",
  "ascendancy_shaman_gain_additional_socketable_mods",
]);


/**
 * Whole stat ids with a fixed meaning, checked before the stem/marker split. For ids whose shape
 * the split gets wrong ("base_deflection_rating_%_of_evasion_rating" is not a condition).
 * Filled by the parts of the engine that own those stats (see defence/stems.ts).
 */
export const EXACT_STATS: Record<string, Stem & { type: ModType; condition?: string; target?: ModTarget; scale?: number }> = {};

/** "..._per_50_strength": the part before and what it scales with. */
const PER_THINGS: Record<string, string> = {
  strength: "Str",
  dexterity: "Dex",
  intelligence: "Int",
  level: "Level",
  endurance_charge: "EnduranceCharge",
  frenzy_charge: "FrenzyCharge",
  power_charge: "PowerCharge",
};
const PER = new RegExp(`^(.+)_per_(?:(\\d+)_)?(${Object.keys(PER_THINGS).join("|")})$`);

export function splitPer(id: string): { rest: string; per: { stat: string; div: number } } | undefined {
  const m = PER.exec(id);
  if (!m) return undefined;
  return { rest: m[1]!, per: { stat: PER_THINGS[m[3]!]!, div: m[2] ? Number(m[2]) : 1 } };
}

/** Stats about other game systems (maps, atlas, heist...) that never touch a character. */
const IGNORED_PREFIXES = [
  "map_", "atlas_", "heist_", "expedition_", "sanctum_", "delve_", "ritual_", "breach_", "display_",
  "monster_", "chest_", "tablet_", "endgame_", "is_", "skill_can_", "virtual_", "cannot_be_", "dummy_stat",
  "base_actor_scale", "light_radius", "base_item_found", "item_found",
  // Monster / map-boss stats that appear on mods but never on a player.
  "summoned_monster_rarity", "i_am_boss_of_tier", "number_of_packs_to_summon", "unique_map_boss_",
  // Item plumbing: display text, crafting/lock bookkeeping, hidden base-type overrides, jewels' meta
  // data and league mechanics. These never produce a character modifier, so they are not "unknown".
  "local_display_", "local_item_", "local_historic_", "local_unique_", "local_jewel_", "local_is_alternate_tree_jewel",
  "local_weapon_implicit_hidden", "local_maximum_prefixes_allowed", "local_maximum_suffixes_allowed",
  "local_quality_does_not_increase_damage", "local_socketed_items_effect",
  "veiled_", "unveiled_", "have_veiled_", "number_of_stackable_unique_jewels", "tagged_by_", "unique_monster_",
  "delirium_", "abyss_", "abyssal_", "incursion_", "ultimatum_", "harbinger_", "labyrinth_", "maven_",
  "tower_", "uber_domain_", "memory_line_", "dropped_items_", "additional_item_drop", "soul_is_consumed",
  "base_monster_", "grant_", "poise_threshold_", "traps_invulnerable", "mines_invulnerable", "wind_skills_",
  // More plumbing: test/dummy entries, league minigames, art variants, fishing, socket restrictions.
  "dummy_", "blight_tower_", "other_rite_maps_", "can_only_spawn_", "created_remnants_", "local_can_only_socket_",
  "unique_jewel_grants_", "suppress_phasing_visual", "fish_", "fishing_", "art_variation", "_art_variation",
  "primordial_jewel_count", "mod_granted_passive", "totem_art_", "local_apply_extra_", "enemies_killed_while_",
  "enemies_extra_damage", "enemy_extra_damage", "ground_tar_when_hit", "cast_socketed_spells", "local_can_socket",
  "can_see_monster", "essence_abyss_", "essence_buff_", "essence_display_", "local_force_corruption_outcome",
  "deal_1000_chaos_damage_per_second", "life_reserved_by_stat_only_for_midnight_bargain",
  "royale_monster_", "strongbox_monsters_", "breachstone_", "maps_with_powerful_bosses", "unique_beetle_",
];


/**
 * Ids whose "%" sits mid-name, so the marker split would cut them wrongly:
 * "base_deflection_rating_%_of_evasion_rating" is one BASE stat, not a stat with a condition.
 */
const EXACT_BASE: Record<string, Stem> = {
  "base_deflection_rating_%_of_evasion_rating": { name: "DeflectionFromEvasion" },
  "recover_%_maximum_life_on_kill": { name: "LifeOnKillPercent" },
  "damage_taken_goes_to_life_over_4_seconds_%": { name: "DamageRecoupLife" },
  "damage_taken_goes_to_life_mana_es_over_4_seconds_%": { name: "DamageRecoupAll" },
  "base_skill_cost_life_instead_of_mana_%": { name: "CostAsLife" },
  "base_block_%_damage_taken": { name: "BlockDamageTaken" },
  "recover_%_maximum_mana_on_kill": { name: "ManaOnKillPercent" },
  "base_armour_%_applies_to_fire_damage": { name: "ArmourAppliesToFire" },
  "base_armour_%_applies_to_cold_damage": { name: "ArmourAppliesToCold" },
  "base_armour_%_applies_to_lightning_damage": { name: "ArmourAppliesToLightning" },
  "base_damage_removed_from_mana_before_life_%": { name: "DamageTakenFromManaFirst" },
  "damage_taken_goes_to_mana_%": { name: "DamageRecoupMana" },
  "physical_damage_taken_recouped_as_life_%": { name: "PhysicalRecoupLife" },
  "base_damage_%_deflected": { name: "DeflectedDamage" },
  "base_chance_to_pierce_%": { name: "PierceChance" },
};
for (const [id, stem] of Object.entries(EXACT_BASE)) EXACT_STATS[id] = { ...stem, type: "BASE" };

/** Whole ids whose shape defeats every split (a "%" mid-name, a literal "x%", a fixed per-1 stat). */
Object.assign(EXACT_STATS, {
  "local_+%_weapon_range": { name: "LocalWeaponRange", type: "INC" },
  "local_%_weapon_range": { name: "LocalWeaponRange", type: "INC" },
  "x%_of_armour_applies_to_elemental_damage_while_shapeshifted": { name: "ArmourAppliesToElemental", type: "BASE" },
  "x%_of_damage_taken_while_channelling_recouped_as_life": { name: "RecoupLife", type: "BASE", keywords: ["Channelling"] },
  "gain_%_maximum_energy_shield_as_freeze_threshold_+": { name: "FreezeThreshold", type: "BASE" },
  "mana_reservation_efficiency_-2%_per_1": { name: "ReservationEfficiency", type: "INC" },
  "minion_mana_reservation_efficiency_-2%_per_1": { name: "ReservationEfficiency", type: "INC", target: "minion" },
  "archon_delay_expires_x%_faster": { name: "ArchonDelay", type: "BASE" },
  "recoup_%_elemental_damage_as_energy_shield": { name: "RecoupEnergyShield", type: "BASE", keywords: ["Elemental"] },
  "x%_of_armour_applies_to_elemental_damage": { name: "ArmourAppliesToElemental", type: "BASE" },
} as never);

/** Type markers in id order of precedence. Value sign: "-%" ids store reductions as positives. */
const MARKERS: { token: string; type: ModType; negate: boolean }[] = [
  { token: "_+%_final", type: "MORE", negate: false },
  { token: "_-%_final", type: "MORE", negate: true },
  { token: "_+%", type: "INC", negate: false },
  { token: "_-%", type: "INC", negate: true },
  { token: "_+", type: "BASE", negate: false },
  { token: "_%", type: "BASE", negate: false },
];

const CONVERT = /^(?:active_skill_base_|skill_|non_skill_base_|base_|active_skill_)?(physical|fire|cold|lightning|elemental)_damage_%_to_convert_to_(physical|fire|cold|lightning|chaos)(?:_(.+))?$/;
const GAIN = /^(?:non_skill_base_|base_|skill_)?(all|physical|fire|cold|lightning|elemental)_damage_%_to_gain_as_(physical|fire|cold|lightning|chaos)(?:_(.+))?$/;

const ADDED = /^(spell_and_attack_|attack_|spell_|melee_|global_|local_)?(minimum|maximum)_added_(?:melee_)?(physical|fire|cold|lightning|chaos)_damage$/;

/** "(minimum|maximum)_physical_damage_to_return_to_melee_attacker": thorns. */
const THORNS = /^(minimum_|maximum_)?(physical|fire|cold|lightning)_damage_to_return_to_melee_attacker$/;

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
  /** The stats come from a skill's own stat set (the calc reads some of them directly). */
  skill?: boolean;
}

const EMPOWERED = /^power_charged_(?:zombies?|skeletons?|minions?)_/;

/** On/off stats that have no number to interpret. Their value still matters (0/1). */
function flagName(id: string): string | undefined {
  const camel = (s: string) => s.split("_").filter(Boolean).map(cap).join("");
  if (id.startsWith("base_cannot_")) return "Cannot" + camel(id.slice("base_cannot_".length));
  if (id.startsWith("local_cannot_")) return "Cannot" + camel(id.slice("local_cannot_".length));
  if (id.startsWith("global_cannot_")) return "Cannot" + camel(id.slice("global_cannot_".length));
  if (id.startsWith("cannot_")) return "Cannot" + camel(id.slice("cannot_".length));
  if (id.startsWith("unaffected_by_")) return "UnaffectedBy" + camel(id.slice("unaffected_by_".length));
  if (id.startsWith("all_damage_can_")) return "AllDamageCan" + camel(id.slice("all_damage_can_".length));
  if (id.startsWith("physical_damage_can_")) return "PhysicalDamageCan" + camel(id.slice("physical_damage_can_".length));
  if (id.startsWith("local_always_")) return "Always" + camel(id.slice("local_always_".length));
  if (id.startsWith("always_")) return "Always" + camel(id.slice("always_".length));
  if (id.startsWith("local_no_")) return "No" + camel(id.slice("local_no_".length));
  if (id.startsWith("ignore_")) return "Ignore" + camel(id.slice("ignore_".length));
  if (id.startsWith("never_")) return "Never" + camel(id.slice("never_".length));
  if (id.startsWith("immune_to_")) return "ImmuneTo" + camel(id.slice("immune_to_".length));
  if (id.startsWith("kill_enemy_on_hit")) return "CullingStrike";
  if (id === "poison_reflected_to_self") return "PoisonReflected";
  const fixed: Record<string, string> = {
    cannot_die: "CannotDie",
    no_movement_speed: "NoMovementSpeed",
    no_critical_strike_multiplier: "NoCritMultiplier",
    phase_through_objects: "PhaseThroughObjects",
    reflect_curses: "ReflectCurses",
    soul_is_consumed_on_death: "SoulConsumedOnDeath",
    hexproof: "Hexproof",
    arrow_fork: "ArrowsFork",
    arrows_fork: "ArrowsFork",
    enemies_explode_on_kill: "EnemiesExplodeOnKill",
    on_kill_effects_occur_twice: "OnKillEffectsTwice",
    curses_never_expire: "CursesNeverExpire",
    leech_is_instant: "LeechIsInstant",
    "%_leech_is_instant": "LeechIsInstant",
    enemy_knockback_direction_is_reversed: "KnockbackReversed",
    self_take_no_extra_damage_from_critical_strikes: "NoExtraCritDamage",
    zero_chaos_resistance: "ZeroChaosResistance",
    your_elemental_resistances_do_not_exist: "NoElementalResistances",
    action_speed_cannot_be_reduced_below_base: "ActionSpeedCannotBeReduced",
  };
  // "..._damage_can_electrocute" and friends: which damage types can inflict which ailment.
  const can = /_damage_can_(electrocute|chill|ignite|shock|poison|freeze|bleed)$/.exec(id);
  if (can) return "DamageCan" + cap(can[1]!);
  return fixed[id];
}

/** Qualifiers that don't change what a stat is about: "local_evasion_rating" is evasion on the item. */
const QUALIFIERS: [string, string[]][] = [
  ["you_and_allies_in_presence_", ["Presence"]],
  ["non_skill_base_", []],
  ["non_skill_", []],
  ["active_skill_", ["ActiveSkill"]],
  ["local_left_ring_slot_", ["LeftRing"]],
  ["local_right_ring_slot_", ["RightRing"]],
  ["local_", ["Local"]],
  ["unique_local_", ["Unique"]],
  ["unique_", ["Unique"]],
  ["herald_of_", ["Herald"]],
  ["socketed_", ["Socketed"]],
  ["global_", []],
  ["skill_", []],
  ["attack_", ["Attack"]],
  ["spell_", ["Spell"]],
  ["melee_", ["Melee"]],
  ["projectile_", ["Projectile"]],
  ["totem_", ["Totem"]],
  ["trap_", ["Trap"]],
  ["mine_", ["Mine"]],
];
const SCOPE_SUFFIXES: [string, string[]][] = [
  ["_with_bow_attacks", ["Bow", "Attack"]],
  ["_with_attacks", ["Attack"]],
  ["_with_spells", ["Spell"]],
  ["_while_unarmed", ["Unarmed"]],
];

/** "..._gem_level" -> GemLevel with the words before it as keywords. */
function gemLevelStem(stem: string): Stem | undefined {
  const m = /^(.+)_gem_level$/.exec(stem);
  if (!m) return undefined;
  return { name: "GemLevel", keywords: m[1]!.split("_").map(cap) };
}

/**
 * Unknown stem: peel qualifiers and scopes and look again. "local_socketed_support_gem_level" is
 * GemLevel [Socketed, Support], "chance_to_poison_on_hit_with_attacks" is PoisonChance [Attack].
 */
function qualifiedStem(stem: string): Stem | undefined {
  let rest = stem;
  const kw: string[] = [];
  const resolve = () => gemLevelStem(rest) ?? STEMS[rest] ?? supportStem(rest);
  let found = resolve();
  // Peel a qualifier only while the remainder is still unknown ("attack_speed" is a stem, so
  // "you_and_allies_in_presence_attack_speed" must stop at "attack_speed", not at "speed").
  for (let i = 0; i < 4 && !found; i++) {
    const q = QUALIFIERS.find(([p]) => rest.startsWith(p) && rest.length > p.length);
    if (!q) break;
    rest = rest.slice(q[0].length);
    kw.push(...q[1]);
    found = resolve();
  }
  if (!found) {
    for (const [suffix, keywords] of SCOPE_SUFFIXES) {
      if (!rest.endsWith(suffix)) continue;
      rest = rest.slice(0, -suffix.length);
      kw.push(...keywords);
      found = resolve();
      break;
    }
  }
  return found ? { name: found.name, keywords: [...(found.keywords ?? []), ...kw] } : undefined;
}

/**
 * Last resort for ids with a trailing condition ("life_gained_on_attack_hit_if_crit_recently"):
 * the longest leading part that names a known stat is the stem, the rest is the condition. Heads
 * of two or more words only, so "damage" alone can't swallow a whole unknown id.
 */
function addedStem(s: string): Stem | undefined {
  const m = ADDED.exec(s);
  if (!m) return undefined;
  const [, scope, minMax, dmgType] = m;
  const keywords = scope === "attack_" ? ["Attack"] : scope === "spell_" ? ["Spell"] : scope === "spell_and_attack_" ? ["Spell", "Attack"] : scope === "melee_" ? ["Melee"] : [];
  return { name: `${scope === "local_" ? "Local" : ""}${cap(dmgType!)}${minMax === "minimum" ? "Min" : "Max"}`, keywords };
}

function thornsStem(s: string): Stem | undefined {
  const m = THORNS.exec(s);
  if (!m) return undefined;
  const [, minMax, dmgType] = m;
  return { name: `Thorns${cap(dmgType!)}${minMax === "minimum_" ? "Min" : minMax === "maximum_" ? "Max" : ""}`, keywords: ["Thorns"] };
}

function conditionalStem(stem: string): { stem: Stem; condition: string } | undefined {
  const words = stem.split("_");
  for (let i = words.length - 1; i >= 2; i--) {
    const head = words.slice(0, i).join("_");
    const peeled = head.replace(/^(?:unique_|local_|global_|non_skill_|skill_|active_skill_)+/, "");
    const found =
      gemLevelStem(head) ?? STEMS[head] ?? supportStem(head) ?? qualifiedStem(head) ?? addedStem(head) ?? thornsStem(head) ??
      addedStem(peeled) ?? thornsStem(peeled);
    if (found) return { stem: found, condition: words.slice(i).join("_") };
  }
  return undefined;
}

/** "ascendancy_shaman_spell_damage" -> "AscendancyShamanSpellDamage", for the fallback name. */
function generatedName(stem: string): string {
  return stem
    .split("_")
    .filter(Boolean)
    .slice(0, 8)
    .map((w) => w.replace(/[^a-z0-9]/gi, ""))
    .filter(Boolean)
    .map((w) => cap(w))
    .join("")
    .slice(0, 48);
}


/** A stat's tail is only a condition when it reads like one ("when_", "while_", "if_", ...). */
const CONDITION_TAILS = ["if_", "while_", "when_", "on_", "against_", "vs_", "during_", "after_", "before_", "at_", "for_", "per_", "with_", "near_", "recently", "in_"];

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
  // "allies_in_presence_attack_speed_+%": minions are allies; it needs them in your presence.
  if (rest.startsWith("allies_in_presence_")) {
    target = "minion";
    pre = "InPresence";
    rest = rest.slice("allies_in_presence_".length);
  }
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
      // "damaging_ailments_deal_damage_+%_faster" is not "if faster": when the tail is a descriptor
      // rather than a condition, the whole id is the stem, so it is looked up (and, failing that,
      // reported) instead of waiting for a switch the user can never flip. An empty tail is just the
      // marker ("strength_+%", "base_fire_damage_resistance_%").
      if (after && !CONDITION_TAILS.some((t) => after.startsWith(t))) return { target, stem: rest, condition: pre };
      return { target, stem: rest.slice(0, at), marker, condition: join(pre, after) };
    }
  }
  return { target, stem: rest, condition: pre };
}

function typeFromWording(wording: string | undefined): ModType | undefined {
  if (wording === "increased") return "INC";
  if (wording === "more") return "MORE";
  if (wording === "flat" || wording === "chance") return "BASE";
  if (wording === "flag") return "FLAG";
  return undefined;
}

/**
 * Skill stats the damage pipeline reads as base values instead of as modifiers: spell base damage
 * per element (calc/skill.ts) and the minion limits (calc/gems.ts). They are used, not skipped.
 */
const READ_BY_CALC = /^(spell_(?:min|max)imum_base_[a-z]+_damage|base_number_of_.*_allowed|skill_desired_initial_amount|number_of_minions_allowed)$/;

/**
 * Behaviour switches the game's skill engine reads (0/1), not amounts to apply: "can perform while
 * moving", "is a projectile", "deal no damage". They count as understood (there is nothing to
 * calculate) but never as modifiers. A stat only qualifies inside a skill's own stat set, so a tree
 * or item stat is never hidden this way.
 */
function isSkillFlag(id: string, value: number, opts: InterpretOptions): boolean {
  return opts.skill === true && (value === 0 || value === 1) && opts.translations?.wording(id) === undefined;
}

const IGNORED_EXACT = new Set(["level"]);

export function interpretStat(id: string, rawValue: number, opts: InterpretOptions = {}): InterpretedStat {
  const source = opts.source ?? "unknown";
  const base = { stat: id, value: rawValue };
  if (IGNORED_EXACT.has(id)) return { ...base, status: "ignored", mods: [] };
  if (IGNORED_PREFIXES.some((p) => id.startsWith(p))) return { ...base, status: "ignored", mods: [] };

  const value = opts.translations ? opts.translations.displayValue(id, rawValue) : rawValue;

  // "..._permyriad" is parts per 10000 of a percent: read the base stat and divide. A condition may
  // follow ("..._permyriad_vs_bleeding_enemies").
  const permyriad = /^(.*)_permyriad(?:_(.+))?$/.exec(id);
  if (permyriad) {
    const inner = interpretStat(permyriad[1]!, rawValue, opts);
    if (inner.status === "ok" || inner.status === "conditional") {
      const condition = permyriad[2] ?? inner.mods[0]?.condition;
      return { ...base, status: condition ? "conditional" : inner.status, mods: inner.mods.map((m) => ({ ...m, value: m.value / 100, condition, stat: id })) };
    }
  }

  const flag = flagName(id);
  if (flag !== undefined) {
    const target = id.startsWith("minion_") ? ("minion" as const) : ("self" as const);
    const mod: Modifier = { name: flag, type: "FLAG", value: rawValue, keywords: [], target, stat: id, source };
    return { ...base, status: "ok", mods: [mod] };
  }

  const exact = EXACT_STATS[id];
  if (exact) {
    const mod: Modifier = {
      name: exact.name,
      type: exact.type,
      value: value * (exact.scale ?? 1),
      keywords: exact.keywords ?? [],
      condition: exact.condition,
      target: exact.target ?? (id.startsWith("minion_") ? "minion" : "self"),
      stat: id,
      source,
    };
    return { ...base, status: exact.condition ? "conditional" : "ok", mods: [mod] };
  }

  // "+1% block chance per 50 Strength": interpret the part before "_per_", then scale.
  const per = splitPer(id);
  if (per) {
    // Units and wording belong to the full id, so read them there.
    const inner = interpretStat(per.rest, value, { source });
    if (inner.status === "ok" || inner.status === "conditional") {
      const type = typeFromWording(opts.translations?.wording(id));
      return { ...base, status: inner.status, mods: inner.mods.map((m) => ({ ...m, type: type ?? m.type, stat: id, per: per.per })) };
    }
  }

  const { target, stem, marker, condition } = splitStatId(id);

  // Conversion and gain-as: "physical_damage_%_to_convert_to_lightning", "non_skill_base_physical_damage_%_to_gain_as_fire".
  const idNoMinion = id.replace(/^(minion_|allies_in_presence_)/, "");
  // "non_skill_base_all_damage_%_to_gain_as_random_element" / "...non_chaos_damage_%_to_gain_as_chaos".
  const oddGain = /^(?:non_skill_base_)?(all|non_chaos)_damage_%_to_gain_as_(random_element|chaos)$/.exec(idNoMinion);
  if (oddGain) {
    const keywords = oddGain[1] === "non_chaos" ? ["NonChaos"] : [];
    const name = `Gain${cap(oddGain[1]!)}As${cap(oddGain[2]!)}`;
    return { ...base, status: "ok", mods: [{ name, type: "BASE", value, keywords, target, stat: id, source }] };
  }
  for (const [re, verb] of [[CONVERT, "Convert"], [GAIN, "Gain"]] as const) {
    const m = re.exec(idNoMinion);
    if (!m) continue;
    const [, from, to, rest] = m;
    const scoped = rest === "with_attacks" ? ["Attack"] : rest === "with_spells" ? ["Spell"] : [];
    const cond = rest && !scoped.length ? rest : undefined;
    const name = `${verb}${cap(from!)}${verb === "Convert" ? "To" : "As"}${cap(to!)}`;
    return { ...base, status: cond ? "conditional" : "ok", mods: [{ name, type: "BASE", value, keywords: scoped, condition: cond, target, stat: id, source }] };
  }

  // "curse_on_hit_%_vulnerability": which curse it applies is a keyword, not a different stat.
  const curse = /^curse_on_hit_%_(.+)$/.exec(id);
  if (curse) {
    const keywords = curse[1]!.split("_").map(cap);
    return { ...base, status: "ok", mods: [{ name: "CurseOnHitChance", type: "BASE", value, keywords, target, stat: id, source }] };
  }
  // "curse_on_hit_level_vulnerability" / "curse_on_hit_level_10_vulnerability_%": a fixed-level curse.
  const curseLevel = /^curse_on_hit_level_(?:\d+_)?(.+?)(?:_%)?$/.exec(id);
  if (curseLevel) {
    const keywords = curseLevel[1]!.split("_").map(cap);
    return { ...base, status: "ok", mods: [{ name: "CurseOnHitLevel", type: "BASE", value, keywords, target, stat: id, source }] };
  }
  // "explode_burning_enemies_for_10%_life_as_fire_on_kill_chance_%".
  const explodeKill = /^explode_.*_on_kill_chance_%$/.exec(id);
  if (explodeKill) {
    const type = /as_(physical|fire|cold|lightning|chaos)/.exec(id)?.[1];
    return { ...base, status: "ok", mods: [{ name: "ExplodeOnKill", type: "BASE", value, keywords: type ? [cap(type)] : [], target, stat: id, source }] };
  }
  // "gain_%_life_when_spirit_charge_expires_or_consumed".
  const gainPct = /^gain_%_(life|es)_when_(.+)$/.exec(id);
  if (gainPct) {
    const name = gainPct[1] === "life" ? "LifeRecovery" : "EnergyShieldRecovery";
    return { ...base, status: "conditional", mods: [{ name, type: "BASE", value, keywords: [], condition: gainPct[2]!, target, stat: id, source }] };
  }
  // "explode_on_death_%_main_hand_damage_to_deal_as_fire".
  const explode = /^explode_on_death_%_.*to_deal_as_(physical|fire|cold|lightning|chaos)$/.exec(id);
  if (explode) {
    return { ...base, status: "ok", mods: [{ name: "ExplodeOnDeath", type: "BASE", value, keywords: [cap(explode[1]!)], target, stat: id, source }] };
  }

  // Flat added damage: "attack_minimum_added_fire_damage" -> FireMin BASE [Attack].
  const added = marker ? undefined : addedStem(stem);
  if (added) {
    return { ...base, status: condition ? "conditional" : "ok", mods: [{ name: added.name, type: "BASE", value, keywords: added.keywords ?? [], condition, target, stat: id, source }] };
  }

  // Thorns: "minimum_lightning_damage_to_return_to_melee_attacker".
  const thorns = marker ? undefined : thornsStem(stem);
  if (thorns) {
    return { ...base, status: "ok", mods: [{ name: thorns.name, type: "BASE", value, keywords: ["Thorns"], target, stat: id, source }] };
  }

  let known = STEMS[stem] ?? supportStem(stem) ?? qualifiedStem(stem);
  let split: { stem: Stem; condition: string } | undefined;
  if (!known) {
    split = conditionalStem(stem);
    known = split?.stem;
  }
  // Last resort: the id itself names the stat. It is reported as "Unmodelled..." — named and shown,
  // but no calculation applies it (the Not calculated panel in the planner still lists these).
  if (!known) {
    if (READ_BY_CALC.test(id)) return { ...base, status: "ok", mods: [] };
    if ((rawValue === 0 || rawValue === 1) && isSkillFlag(id, rawValue, opts)) return { ...base, status: "metadata", mods: [] };
    const name = `Unmodelled${generatedName(stem || id)}`;
    const type = typeFromWording(opts.translations?.wording(id)) ?? marker?.type ?? "BASE";
    const value2 = marker?.negate ? -value : value;
    const condition2 = split ? [condition, split.condition].filter(Boolean).join("_") : condition;
    return {
      ...base,
      status: condition2 ? "conditional" : "ok",
      mods: [{ name, type, value: value2, keywords: [], condition: condition2, target, stat: id, source }],
    };
  }

  // Wording beats the id suffix: "base_critical_strike_multiplier_+" reads "increased".
  const type: ModType = typeFromWording(opts.translations?.wording(id)) ?? marker?.type ?? "BASE";

  const signed = marker?.negate ? -value : value;
  const fullCondition = split ? [condition, split.condition].filter(Boolean).join("_") : condition;
  const mod: Modifier = {
    name: known.name,
    type,
    value: signed,
    keywords: known.keywords ?? [],
    condition: fullCondition,
    target,
    stat: id,
    source,
  };
  return { ...base, status: fullCondition ? "conditional" : "ok", mods: [mod] };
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
  /** Behaviour switches the game's skill engine reads (0/1), not numbers to calculate. */
  metadata: number;
  /** Named from the id but no calculation uses it yet ("Unmodelled..."). */
  unmodelled: number;
  /** Unknown stats, most used first. */
  topUnknown: { stat: string; uses: number }[];
  /** Named from the id only, most used first: what to model next, by impact. */
  topUnmodelled: { stat: string; name: string; uses: number }[];
}

/** How much of a set of stat ids (with use counts) the interpreter understands. */
export function coverage(statUses: Map<string, number>, opts: InterpretOptions = {}, top = 30): Coverage {
  const c: Coverage = { total: 0, usesCovered: 0, uses: 0, ok: 0, conditional: 0, ignored: 0, unknown: 0, metadata: 0, unmodelled: 0, topUnknown: [], topUnmodelled: [] };
  const unknown: { stat: string; uses: number }[] = [];
  const unmodelled: { stat: string; name: string; uses: number }[] = [];
  for (const [stat, uses] of statUses) {
    c.total++;
    const r = interpretStat(stat, 1, opts);
    c[r.status]++;
    if (r.status !== "ignored") {
      c.uses += uses;
      if (r.status !== "unknown") c.usesCovered += uses;
    }
    if (isUnmodelled(r)) {
      c.unmodelled++;
      unmodelled.push({ stat, name: r.mods[0]!.name, uses });
    }
    if (r.status === "unknown") unknown.push({ stat, uses });
  }
  c.topUnknown = unknown.sort((a, b) => b.uses - a.uses).slice(0, top);
  c.topUnmodelled = unmodelled.sort((a, b) => b.uses - a.uses).slice(0, top);
  return c;
}

/** True when the stat was named from its id only (no calculation knows it yet). */
export function isUnmodelled(r: InterpretedStat): boolean {
  return r.mods.length > 0 && r.mods.every((m) => m.name.startsWith("Unmodelled"));
}
