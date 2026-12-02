import { EXACT_STATS, STEMS } from "../stats.ts";

/**
 * Defence and character stats, added to the shared interpreter tables. Engine names used here:
 *   Str Dex Int AllAttributes, Life Mana EnergyShield Spirit, Armour Evasion Deflection,
 *   ArmourAndEvasion ArmourAndEnergyShield EvasionAndEnergyShield Defences (global hybrids),
 *   Local* (one item's own numbers), FireResist ... ChaosResist ElementalResist AllResist,
 *   *ResistMax, BlockChance BlockMax, MovementSpeed, LifeRegen*, ManaRegen, EnergyShieldRecharge.
 */
Object.assign(STEMS, {
  strength: { name: "Str" },
  dexterity: { name: "Dex" },
  intelligence: { name: "Int" },
  all_attributes: { name: "AllAttributes" },
  // "X_life_per_4_dexterity" splits into "X_life" + per 4 Dex.
  X_life: { name: "Life" },
  X_mana: { name: "Mana" },
  X_to_armour: { name: "Armour" },
  X_accuracy: { name: "Accuracy" },

  base_maximum_chaos_damage_resistance: { name: "ChaosResistMax" },
  additional_maximum_all_elemental_resistances: { name: "ElementalResistMax" },
  additional_maximum_all_resistances: { name: "AllResistMax" },
  base_maximum_all_resistances: { name: "AllResistMax" },
  all_resistances: { name: "AllResist" },
  base_resist_all: { name: "AllResist" },

  additional_block: { name: "BlockChance" },
  block_chance: { name: "BlockChance" },
  additional_maximum_block: { name: "BlockMax" },
  local_additional_block_chance: { name: "LocalBlockChance" },
  local_block_chance: { name: "LocalBlockChance" },

  base_spirit_from_equipment: { name: "Spirit" },
  local_spirit: { name: "LocalSpirit" },
  movement_velocity: { name: "MovementSpeed" },

  additional_deflection_rating: { name: "Deflection" },
  deflection_rating: { name: "Deflection" },
  base_deflection_rating: { name: "Deflection" },

  base_additional_physical_damage_reduction: { name: "PhysicalDamageReduction" },
  life_regeneration_rate_per_minute: { name: "LifeRegenPercent" },
  base_mana_regeneration_rate_per_minute: { name: "ManaRegenFlat" },
  maximum_energy_shield_from_body_armour: { name: "EnergyShield" },

  local_armour_and_evasion_and_energy_shield: { name: "LocalDefences" },
  local_evasion_rating_and_energy_shield: { name: "LocalEvasionAndEnergyShield" },
  local_hand_wraps_evasion_rating: { name: "LocalEvasion" },
  local_hand_wraps_energy_shield: { name: "LocalEnergyShield" },
  armour_and_energy_shield: { name: "ArmourAndEnergyShield" },
  armour_evasion_energy_shield: { name: "Defences" },
  global_armour_evasion_energy_shield: { name: "Defences" },
  armour_and_evasion: { name: "ArmourAndEvasion" },
  energy_shield: { name: "EnergyShield" },
  life: { name: "Life" },
  mana: { name: "Mana" },
  evasion: { name: "Evasion" },
  life_recovery_rate: { name: "LifeRecovery" },
  mana_recovery_rate: { name: "ManaRecovery" },
  energy_shield_recovery_rate: { name: "EnergyShieldRecovery" },
  base_damage_removed_from_mana_before_life: { name: "ManaBeforeLife" },
  damage_removed_from_mana_before_life: { name: "ManaBeforeLife" },
});

Object.assign(EXACT_STATS, {
  "base_deflection_rating_%_of_evasion_rating": { name: "DeflectionFromEvasion", type: "BASE" },
  "base_deflection_rating_%_of_armour": { name: "DeflectionFromArmour", type: "BASE" },
  "base_damage_%_deflected": { name: "DeflectPrevented", type: "BASE" },
  "armour_%_applies_to_fire_cold_lightning_damage": { name: "ArmourAppliesToElemental", type: "BASE" },
  "maximum_life_%_to_convert_to_maximum_energy_shield": { name: "LifeToEnergyShield", type: "BASE" },
  "base_maximum_spirit": { name: "Spirit", type: "BASE" },
  "base_physical_damage_reduction_rating_no_display": { name: "Armour", type: "BASE" },
  "base_armour_%_applies_to_fire_damage": { name: "ArmourAppliesToFire", type: "BASE" },
  "base_armour_%_applies_to_cold_damage": { name: "ArmourAppliesToCold", type: "BASE" },
  "base_armour_%_applies_to_lightning_damage": { name: "ArmourAppliesToLightning", type: "BASE" },
  "base_life_regeneration_rate_per_minute": { name: "LifeRegenFlat", type: "BASE" },
  "life_regeneration_rate_per_minute_%": { name: "LifeRegenPercent", type: "BASE" },
  "energy_shield_recharge_rate_+%": { name: "EnergyShieldRecharge", type: "INC" },
  "mana_regeneration_rate_+%": { name: "ManaRegen", type: "INC" },
  "base_mana_cost_efficiency_+%": { name: "ManaCostEfficiency", type: "INC" },
});
