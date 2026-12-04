/**
 * The planner's data bundle: a browser-sized slice of @poe2/gamedata, written by
 * scripts/bundle-data.ts into public/data/planner-data.json. Everything stays keyed by game ids
 * (node hashes, base ids, mod ids, skill ids) so a Build made here is the same Build the engine reads.
 */

export type NodeKind = "normal" | "notable" | "keystone" | "jewel" | "ascendancyStart" | "classStart" | "mastery";

export interface TreeNodeVariant {
  name: string;
  stats: Record<string, number>;
  /** Game text for this variant's stats. */
  lines: string[];
  /** The node's kind as this class reads it (a notable can turn small). */
  kind?: NodeKind;
  /** Skill granted to this class at this node. */
  grantedSkill?: string;
}

export interface TreeNode {
  id: number;
  name: string;
  kind: NodeKind;
  x: number;
  y: number;
  links: number[];
  /** Game text for the node's stats, from the stat descriptions. */
  lines: string[];
  stats: Record<string, number>;
  /**
   * Class-specific name and stats for this node. The id, position and links stay the same (Witch
   * shares the Intelligence start with Sorceress but sees "Spell and Minion Damage" there).
   */
  variants?: Record<string, TreeNodeVariant>;
  /** Ascendancy-specific name and stats, same shape. */
  ascendancyVariants?: Record<string, TreeNodeVariant>;
  /** Ascendancy key, e.g. "Witch3". */
  ascendancy?: string;
  grantedSkill?: string;
  /** "+5 to any Attribute" node: player picks Str, Dex or Int. */
  attribute?: boolean;
  /** Pick-one node (some ascendancy notables); its options are in `options`. */
  multipleChoice?: boolean;
  /** An option of a pick-one node: never drawn or pathed through. */
  choiceOption?: boolean;
  options?: number[];
  weaponSetPoints?: number;
  /** Root node name for class starts ("WITCH"). */
  classStart?: string;
}

export interface PlannerClass {
  name: string;
  str: number;
  dex: number;
  int: number;
  life: number;
  mana: number;
  /** Tree root node hash this class starts on. */
  start: number;
  ascendancies: { id: string; name: string; start: number }[];
}

export interface PlannerBase {
  id: string;
  name: string;
  itemClass: string;
  tags: string[];
  implicits: string[];
  req: { level: number; str: number; dex: number; int: number };
  props: Record<string, { min: number; max: number } | number>;
  grantsSkills: string[];
}

export interface PlannerMod {
  id: string;
  /** Affix name, "of the Brute". */
  name: string;
  domain: string;
  gen: string;
  group: string;
  text: string;
  level: number;
  stats: { id: string; min: number; max: number }[];
  /**
   * Spawn tags in game order; "!tag" means weight 0. The first tag the base has decides,
   * as in game, so ["!shield", "default"] rolls anywhere but shields.
   */
  spawn: string[];
}

export interface PlannerGem {
  id: string;
  name: string;
  skillId: string;
  support: boolean;
  tags: string[];
  colour: string;
}

/** A rune / soul core with what it gives in each item class, already written as display lines. */
export interface PlannerRune {
  id: string;
  name: string;
  byClass: Record<string, { lines: string[]; bonded: string[] }>;
  any?: { lines: string[]; bonded: string[] };
}

export interface PlannerSkill {
  id: string;
  name: string;
  types: string[];
  minion: boolean;
  maxLevel: number;
  description: string;
}

export interface PlannerData {
  version: string;
  /** "repoe" for the RePoE export, "extracted" once stream E's own extraction lands, "demo" for the built-in sample. */
  source: string;
  classes: PlannerClass[];
  tree: { nodes: TreeNode[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } };
  bases: PlannerBase[];
  mods: PlannerMod[];
  gems: PlannerGem[];
  runes: PlannerRune[];
  skills: Record<string, PlannerSkill>;
  uniques: { name: string; itemClass: string }[];
}

/** Attribute choice encoding for "+5 to any Attribute" nodes in Build.tree.choices. */
export const ATTRIBUTE_CHOICE = { str: 1, dex: 2, int: 3 } as const;
export type AttributeKey = keyof typeof ATTRIBUTE_CHOICE;
