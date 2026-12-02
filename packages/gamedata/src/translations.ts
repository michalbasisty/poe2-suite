import { stripMarkup } from "./repoe.ts";

/**
 * The game's own stat descriptions: how a stat id (or a group of ids) is shown as English.
 * We use them three ways: show stats as the game does, read item text back into stat ids
 * (instead of hand-written regexes), and tell from the wording whether a stat is "increased",
 * "more" or a flat "+X".
 */

export interface TranslationVariant {
  /** Per-id value conditions, e.g. [{min: 1}] = first stat positive. */
  condition: { min?: number; max?: number; negated?: boolean }[];
  /** Handlers per id, e.g. ["negate"], ["divide_by_one_hundred"]. */
  handlers: string[][];
  /** Per-id number format: "#" or "+#" (always show the sign). */
  formats: string[];
  /** Template with {0}, {1}; markup stripped. */
  text: string;
}

export interface StatTranslation {
  ids: string[];
  variants: TranslationVariant[];
  /** Trade site stat ids for this translation (explicit.stat_123...). */
  tradeIds: string[];
}

/** How a stat's wording says it combines. */
export type WordingKind = "increased" | "more" | "flat" | "chance" | "flag" | "other";

const HANDLERS: Record<string, (v: number) => number> = {
  negate: (v) => -v,
  divide_by_one_hundred: (v) => v / 100,
  divide_by_ten_1dp: (v) => v / 10,
  divide_by_ten_0dp: (v) => Math.round(v / 10),
  divide_by_one_thousand: (v) => v / 1000,
  milliseconds_to_seconds: (v) => v / 1000,
  milliseconds_to_seconds_2dp: (v) => v / 1000,
  milliseconds_to_seconds_0dp: (v) => Math.round(v / 1000),
  per_minute_to_per_second: (v) => v / 60,
  per_minute_to_per_second_1dp: (v) => v / 60,
  per_minute_to_per_second_2dp: (v) => v / 60,
  negate_and_double: (v) => -2 * v,
  double: (v) => 2 * v,
  divide_by_two_0dp: (v) => Math.round(v / 2),
  times_twenty: (v) => 20 * v,
  multiply_by_four: (v) => 4 * v,
  "60%_of_value": (v) => 0.6 * v,
  "30%_of_value": (v) => 0.3 * v,
};

export function normaliseTranslations(raw: any[]): StatTranslation[] {
  return raw.map((e) => ({
    ids: e.ids ?? [],
    variants: (e.English ?? []).map((v: any) => ({
      condition: v.condition ?? [],
      handlers: v.index_handlers ?? [],
      formats: v.format ?? [],
      text: stripMarkup(String(v.string ?? "")),
    })),
    tradeIds: (e.trade_stats ?? []).map((t: any) => String(t.id)),
  }));
}

function matches(cond: TranslationVariant["condition"][number] | undefined, v: number): boolean {
  if (!cond) return true;
  if (cond.min !== undefined && v < cond.min) return false;
  if (cond.max !== undefined && v > cond.max) return false;
  return true;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export class Translations {
  private byId = new Map<string, StatTranslation>();
  /** Every translation in file order (stat_descriptions first), for reading text back to stats. */
  readonly list: readonly StatTranslation[];

  constructor(list: StatTranslation[]) {
    this.list = list;
    // Earlier files win: pass stat_descriptions first, then the more specific ones.
    for (const t of list) for (const id of t.ids) if (!this.byId.has(id)) this.byId.set(id, t);
  }

  get(id: string): StatTranslation | undefined {
    return this.byId.get(id);
  }

  get size(): number {
    return this.byId.size;
  }

  /** English line(s) for a set of stats, as the game would show them. */
  describe(stats: Record<string, number>): string[] {
    const lines: string[] = [];
    const done = new Set<string>();
    for (const id of Object.keys(stats)) {
      if (done.has(id)) continue;
      const t = this.byId.get(id);
      if (!t) {
        lines.push(`${id} ${stats[id]}`);
        done.add(id);
        continue;
      }
      t.ids.forEach((i) => done.add(i));
      const values = t.ids.map((i) => stats[i] ?? 0);
      const variant = t.variants.find((v) => values.every((val, i) => matches(v.condition[i], val)));
      if (!variant || !variant.text) continue; // the game hides this stat at these values
      const shown = values.map((val, i) => (variant.handlers[i] ?? []).reduce((acc, h) => (HANDLERS[h] ? HANDLERS[h]!(acc) : acc), val));
      lines.push(
        variant.text.replace(/\{(\d+)(?::([^}]*))?\}/g, (_, i, spec?: string) => {
          const v = shown[Number(i)] ?? 0;
          const plus = spec?.includes("+") || variant.formats[Number(i)]?.startsWith("+");
          return (plus && v >= 0 ? "+" : "") + fmt(v);
        }),
      );
    }
    return lines;
  }

  /**
   * The value the game shows for one stat, after its unit handlers (e.g. permyriad stats shown
   * as percent). The engine uses this so units come from the game, not guesses.
   */
  displayValue(id: string, value: number): number {
    const t = this.byId.get(id);
    if (!t) return value;
    const idx = t.ids.indexOf(id);
    const variant = t.variants.find((v) => matches(v.condition[idx], value)) ?? t.variants[0];
    const handlers = (variant?.handlers[idx] ?? []).filter((h) => h !== "negate");
    return handlers.reduce((acc, h) => (HANDLERS[h] ? HANDLERS[h]!(acc) : acc), value);
  }

  /** What the positive wording of a stat says about how it stacks. */
  wording(id: string): WordingKind | undefined {
    const t = this.byId.get(id);
    if (!t) return undefined;
    const idx = t.ids.indexOf(id);
    // Pick the wording the game uses for a typical positive value (10), not edge cases like 1.
    const probe = t.ids.map((_, i) => (i === idx ? 10 : 0));
    const positive =
      t.variants.find((v) => probe.every((val, i) => matches(v.condition[i], val))) ?? t.variants[0];
    const text = positive?.text.toLowerCase() ?? "";
    if (!text) return "other";
    if (/\b(increased|reduced)\b/.test(text)) return "increased";
    if (/\b(more|less)\b/.test(text)) return "more";
    if (/chance/.test(text) && /%/.test(text)) return "chance";
    if (/^\+?\{0\}|adds \{0\}|\+\{0\}/.test(text)) return "flat";
    if (!/\{\d/.test(text)) return "flag";
    return "other";
  }
}
