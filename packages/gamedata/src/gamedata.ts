import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  normaliseBaseItems,
  normaliseCharacters,
  normaliseGems,
  normaliseMods,
  normaliseMonsterLevels,
  normaliseSkills,
  normaliseTree,
  normaliseUniques,
} from "./repoe.ts";
import { normaliseTranslations, Translations } from "./translations.ts";
import type {
  BaseItem,
  CharacterClass,
  Essence,
  Gem,
  Mod,
  MonsterLevelStats,
  MonsterVariety,
  Omen,
  PassiveTree,
  Rune,
  Skill,
  UniqueItem,
} from "./types.ts";

/** The RePoE files we use, relative to the export root. */
export const REPOE_FILES = {
  baseItems: "base_items.min.json",
  mods: "mods.min.json",
  skills: "skills.min.json",
  gems: "skill_gems.min.json",
  characters: "characters.min.json",
  monsterLevels: "default_monster_stats.min.json",
  uniques: "uniques.min.json",
  tree: "passive_skill_trees/Default.min.json",
} as const;

export const EXTRACTED_MINIONS_FILE = "extracted/minions.json";
export const EXTRACTED_UNIQUES_FILE = "extracted/uniques.json";
export const RUNES_FILE = "runes.min.json";
export const ESSENCES_FILE = "essences.min.json";
export const GAME_CONSTANTS_FILE = "game_constants.min.json";
export const OMENS_FILE = "omens.min.json";

/** Stat description files, most general first. */
export const REPOE_TRANSLATION_FILES = [
  "stat_translations/stat_descriptions.min.json",
  "stat_translations/passive_skill_stat_descriptions.min.json",
  "stat_translations/skill_stat_descriptions.min.json",
  "stat_translations/gem_stat_descriptions.min.json",
  "stat_translations/monster_stat_descriptions.min.json",
] as const;

export interface RawGameData {
  version: string;
  baseItems: Record<string, unknown>;
  mods: Record<string, unknown>;
  skills: Record<string, unknown>;
  gems: Record<string, unknown>;
  characters: unknown[];
  monsterLevels: Record<string, unknown>;
  uniques: Record<string, unknown>;
  tree: unknown;
/** Stat description files, most general first. */
  translations?: unknown[][];
  /** Minion types: from our extraction (monster_varieties.json) or seeded by hand. */
  monsterVarieties?: MonsterVariety[];
  /** display_minion_monster_type stat value -> variety id, from our extraction. */
  displayMinionTypes?: Record<number, string>;
  /** Skill id -> actor (minion) level per gem level, from the game's GrantedEffectsPerLevel. */
  actorLevels?: Record<string, number[]>;
  /** Skill id -> cooldown in seconds (one value, or per gem level), from GrantedEffectsPerLevel. */
  cooldowns?: Record<string, number | number[]>;
  /** Summoning skill id -> monster variety ids, from our extraction. */
  skillMinions?: Record<string, string[]>;
  /** Gem level -> minion level (MinionGemLevelScaling), from our extraction. */
  minionLevels?: Record<number, number>;
  /** Stats every player minion has (PlayerMinionIntrinsicStats), from our extraction. */
  minionIntrinsicStats?: Record<string, number>;
  /** Unique mods by item name (extracted/uniques.json). */
  uniqueMods?: { name: string; base: string; mods: string[]; unmatched: string[] }[];
  /** Runes and soul cores by base item id (runes.min.json). */
  runes?: Record<string, Rune>;
  /** Essences by base item id, with the modifier each guarantees per item class (essences.min.json). */
  essences?: Record<string, Essence>;
  /** Game constants the engine needs (GameConstants table), already divided by their divisor. */
  constants?: Record<string, number>;
  /** Omens by base item id, with the game text naming the currency they change. */
  omens?: Record<string, Omen>;
}

/** All game data the engine needs, indexed for lookups. */
export class GameData {
  readonly version: string;
  readonly baseItems = new Map<string, BaseItem>();
  readonly baseItemsByName = new Map<string, BaseItem>();
  readonly mods = new Map<string, Mod>();
  readonly skills = new Map<string, Skill>();
  readonly gems = new Map<string, Gem>();
  readonly gemsByName = new Map<string, Gem>();
  readonly classes = new Map<string, CharacterClass>();
  readonly monsterLevels = new Map<number, MonsterLevelStats>();
  readonly monsterVarieties = new Map<string, MonsterVariety>();
  readonly displayMinionTypes = new Map<number, string>();
  readonly actorLevels = new Map<string, number[]>();
  readonly cooldowns = new Map<string, number | number[]>();
  readonly skillMinions = new Map<string, string[]>();
  readonly minionLevels = new Map<number, number>();
  readonly minionIntrinsicStats: Record<string, number>;
  /** Runes and soul cores by base item id (what they grant depends on the item class). */
  readonly runes = new Map<string, Rune>();
  /** Essences by base item id, with the modifier each guarantees per item class. */
  readonly essences = new Map<string, Essence>();
  /** Engine numbers the game ships as data (ailment magnitudes, deflect share, max evade...). */
  readonly constants = new Map<string, number>();
  /** Omens by base item id. */
  readonly omens = new Map<string, Omen>();
  readonly uniques: UniqueItem[];
  readonly tree: PassiveTree;
  readonly translations: Translations;

  constructor(raw: RawGameData) {
    this.version = raw.version;
    for (const b of normaliseBaseItems(raw.baseItems as never)) {
      this.baseItems.set(b.id, b);
      // Prefer released bases when names repeat.
      const prev = this.baseItemsByName.get(b.name);
      if (!prev || (prev.releaseState !== "released" && b.releaseState === "released")) this.baseItemsByName.set(b.name, b);
    }
    for (const m of normaliseMods(raw.mods as never)) this.mods.set(m.id, m);
    for (const s of normaliseSkills(raw.skills as never)) this.skills.set(s.id, s);
    for (const g of normaliseGems(raw.gems as never)) {
      this.gems.set(g.id, g);
      if (!this.gemsByName.has(g.name)) this.gemsByName.set(g.name, g);
    }
    for (const c of normaliseCharacters(raw.characters as never)) this.classes.set(c.name, c);
    for (const l of normaliseMonsterLevels(raw.monsterLevels as never)) this.monsterLevels.set(l.level, l);
    for (const v of raw.monsterVarieties ?? []) this.monsterVarieties.set(v.id, v);
    for (const [k, v] of Object.entries(raw.displayMinionTypes ?? {})) this.displayMinionTypes.set(Number(k), v);
    for (const [k, v] of Object.entries(raw.actorLevels ?? {})) this.actorLevels.set(k, v);
    for (const [k, v] of Object.entries(raw.cooldowns ?? {})) this.cooldowns.set(k, v);
    for (const [k, v] of Object.entries(raw.skillMinions ?? {})) this.skillMinions.set(k, v);
    for (const [k, v] of Object.entries(raw.minionLevels ?? {})) this.minionLevels.set(Number(k), v);
    this.minionIntrinsicStats = raw.minionIntrinsicStats ?? {};
    for (const [id, rune] of Object.entries(raw.runes ?? {})) this.runes.set(id, rune);
    for (const [id, essence] of Object.entries(raw.essences ?? {})) this.essences.set(id, essence);
    for (const [id, value] of Object.entries(raw.constants ?? {})) this.constants.set(id, value);
    for (const [id, omen] of Object.entries(raw.omens ?? {})) this.omens.set(id, omen);
    this.uniques = normaliseUniques(raw.uniques as never);
    const modsByName = new Map((raw.uniqueMods ?? []).map((u) => [u.name, u]));
    for (const u of this.uniques) {
      const found = modsByName.get(u.name);
      if (!found) continue;
      u.mods = found.mods.filter((id) => this.mods.has(id));
      u.base = found.base;
      if (found.unmatched.length) u.unmatchedLines = found.unmatched;
      modsByName.delete(u.name);
    }
    // Uniques the stash layout doesn't list (new or renamed) still get an entry.
    for (const u of modsByName.values())
      this.uniques.push({ name: u.name, itemClass: this.baseItemsByName.get(u.base)?.itemClass ?? "", base: u.base, mods: u.mods.filter((id) => this.mods.has(id)), ...(u.unmatched.length ? { unmatchedLines: u.unmatched } : {}) });
    this.tree = normaliseTree(raw.tree);
    this.translations = new Translations((raw.translations ?? []).flatMap((f) => normaliseTranslations(f as never[])));
  }

  /** Read a RePoE export folder (see scripts/fetch.ts). */
  static fromDir(
    dir: string,
    extra: Pick<RawGameData, "monsterVarieties" | "displayMinionTypes" | "skillMinions" | "minionLevels" | "minionIntrinsicStats" | "uniqueMods" | "actorLevels" | "cooldowns" | "runes" | "essences" | "constants" | "omens"> = {},
  ): GameData {
    const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
    // Written by scripts/extract.ts from the game's own files.
    const minions = existsSync(join(dir, EXTRACTED_MINIONS_FILE)) ? read(EXTRACTED_MINIONS_FILE) : undefined;
    const uniqueMods = existsSync(join(dir, EXTRACTED_UNIQUES_FILE)) ? read(EXTRACTED_UNIQUES_FILE).items : undefined;
    const runes = existsSync(join(dir, RUNES_FILE)) ? read(RUNES_FILE) : undefined;
    const essences = existsSync(join(dir, ESSENCES_FILE)) ? read(ESSENCES_FILE) : undefined;
    const constants = existsSync(join(dir, GAME_CONSTANTS_FILE)) ? read(GAME_CONSTANTS_FILE) : undefined;
    const omens = existsSync(join(dir, OMENS_FILE)) ? read(OMENS_FILE) : undefined;
    const versionFile = join(dir, "VERSION");
    return new GameData({
      version: existsSync(versionFile) ? readFileSync(versionFile, "utf8").trim() : "unknown",
      baseItems: read(REPOE_FILES.baseItems),
      mods: read(REPOE_FILES.mods),
      skills: read(REPOE_FILES.skills),
      gems: read(REPOE_FILES.gems),
      characters: read(REPOE_FILES.characters),
      monsterLevels: read(REPOE_FILES.monsterLevels),
      uniques: read(REPOE_FILES.uniques),
      tree: read(REPOE_FILES.tree),
      translations: REPOE_TRANSLATION_FILES.filter((f) => existsSync(join(dir, f))).map(read),
      monsterVarieties: minions?.varieties,
      displayMinionTypes: minions?.displayTypes,
      actorLevels: minions?.actorLevels,
      cooldowns: minions?.cooldowns,
      skillMinions: minions?.skillMinions,
      minionLevels: minions?.minionLevels,
      minionIntrinsicStats: minions?.intrinsicStats,
      uniqueMods,
      runes,
      essences,
      constants,
      omens,
      ...extra,
    });
  }

  /**
   * The minion types a skill summons, through its display_minion_monster_type stat and the
   * game's DisplayMinionMonsterType table.
   */
  minionsForSkill(skillId: string): MonsterVariety[] {
    const skill = this.skills.get(skillId);
    const out: MonsterVariety[] = [];
    // Our extraction links skills to minions directly (the display type table is empty in PoE 2).
    for (const id of this.skillMinions.get(skillId) ?? []) {
      const v = this.monsterVarieties.get(id);
      if (v && !out.includes(v)) out.push(v);
    }
    if (out.length) return out;
    for (const set of skill?.statSets ?? []) {
      const first = set.levels.values().next().value;
      const type = first?.stats.display_minion_monster_type;
      const id = type !== undefined ? this.displayMinionTypes.get(type) : undefined;
      const v = id ? this.monsterVarieties.get(id) : undefined;
      if (v && !out.includes(v)) out.push(v);
    }
    return out;
  }

  /**
   * The level of the minions a skill summons at a gem level, as the game states it
   * (GrantedEffectsPerLevel.ActorLevel). Undefined until the extraction has run.
   * Gem levels above the table use the last known value. Falls back to MinionGemLevelScaling.
   */
  minionLevelFor(skillId: string, gemLevel: number): number | undefined {
    const levels = this.actorLevels.get(skillId);
    const v = levels?.length ? levels[Math.min(gemLevel, levels.length) - 1] : undefined;
    return v ? Math.floor(v) : this.minionLevel(gemLevel);
  }

  /** A skill's cooldown in seconds at a level, from the extracted game table. */
  cooldown(skillId: string, level = 1): number | undefined {
    const c = this.cooldowns.get(skillId);
    if (c === undefined) return undefined;
    if (typeof c === "number") return c;
    return c[Math.min(Math.max(level, 1), c.length) - 1] || undefined;
  }

  /**
   * Minion level for a minion skill gem's level, from the game's MinionGemLevelScaling table.
   * Undefined when the data has no table (RePoE export) or the level is out of range.
   */
  minionLevel(gemLevel: number): number | undefined {
    if (this.minionLevels.has(gemLevel)) return this.minionLevels.get(gemLevel);
    const levels = [...this.minionLevels.keys()].sort((a, b) => a - b);
    if (!levels.length) return undefined;
    const top = levels[levels.length - 1]!;
    return gemLevel > top ? this.minionLevels.get(top) : undefined;
  }

  monsterLevel(level: number): MonsterLevelStats {
    const exact = this.monsterLevels.get(level);
    if (exact) return exact;
    const levels = [...this.monsterLevels.keys()].sort((a, b) => a - b);
    const clamped = Math.min(Math.max(level, levels[0] ?? 1), levels[levels.length - 1] ?? 1);
    const found = this.monsterLevels.get(clamped);
    if (!found) throw new Error("No monster level data loaded");
    return found;
  }

  /** Every stat id used anywhere in the tree, mods and skills, with how often it appears. */
  allStatIds(): Map<string, number> {
    const counts = new Map<string, number>();
    const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const n of this.tree.nodes.values()) {
      Object.keys(n.stats).forEach(add);
      // Class and ascendancy swaps carry stats of their own; a patch that only changes one of those
      // must still show up here (the coverage and diff reports both read this).
      for (const v of Object.values(n.variants ?? {})) Object.keys(v.stats).forEach(add);
      for (const v of Object.values(n.ascendancyVariants ?? {})) Object.keys(v.stats).forEach(add);
    }
    for (const m of this.mods.values()) m.stats.forEach((s) => add(s.id));
    for (const s of this.skills.values()) {
      for (const set of s.statSets) {
        const first = set.levels.values().next().value;
        if (first) Object.keys(first.stats).forEach(add);
      }
    }
    return counts;
  }
}
