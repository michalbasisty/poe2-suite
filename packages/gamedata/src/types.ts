/**
 * Normalised PoE 2 game data. Everything is keyed by the game's own ids and carries stats as
 * game stat ids with numbers, never as English text, so the engine never has to guess what a
 * line of text means.
 */

/** One stat on a mod, passive or skill: a game stat id with a value or a roll range. */
export interface StatValue {
  id: string;
  min: number;
  max: number;
}

export interface BaseItem {
  /** Metadata path, e.g. "Metadata/Items/Armours/BodyArmours/FourBodyStr1". */
  id: string;
  name: string;
  itemClass: string;
  tags: string[];
  /** Mod ids of the base's implicits. */
  implicits: string[];
  dropLevel: number;
  releaseState: string;
  requirements: { level: number; str: number; dex: number; int: number };
  /** Armour / evasion / energy_shield / ward ranges, weapon damage, attack time, crit, range. */
  properties: Record<string, { min: number; max: number } | number>;
  /** Skills the base grants (sceptres, some weapons). Gem ids. */
  grantsSkills: string[];
  width: number;
  height: number;
}

export type ModGeneration =
  | "prefix"
  | "suffix"
  | "unique"
  | "implicit"
  | "corrupted"
  | "enchantment"
  | "essence"
  | string;

export interface Mod {
  id: string;
  /** Affix name ("of the Brute"); empty for implicits and uniques. */
  name: string;
  domain: string;
  generation: ModGeneration;
  groups: string[];
  type: string;
  requiredLevel: number;
  stats: StatValue[];
  /** Tags with spawn weights; weight 0 means it can't roll there. */
  spawnWeights: { tag: string; weight: number }[];
  /** In-game text with [Keyword|Display] markup removed. For display only. */
  text: string;
  tags: string[];
}

/**
 * A rune or soul core: what it grants depends on the item class it is socketed into
 * (SoulCoreStats.StatCategory). `bonded` stats are the game's "Bonded:" extra, which applies
 * under a condition the data does not state (only 10 of 240 runes are socket-bound), so the
 * engine reports them instead of guessing.
 */
export interface RuneEffect {
  /** Stat id -> value. */
  stats: Record<string, number>;
  bonded: Record<string, number>;
}

export interface Rune {
  /** Metadata path of the rune's base item, e.g. "Metadata/Items/SoulCores/RuneFire". */
  id: string;
  name: string;
  /** Item class name -> effect when socketed into that class. */
  byClass: Record<string, RuneEffect>;
  /** The game's "All Equipment" fallback when no class-specific row matches. */
  any?: RuneEffect;
}

/** One essence's guaranteed modifier per item class. */
export interface EssenceEffect {
  modId: string;
  text: string;
}

/** An Omen: a consumable that changes the next use of one currency. */
export interface Omen {
  id: string;
  name: string;
  /** The game's own text, which names the currency it affects. */
  description: string;
}

export interface Essence {
  /** Metadata path of the essence currency item. */
  id: string;
  name: string;
  tier: number;
  perfect: boolean;
  /** The game's own use text for this essence. */
  description?: string;
  /** Rarities it applies to, read from that text (["Magic"] upgrades, ["Rare"] augments). */
  rarities: string[];
  /** Item class name -> the modifier it guarantees. */
  byClass: Record<string, EssenceEffect>;
}

/** A class's own payload for a tree node the whole tree shares. */
export interface PassiveVariant {
  name: string;
  stats: Record<string, number>;
  /** The node's kind as this class sees it: a notable can turn small, or the other way round. */
  kind?: PassiveNode["kind"];
  /** Skill granted to this class at this node, when the swap adds one. */
  grantedSkill?: string;
}

export interface PassiveNode {
  /** Node hash, the number the game and build codes use. */
  id: number;
  /** Internal string id, e.g. "lightning14". */
  key: string;
  name: string;
  kind: "normal" | "notable" | "keystone" | "jewel" | "ascendancyStart" | "classStart" | "mastery";
  ascendancy?: string;
  stats: Record<string, number>;
  /**
   * Per-class replacement of `name` and `stats` (Witch sees "Spell and Minion Damage" on the node
   * Sorceress sees as "Spell Damage"). The node's id, position and links never change, so paths and
   * saved builds stay valid; only the payload differs.
   */
  variants?: Record<string, PassiveVariant>;
  /** Per-ascendancy replacement, same shape (Abyssal Lich today). */
  ascendancyVariants?: Record<string, PassiveVariant>;
  /** Skill granted by the node, if any. */
  grantedSkill?: string;
  /** Attribute choice nodes (+5 Str / Dex / Int). */
  multipleChoice: boolean;
  multipleChoiceOption: boolean;
  weaponSetPoints: number;
  x: number;
  y: number;
  /** Neighbour node ids (both directions). */
  links: number[];
}

export interface PassiveTree {
  nodes: Map<number, PassiveNode>;
  /** Class start nodes. */
  roots: number[];
  /**
   * Jewel socket node ids in the game's PassiveJewelSlots order (our extraction only). GGG's
   * character JSON places jewels by index into this list; the order is the table's, not yet
   * checked against a real character.
   */
  jewelSlots?: number[];
}

/** A skill's stats at one level, after merging constant and per-level values. */
export interface SkillLevel {
  level: number;
  stats: Record<string, number>;
  costs: Record<string, number>;
  /** Attack damage as % of the weapon's base ("Attack Damage: 140% of base"). 100 when absent. */
  damageMultiplier: number;
  /** What the skill reserves while active, e.g. { spirit: 30 }. */
  reservations?: Record<string, number>;
  /** Text the game shows for the per-level stats, for display. */
  statText: Record<string, string>;
}

export interface SkillStatSet {
  id: string;
  label?: string;
  /** Base crit chance in percent, if the stat set has one. */
  critChance?: number;
  levels: Map<number, SkillLevel>;
}

export interface Skill {
  /** Granted effect id, e.g. "RaiseZombiePlayer". */
  id: string;
  name: string;
  description: string;
  support: boolean;
  /** Skill types: Attack, Spell, Minion, Projectile, ... */
  types: string[];
  /** Types the skill's minions have. */
  minionTypes: string[];
  /** Cast time in seconds, if it has one. */
  castTime?: number;
  statSets: SkillStatSet[];
}

export interface Gem {
  id: string;
  name: string;
  type: "active" | "support" | string;
  tags: string[];
  skills: string[];
  colour: string;
}

export interface CharacterClass {
  id: string;
  name: string;
  str: number;
  dex: number;
  int: number;
  life: number;
  mana: number;
  unarmed: { attackTime: number; minPhysical: number; maxPhysical: number; range: number };
}

/** Per-level monster numbers that every monster and minion is built from. */
export interface MonsterLevelStats {
  level: number;
  life: number;
  allyLife: number;
  physicalDamage: number;
  accuracy: number;
  armour: number;
  evasion: number;
}

/**
 * One minion type. Not in the RePoE export: comes from our own extraction of
 * MonsterVarieties (see the plan), or is entered by hand and checked in game.
 */
export interface MonsterVariety {
  id: string;
  name: string;
  /** Multipliers on the level table (1 = 100%). */
  lifeMultiplier: number;
  damageMultiplier: number;
  /** +/- spread around the base damage, 0.2 = 80%..120%. */
  damageSpread: number;
  /** Seconds per attack before speed mods. */
  attackTime: number;
  critChance: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  /** Skill ids the minion uses. */
  skills: string[];
  /** Where the numbers came from: "extracted", "manual", ... */
  source: string;
}

export interface UniqueItem {
  name: string;
  itemClass: string;
  /** Explicit mod ids, when known (extracted/uniques.json, matched from poe2db's mod lines). */
  mods: string[];
  /** Base item name, when known. */
  base?: string;
  /** Mod lines we couldn't turn into mod ids: enter by hand or show as not calculated. */
  unmatchedLines?: string[];
}
