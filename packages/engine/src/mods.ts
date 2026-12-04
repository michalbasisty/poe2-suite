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
  /**
   * "per N <thing>" scaling: the value counts once per whole N of ctx.values[stat]
   * ("+1% block per 50 Strength" -> { stat: "Str", div: 50 }). Without a value it counts 0 times.
   */
  per?: { stat: string; div: number };
}

export interface ModContext {
  keywords: ReadonlySet<string>;
  conditions: ReadonlySet<string>;
  /** Numbers that "per" modifiers scale with: Str, Dex, Int, Level, charges and counters. */
  values?: ReadonlyMap<string, number>;
}

/** A modifier's value after "per N <thing>" scaling. */
export function modValue(m: Modifier, ctx: ModContext): number {
  if (!m.per) return m.value;
  const n = ctx.values?.get(m.per.stat) ?? 0;
  return m.value * Math.floor(n / (m.per.div || 1));
}

export interface Contribution {
  mod: Modifier;
  value: number;
}

/**
 * The modifier names a calculation actually asked for. `calcBuild` clears it at the start and, at the
 * end, reports every interpreted stat whose modifiers were never read — the ones that would otherwise
 * do nothing and say nothing.
 */
export const modReads = new Set<string>();

/** The modifiers that actually matched: same purpose as `modReads`, one step finer — a stat can be
 *  read and still apply nowhere, because its condition is off or its keywords do not fit the skill. */
export const modApplied = new Set<string>();

/** A stable key for one modifier, since stores copy modifiers when they resolve "per" values. */
export function modKey(m: Modifier): string {
  return `${m.stat}|${m.name}|${m.type}|${m.value}|${m.condition ?? ""}|${m.keywords.join("+")}`;
}

/** Start a calculation: forget what the previous one read. */
export function resetModReads(): void {
  modReads.clear();
  modApplied.clear();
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
    // Every read is recorded, so a calculation can report the modifiers nobody asked for afterwards:
    // that is how a stat that is interpreted but never applied stops being silently ignored.
    for (const n of names) modReads.add(n);
    const hits = this.mods.filter((m) => this.applies(m, type, names, ctx));
    for (const m of hits) modApplied.add(modKey(m));
    return hits;
  }

  /** Sum of BASE or INC values. */
  sum(type: "BASE" | "INC", names: readonly string[], ctx: ModContext): number {
    return this.matching(type, names, ctx).reduce((s, m) => s + modValue(m, ctx), 0);
  }

  /** Product of MORE modifiers as a factor (20 and -10 -> 1.2 * 0.9). */
  more(names: readonly string[], ctx: ModContext): number {
    return this.matching("MORE", names, ctx).reduce((p, m) => p * (1 + modValue(m, ctx) / 100), 1);
  }

  flag(name: string, ctx: ModContext): boolean {
    return this.matching("FLAG", [name], ctx).some((m) => modValue(m, ctx) !== 0);
  }

  /**
   * A copy where every "per N <thing>" modifier is replaced by its value for these numbers, so code
   * that builds its own context (the hit pipeline) sees "+1% per 10 Str" as a plain number.
   */
  resolved(values: ReadonlyMap<string, number>): ModStore {
    const ctx = { keywords: new Set<string>(), conditions: new Set<string>(), values };
    return new ModStore().add(...this.mods.map((m) => (m.per ? { ...m, value: modValue(m, ctx), per: undefined } : m)));
  }

  /** Modifiers for minions, re-targeted at the minion itself. */
  forMinions(): Modifier[] {
    return this.mods.filter((m) => m.target === "minion").map((m) => ({ ...m, target: "self" as const }));
  }
}

export function context(keywords: Iterable<string>, conditions: Iterable<string> = [], values?: ReadonlyMap<string, number>): ModContext {
  return { keywords: new Set(keywords), conditions: new Set(conditions), values };
}
