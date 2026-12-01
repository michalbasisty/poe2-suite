/**
 * Modifiers: what a stat does once interpreted. Every number in a calculation comes from a
 * Modifier that remembers which game stat and which source (node, item, gem) it came from, so
 * every result can be broken down and checked.
 */

export type ModType = "BASE" | "INC" | "MORE" | "FLAG";

/** Who a modifier applies to. "minion" = the player's minions. */
export type ModTarget = "self" | "minion";

export interface Modifier {
  /** Engine stat name, e.g. "Damage", "FireDamage", "Speed", "CritChance", "PhysicalMin". */
  name: string;
  type: ModType;
  value: number;
  /** All must be present on the skill/hit for the modifier to count (e.g. ["Attack"]). */
  keywords: string[];
  /** A game condition (e.g. "if_enemy_hit_recently") that must be switched on in config. */
  condition?: string;
  target: ModTarget;
  /** The game stat id it came from. */
  stat: string;
  /** Where it came from: "tree:Heart of the Warrior", "item:Helmet", "gem:Brutality", ... */
  source: string;
}

export interface ModContext {
  keywords: ReadonlySet<string>;
  conditions: ReadonlySet<string>;
}

export interface Contribution {
  mod: Modifier;
  value: number;
}

export class ModStore {
  readonly mods: Modifier[] = [];

  add(...mods: Modifier[]): this {
    this.mods.push(...mods);
    return this;
  }

  private applies(m: Modifier, type: ModType, names: readonly string[], ctx: ModContext): boolean {
    if (m.type !== type || !names.includes(m.name)) return false;
    if (m.condition && !ctx.conditions.has(m.condition)) return false;
    return m.keywords.every((k) => ctx.keywords.has(k));
  }

  matching(type: ModType, names: readonly string[], ctx: ModContext): Modifier[] {
    return this.mods.filter((m) => this.applies(m, type, names, ctx));
  }

  /** Sum of BASE or INC values. */
  sum(type: "BASE" | "INC", names: readonly string[], ctx: ModContext): number {
    return this.matching(type, names, ctx).reduce((s, m) => s + m.value, 0);
  }

  /** Product of MORE modifiers as a factor (20 and -10 -> 1.2 * 0.9). */
  more(names: readonly string[], ctx: ModContext): number {
    return this.matching("MORE", names, ctx).reduce((p, m) => p * (1 + m.value / 100), 1);
  }

  flag(name: string, ctx: ModContext): boolean {
    return this.matching("FLAG", [name], ctx).some((m) => m.value !== 0);
  }

  /** Modifiers for minions, re-targeted at the minion itself. */
  forMinions(): Modifier[] {
    return this.mods.filter((m) => m.target === "minion").map((m) => ({ ...m, target: "self" as const }));
  }
}

export function context(keywords: Iterable<string>, conditions: Iterable<string> = []): ModContext {
  return { keywords: new Set(keywords), conditions: new Set(conditions) };
}
