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
  "SoulCoreStatCategories",
  "Essences",
  "EssenceMods",
  "EssenceType",
  "EssenceTargetItemCategories",
  "LevelRelativePlayerScaling",
  "CharacterPanelStats",
  "GameConstants",
  "UniqueStashLayout",
  "UniqueStashTypes",
  "Words",
  "CurrencyItems",
  "Flasks",
  "ComponentCharges",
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
  // Per-class replacement of a node's name and stats (Witch's start area, Huntress, Druid).
  "ClassPassiveSkillOverrides",
  "AscendancyPassiveSkillOverrides",
  // Monsters and minions
  "DefaultMonsterStats",
  "MonsterVarieties",
  "MonsterTypes",
  "MonsterResistances",
  "DisplayMinionMonsterType",
  "SummonedSpecificMonsters",
  "MinionStats",
  "MinionGemLevelScaling",
  "PlayerMinionIntrinsicStats",
  "MinionCommands",
] as const;

/** Raw files dumped by folder and extension: stat descriptions (UTF-16 text), item templates. */
export const DUMP_FILES = [
  { dir: "Data/StatDescriptions", ext: ".csd" },
  { dir: "Metadata/Items", ext: ".it" },
] as const;

export function isDumpedFile(path: string): boolean {
  const p = path.toLowerCase();
  return DUMP_FILES.some((f) => p.startsWith(f.dir.toLowerCase() + "/") && p.endsWith(f.ext));
}

/**
 * Every file path in the bundle index. The index stores paths per folder as "path reps": a list
 * of strings where base mode collects prefixes and the rest are prefix index + suffix
 * (format: github.com/poe-tool-dev/ggpk.discussion/wiki/Bundle-scheme).
 */
export function allPaths(pathReps: Uint8Array, dirsInfo: Uint8Array): string[] {
  const STRUCT = 20; // hash u64, offset u32, direct size u32, all size u32
  const dirs = new DataView(dirsInfo.buffer, dirsInfo.byteOffset, dirsInfo.byteLength);
  const out: string[] = [];
  for (let d = 0; d + STRUCT <= dirsInfo.byteLength; d += STRUCT) {
    const offset = dirs.getInt32(d + 8, true);
    const size = dirs.getInt32(d + 12, true);
    out.push(...unpackPaths(pathReps.subarray(offset, offset + size)));
  }
  return out;
}

const UTF8 = new TextDecoder("utf-8");

export function unpackPaths(data: Uint8Array): string[] {
  const reader = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 0;
  let baseMode = false;
  let bases: string[] = [];
  const paths: string[] = [];
  while (offset <= data.byteLength - 4) {
    const idx = reader.getInt32(offset, true) - 1;
    offset += 4;
    if (idx === -1) {
      baseMode = !baseMode;
      if (baseMode) bases = [];
      continue;
    }
    const end = data.indexOf(0, offset);
    let path = UTF8.decode(data.subarray(offset, end));
    offset = end + 1;
    if (idx < bases.length) path = bases[idx] + path;
    (baseMode ? bases : paths).push(path);
  }
  return paths;
}
