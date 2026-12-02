import type { MonsterVariety } from "./types.ts";

/**
 * Our own extraction: tables read straight from the game's bundles (pathofexile-dat), in the
 * JSON shape its exporter writes: one object per row with "_index" and the requested columns;
 * foreign keys are row indexes into the target table.
 */

export type DatRow = Record<string, unknown> & { _index: number };
export type DatTables = Record<string, DatRow[]>;

/** The tables and columns the extractor asks for. Column names follow poe-tool-dev/dat-schema. */
export const EXTRACT_TABLES = [
  {
    name: "MonsterVarieties",
    columns: ["Id", "Name", "MonsterType", "DamageMultiplier", "LifeMultiplier", "AttackSpeed", "AttackCrit", "GrantedEffects", "MovementSpeed"],
  },
  { name: "MonsterTypes", columns: ["Id", "IsSummoned", "Armour", "Evasion", "EnergyShieldFromLife", "DamageSpread", "MonsterResistances"] },
  { name: "MonsterResistances", columns: ["Id", "Fire1", "Cold1", "Lightning1", "Chaos1"] },
  { name: "DisplayMinionMonsterType", columns: ["Id", "MonsterVarietiesKey"] },
  { name: "GrantedEffects", columns: ["Id"] },
  // ActorLevel: the level of the actor a skill creates (a minion's level) at each gem level.
  { name: "GrantedEffectsPerLevel", columns: ["GrantedEffect", "Level", "ActorLevel", "Cooldown"] },
] as const;

const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export interface ExtractedMinions {
  varieties: MonsterVariety[];
  /** display_minion_monster_type stat value -> variety id. */
  displayTypes: Record<number, string>;
  /** Skill id -> actor (minion) level per gem level, index 0 = gem level 1. 0 where unknown. */
  actorLevels: Record<string, number[]>;
  /** Skill id -> cooldown in seconds: one number when every level has the same, else per gem level. */
  cooldowns: Record<string, number | number[]>;
}

/**
 * Turn the monster tables into MonsterVariety records. Units: multipliers are stored as
 * percent (75 = 0.75), attack speed as milliseconds per attack, damage spread as percent.
 * `checkAgainstSeed` in the extract script compares a few against known values after each run.
 */
export function minionsFromTables(
  t: DatTables,
  opts: { onlyMinions?: boolean; actorLevelSkills?: (skillId: string) => boolean } = {},
): ExtractedMinions {
  const types = t.MonsterTypes ?? [];
  const resists = t.MonsterResistances ?? [];
  const effects = t.GrantedEffects ?? [];
  const varietiesRows = t.MonsterVarieties ?? [];

  const displayTypes: Record<number, string> = {};
  const minionRows = new Set<number>();
  for (const row of t.DisplayMinionMonsterType ?? []) {
    const v = varietiesRows[num(row.MonsterVarietiesKey, -1)];
    if (v) {
      displayTypes[num(row.Id)] = str(v.Id);
      minionRows.add(v._index);
    }
  }

  const varieties: MonsterVariety[] = [];
  for (const row of varietiesRows) {
    const type = types[num(row.MonsterType, -1)];
    if (opts.onlyMinions && !minionRows.has(row._index) && !type?.IsSummoned) continue;
    const res = type ? resists[num(type.MonsterResistances, -1)] : undefined;
    const skills = (Array.isArray(row.GrantedEffects) ? row.GrantedEffects : [])
      .map((i) => str(effects[num(i, -1)]?.Id))
      .filter(Boolean);
    varieties.push({
      id: str(row.Id),
      name: str(row.Name),
      lifeMultiplier: num(row.LifeMultiplier, 100) / 100,
      damageMultiplier: num(row.DamageMultiplier, 100) / 100,
      damageSpread: num(type?.DamageSpread, 20) / 100,
      attackTime: num(row.AttackSpeed, 1000) / 1000,
      critChance: num(row.AttackCrit, 5),
      resists: { fire: num(res?.Fire1), cold: num(res?.Cold1), lightning: num(res?.Lightning1), chaos: num(res?.Chaos1) },
      skills,
      source: "extracted",
    });
  }
  return { varieties, displayTypes, actorLevels: actorLevelsFromTable(t, opts.actorLevelSkills), cooldowns: cooldownsFromTable(t) };
}

/** Cooldowns (ms in the table) from GrantedEffectsPerLevel; monster and minion skills have no other source. */
export function cooldownsFromTable(t: DatTables): Record<string, number | number[]> {
  const effects = t.GrantedEffects ?? [];
  const per: Record<string, number[]> = {};
  for (const row of t.GrantedEffectsPerLevel ?? []) {
    const id = str(effects[num(row.GrantedEffect, -1)]?.Id);
    const level = num(row.Level);
    const ms = num(row.Cooldown);
    if (!id || level < 1 || ms <= 0) continue;
    const levels = (per[id] ??= []);
    while (levels.length < level) levels.push(0);
    levels[level - 1] = ms / 1000;
  }
  const out: Record<string, number | number[]> = {};
  for (const [id, levels] of Object.entries(per)) out[id] = levels.every((v) => v === levels[0]) ? levels[0]! : levels;
  return out;
}

/** Gem level -> actor level for each skill, from GrantedEffectsPerLevel. */
export function actorLevelsFromTable(t: DatTables, keep: (skillId: string) => boolean = () => true): Record<string, number[]> {
  const effects = t.GrantedEffects ?? [];
  const out: Record<string, number[]> = {};
  for (const row of t.GrantedEffectsPerLevel ?? []) {
    const id = str(effects[num(row.GrantedEffect, -1)]?.Id);
    const level = num(row.Level);
    const actor = num(row.ActorLevel);
    if (!id || level < 1 || actor <= 0 || !keep(id)) continue;
    const levels = (out[id] ??= []);
    while (levels.length < level) levels.push(0);
    levels[level - 1] = actor;
  }
  return out;
}

/** Compare extracted values with hand-checked ones; returns readable mismatches. */
export function checkAgainstSeed(extracted: MonsterVariety[], seed: (MonsterVariety & { gameId?: string })[]): string[] {
  const out: string[] = [];
  for (const s of seed) {
    const e = extracted.find((v) => v.id === s.gameId || v.name === s.name);
    if (!e) {
      out.push(`${s.name}: not found in extraction`);
      continue;
    }
    for (const key of ["lifeMultiplier", "damageMultiplier", "damageSpread", "attackTime", "critChance"] as const) {
      if (Math.abs(e[key] - s[key]) > 1e-6) out.push(`${s.name}: ${key} extracted ${e[key]}, expected ${s[key]}`);
    }
  }
  return out;
}

/** Candidate next patch versions after a known one, for probing the patch CDN. */
export function nextPatchCandidates(version: string, depth = 6): string[] {
  const parts = version.split(".").map((p) => parseInt(p, 10) || 0);
  while (parts.length < 4) parts.push(0);
  const out = new Set<string>();
  for (let i = 1; i <= depth; i++) out.add([parts[0], parts[1], parts[2], parts[3]! + i].join("."));
  for (let i = 1; i <= 3; i++) out.add([parts[0], parts[1], parts[2]! + i, 0].join("."), );
  for (let i = 1; i <= 3; i++) for (const last of [0, 1, 2]) out.add([parts[0], parts[1]! + i, 0, last].join("."));
  // 1.0 may restart numbering: 1.0.0.x / 4.0.0.x style.
  for (const major of [1, 4]) for (const last of [0, 1, 2, 3, 4, 5]) out.add([major, 0, 0, last].join("."));
  return [...out];
}

export function patchIndexUrl(version: string): string {
  return `https://patch-poe2.poecdn.com/${version}/Bundles2/_.index.bin`;
}
