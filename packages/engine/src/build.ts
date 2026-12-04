/**
 * The build model: the one shape every part of the planner agrees on.
 *   - Import (PoB code, GGG character, item text) produces a Build.
 *   - The engine takes a Build and returns a BuildResult.
 *   - The UI edits a Build and shows a BuildResult.
 * Everything is game ids (node hashes, base item ids, mod ids, skill ids), never display text.
 * Change this file only with a note in docs/workstreams.md, because every stream depends on it.
 */

export const BUILD_FORMAT_VERSION = 1;

export type ItemSlot =
  | "Weapon 1" | "Offhand 1" | "Weapon 2" | "Offhand 2"
  | "Helmet" | "Body Armour" | "Gloves" | "Boots" | "Amulet" | "Ring 1" | "Ring 2" | "Belt"
  | "Flask 1" | "Flask 2" | "Charm 1" | "Charm 2" | "Charm 3"
  | `Jewel ${number}`;

export interface BuildItem {
  /** Base item id (Metadata/Items/...). */
  baseId: string;
  rarity: "Normal" | "Magic" | "Rare" | "Unique";
  name?: string;
  /** For uniques: unique name, so mods can be looked up when the source has them. */
  uniqueName?: string;
  itemLevel?: number;
  quality?: number;
  corrupted?: boolean;
  /** Mods by id with their rolled values (one per stat, in the mod's stat order). */
  mods: { id: string; values?: number[]; kind?: "implicit" | "explicit" | "rune" | "enchant" | "desecrated" | "fractured" | "crafted" }[];
  /** Raw stat ids for anything we could not map to a mod id (imports from text). */
  extraStats?: Record<string, number>;
  /** Socketed runes / soul cores, by base id. */
  socketed?: string[];
}

export interface BuildGem {
  /** Granted effect id of the active skill, or of the support. */
  skillId: string;
  level: number;
  quality?: number;
  enabled?: boolean;
}

export interface BuildSkillGroup {
  label?: string;
  active: BuildGem;
  supports: BuildGem[];
  /** For minion skills: override how many are alive. */
  minionCount?: number;
  /** For minion skills: override the minion level (default: the game's level for the gem level). */
  minionLevel?: number;
  /** Skill granted by an item or node instead of a gem. */
  source?: "gem" | "item" | "tree";
  includeInTotal?: boolean;
  /** How many times this skill is used in one rotation cycle (default 1; 0 leaves it out). */
  usesPerCycle?: number;
}

export interface BuildConfig {
  /** Game conditions switched on, by the names the stat interpreter produces. */
  conditions: string[];
  enemy: { level: number; resists: Partial<Record<"Physical" | "Fire" | "Cold" | "Lightning" | "Chaos", number>>; evasion: number; armour: number; isBoss?: boolean };
  /** Charges, stacks, buffs: name -> count. */
  counters: Record<string, number>;
}

export interface Build {
  formatVersion: typeof BUILD_FORMAT_VERSION;
  /** Game data version the build was made on. */
  gameVersion: string;
  name: string;
  className: string;
  ascendancy?: string;
  level: number;
  tree: {
    /** Allocated node hashes, including ascendancy nodes. */
    nodes: number[];
    /** Attribute choice nodes: node hash -> chosen option hash. */
    choices?: Record<number, number>;
    /** Weapon set specific allocations. */
    weaponSet1?: number[];
    weaponSet2?: number[];
    /** Jewel socket hash -> slot name in items. */
    jewels?: Record<number, string>;
  };
  items: Partial<Record<ItemSlot, BuildItem>>;
  skills: BuildSkillGroup[];
  /** Index into skills of the main skill. */
  mainSkill: number;
  config: BuildConfig;
}

export interface StatLine {
  value: number;
  /**
   * Where it came from, for breakdown views. `kind` says how a part combines (for "more" the value
   * is in percent); parts without a kind are shown as listed. `text` is the game text of the source line.
   */
  parts?: { source: string; value: number; kind?: "base" | "flat" | "inc" | "more" | "override" | "conversion"; text?: string }[];
  /** Short label and how the parts combine, e.g. "(base + flat) x (1 + inc) x more". Optional, for the UI. */
  label?: string;
  formula?: string;
}

/** One skill a minion uses. Fields past the first line are optional so the engine can fill them over time. */
export interface MinionSkillDetail {
  name: string; dps: number; totalDps: number; averageHit: number; critChance: number; critMultiplier: number; speed: number;
  hitChance?: number;
  /** Damage per hit by type, after all modifiers. */
  damage?: Partial<Record<"Physical" | "Fire" | "Cold" | "Lightning" | "Chaos", { min: number; max: number }>>;
  /** Ailment DPS (ignite, bleed, poison) from this skill, one minion. */
  ailments?: { name: string; dps: number }[];
  /** "command", "empowered", ... */
  kind?: string;
  /** How this number was derived, when it is not fully verified. */
  note?: string;
}

/** One minion type of a minion skill. */
export interface MinionDetail {
  id: string;
  name: string;
  count: number;
  level: number;
  life: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  energyShield?: number;
  armour?: number;
  evasion?: number;
  maxResists?: { fire: number; cold: number; lightning: number; chaos: number };
  block?: number;
  movementSpeed?: number;
  accuracy?: number;
  skills: MinionSkillDetail[];
  /** Player modifiers that reached this minion (tree, items, gems, supports), as game text, and whether the engine used them. */
  modifiers?: { source: string; text: string; applied: boolean }[];
  /** Where the minion's base numbers came from: "extracted", "manual". */
  dataSource?: string;
}

export interface DefenceResult {
  life: number;
  mana: number;
  energyShield: number;
  spirit: number;
  /** Runic Ward pool. Its absorption order is not modelled yet; the number is reported, not applied. */
  ward?: number;
  armour: number;
  evasion: number;
  deflection?: number;
  block: number;
  /** The cap `block` is clamped to (75% plus "additional maximum block"). */
  maxBlock?: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  maxResists: { fire: number; cold: number; lightning: number; chaos: number };
  attributes: { str: number; dex: number; int: number };
  movementSpeed: number;
  /** Resists before the max-resist cap, to show overcap. */
  uncappedResists?: { fire: number; cold: number; lightning: number; chaos: number };
  /** Spirit reserved by persistent skills (spirit is the total). */
  spiritReserved?: number;
  accuracy?: number;
  /** Against a monster of the configured enemy level. Chances in percent. */
  mitigation?: {
    evadeChance: number;
    deflectChance: number;
    /** Share of a deflected hit's damage prevented. */
    deflectPrevented: number;
    blockChance: number;
    /** Additional physical damage reduction, not from armour. */
    physicalReduction: number;
    /** Share of armour that also applies to each element's hits, in percent. */
    armourVsElemental?: { fire: number; cold: number; lightning: number };
    /** Share of damage taken from mana before life, in percent. */
    manaBeforeLife?: number;
    /** Armour's physical damage reduction against hits of these sizes. */
    armourVsHits: { hit: number; reduction: number }[];
  };
  /** Per second. */
  recovery?: { lifeRegen: number; manaRegen: number; energyShieldRecharge: number };
  /** Where each number comes from: life, mana, energyShield, armour, evasion, ... */
  breakdown?: Record<string, StatLine>;
}

export interface SkillResult {
  group: number;
  name: string;
  /** Hit DPS of one use / one minion (see minions for minion skills). */
  hitDps: number;
  dotDps: number;
  /** How long the skill's damage over time lasts after a hit, in seconds (its longest ailment). */
  dotDuration?: number;
  totalDps: number;
  averageHit: number;
  critChance: number;
  critMultiplier: number;
  speed: number;
  hitChance: number;
  /** Per minion type, for minion skills. */
  minions?: MinionDetail[];
  /** For minion skills: the limit the game data states. */
  minionLimit?: number;
}

export interface BuildResult {
  gameVersion: string;
  defence: DefenceResult;
  skills: SkillResult[];
  main?: SkillResult;
  /** Sum over skills with includeInTotal. */
  totalDps: number;
  /** Conditions the build's stats mention, for config switches. */
  conditionsAvailable: string[];
  /** Stats in the build the engine doesn't calculate yet, with their game text. */
  notCalculated: { source: string; stat: string; text: string }[];
  /** Tree problems: orphaned or unknown nodes. */
  treeIssues: { orphans: number[]; missing: number[] };
  warnings: string[];
  /**
   * Breakdowns for numbers outside the defence block, keyed by the number's path in this result:
   * "totalDps", "skills.0.hitDps", "skills.0.minions.1.life", "skills.0.minions.1.skills.0.dps".
   * Defence numbers use DefenceResult.breakdown.
   */
  breakdowns?: Record<string, StatLine>;
  /** Paths (as above, or "defence.life") of numbers resting on formulas not checked in game yet. */
  unverified?: string[];
}

export function emptyBuild(gameVersion: string, className: string): Build {
  return {
    formatVersion: BUILD_FORMAT_VERSION,
    gameVersion,
    name: "New build",
    className,
    level: 1,
    tree: { nodes: [] },
    items: {},
    skills: [],
    mainSkill: 0,
    config: { conditions: [], enemy: { level: 83, resists: {}, evasion: 0, armour: 0 }, counters: {} },
  };
}
