/**
 * What `scripts/dump.ts` reads from the game. Tables are dumped with every named column so the
 * build step can change without a new dump; a table missing from a patch is noted, not fatal.
 */
export const DUMP_TABLES = [
  // Stats and mods
  "Stats",
  "Tags",
  "Mods",
  "ModType",
  "ModFamily",
  "ModEquivalencies",
  // Items
  "BaseItemTypes",
  "ItemClasses",
  "ItemClassCategories",
  "ArmourTypes",
  "WeaponTypes",
  "WeaponClasses",
  "ShieldTypes",
  "AttributeRequirements",
  "ItemInherentSkills",
  "ItemSpirit",
  "SoulCores",
  "SoulCoreStats",
  "UniqueStashLayout",
  "UniqueStashTypes",
  "Words",
  // Skills and gems
  "ActiveSkills",
  "ActiveSkillType",
  "GrantedEffects",
  "GrantedEffectsPerLevel",
  "GrantedEffectStatSets",
  "GrantedEffectStatSetsPerLevel",
  "GrantedEffectQualityStats",
  "GrantedEffectLabels",
  "SkillGems",
  "SkillGemSupports",
  "GemEffects",
  "GemTags",
  "CostTypes",
  "MinionType",
  "ShapeShiftForms",
  // Tree and classes
  "PassiveSkills",
  "PassiveSkillTrees",
  "PassiveSkillMasteryGroups",
  "PassiveJewelRadii",
  "PassiveJewelSlots",
  "Ascendancy",
  "Characters",
  "CharacterStartStates",
  "StartingPassiveSkills",
  // Monsters and minions
  "DefaultMonsterStats",
  "MonsterVarieties",
  "MonsterTypes",
  "MonsterResistances",
  "DisplayMinionMonsterType",
] as const;

/** Folders whose files are dumped raw (stat descriptions are UTF-16 text). */
export const DUMP_FILE_DIRS = ["Metadata/StatDescriptions"] as const;
