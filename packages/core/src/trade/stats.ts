import type { ModSource, ParsedMod } from "../item/types.ts";
import type { StatsResponse } from "./types.ts";

export interface StatMatch {
  mod: ParsedMod;
  statId: string;
  statText: string;
  /** Value to filter on. Multi-number mods ("Adds 5 to 10") use the average, like the trade site. */
  value: number | undefined;
}

/** Trade stat groups we know how to map item tags to. */
const SOURCE_TO_GROUP: Record<ModSource, string[]> = {
  explicit: ["explicit"],
  implicit: ["implicit"],
  enchant: ["enchant"],
  rune: ["rune", "augment", "explicit"],
  fractured: ["fractured", "explicit"],
  desecrated: ["desecrated", "explicit"],
  crafted: ["crafted", "explicit"],
  unknown: ["explicit"],
};

const NUM = /[+-]?\d+(?:\.\d+)?/g;

/** "+87 to maximum Life" -> "+# to maximum Life". Keeps the sign so "+#" stats line up. */
export function toTemplate(text: string): string {
  return text
    .replace(/(^|[^\d])([+-]?)\d+(?:\.\d+)?/g, (_m, pre: string, sign: string) => `${pre}${sign}#`)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Index of trade stat texts, built once from /api/trade2/data/stats and reused.
 * Lookups are by normalised template text within a stat group (explicit, implicit, ...).
 */
export class StatIndex {
  private byGroup = new Map<string, Map<string, { id: string; text: string }[]>>();

  constructor(data: StatsResponse) {
    for (const group of data.result) {
      const map = new Map<string, { id: string; text: string }[]>();
      for (const e of group.entries) {
        // Some stat texts span lines ("...\n..."); match on the first line too.
        for (const t of new Set([e.text, e.text.split("\n")[0]!])) {
          // Live trade texts omit the leading "+" that copied item text has ("# to maximum Life"),
          // so index both forms. Without this every "+life"/"+resist" mod fails to match.
          for (const key of new Set([toTemplate(t), toTemplate(t.replace(/^[+-]/, ""))])) {
            const list = map.get(key) ?? [];
            list.push({ id: e.id, text: e.text });
            map.set(key, list);
          }
        }
      }
      this.byGroup.set(group.id, map);
    }
  }

  get size(): number {
    let n = 0;
    for (const m of this.byGroup.values()) n += m.size;
    return n;
  }

  private lookup(group: string, template: string, preferLocal: boolean) {
    const map = this.byGroup.get(group);
    if (!map) return undefined;
    if (preferLocal) {
      const local = map.get(`${template} (local)`);
      if (local?.[0]) return local[0];
    }
    return map.get(template)?.[0] ?? (preferLocal ? undefined : map.get(`${template} (local)`)?.[0]);
  }

  /**
   * Find the trade stat for one mod line. `localItem` is true for weapons/armour, where
   * flat damage/defence mods are "(Local)" stats on the trade site.
   */
  match(mod: ParsedMod, localItem = false): StatMatch | undefined {
    const groups = SOURCE_TO_GROUP[mod.source];
    const average = mod.values.length ? mod.values.reduce((a, b) => a + b, 0) / mod.values.length : undefined;
    const base = toTemplate(mod.text);
    const candidates: { template: string; value: number | undefined }[] = [{ template: base, value: average }];
    // Copied text carries a leading "+" ("+87 to maximum Life") that live trade texts drop.
    const unsigned = base.replace(/^[+-]/, "");
    if (unsigned !== base) candidates.push({ template: unsigned, value: average });

    // "-10% to Cold Resistance" is listed as "+#% to Cold Resistance" with a negative value.
    if (/^-/.test(mod.text)) candidates.push({ template: toTemplate(mod.text.replace(/^-/, "+")), value: average });
    // "#% reduced X" is the "#% increased X" stat with a negative value (and vice versa for "less"/"more").
    for (const [a, b] of [
      ["reduced", "increased"],
      ["less", "more"],
    ] as const) {
      if (new RegExp(`\\b${a}\\b`).test(mod.text)) {
        candidates.push({
          template: toTemplate(mod.text.replace(new RegExp(`\\b${a}\\b`), b)),
          value: average === undefined ? undefined : -average,
        });
      }
    }
    // Stats with no number in the text ("Cannot be Frozen") still match by text.
    for (const group of groups) {
      for (const c of candidates) {
        const hit = this.lookup(group, c.template, localItem);
        if (hit) {
          // Value sign must follow the original text for "+#" style stats.
          const value =
            c.value !== undefined && /^-/.test(mod.text) && c.template.startsWith("+#") ? -Math.abs(c.value) : c.value;
          return { mod, statId: hit.id, statText: hit.text, value };
        }
      }
    }
    return undefined;
  }
}
