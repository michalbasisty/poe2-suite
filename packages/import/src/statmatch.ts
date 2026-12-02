import { stripMarkup, type StatTranslation, type TranslationVariant } from "@poe2/gamedata";

/**
 * Reads item text back into game stat ids, using the game's own stat descriptions instead of
 * hand-written regexes. Every description variant ("{0}% increased Armour", "{0}% reduced
 * Armour") becomes a pattern; a line can match several translations (local and global stats
 * share wording), so the caller gets every reading and picks one with the mod table.
 */

/** One way to read a line: a translation and the raw stat values (before the game's display handlers). */
export interface StatReading {
  translation: StatTranslation;
  /** Raw values by stat id, as mods store them (e.g. permyriad, not percent). */
  values: Record<string, number>;
  /** Trade site stat ids for this translation, shared with the price checker. */
  tradeIds: string[];
}

export interface LineMatch {
  /** The line(s) as given; several for descriptions that span lines. */
  lines: string[];
  readings: StatReading[];
}

const NUM = String.raw`([+-]?\d+(?:\.\d+)?)`;
const PLACEHOLDER = /\{(\d+)(?::[^}]*)?\}/g;

/** Inverse of each display handler: shown value -> raw value. Undefined = can't invert (names, hashes). */
function inverse(handler: string): ((v: number) => number) | undefined {
  const h = handler.replace(/_(?:\d+dp)(?:_if_required)?$/, "").replace(/_if_required$/, "");
  const words: Record<string, number> = {
    two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, fifty: 50, one_hundred: 100, one_thousand: 1000,
  };
  if (h === "canonical_stat") return (v) => v; // marks the stat trade search uses, value unchanged
  if (h === "negate") return (v) => -v;
  if (h === "divide_by_one_hundred_and_negate") return (v) => -v * 100;
  const div = /^divide_by_([a-z_]+)$/.exec(h);
  if (div && words[div[1]!]) return (v) => v * words[div[1]!]!;
  if (h === "divide_by_twenty_then_double") return (v) => v * 10;
  if (h === "milliseconds_to_seconds") return (v) => v * 1000;
  if (h === "deciseconds_to_seconds") return (v) => v * 10;
  if (h === "per_minute_to_per_second") return (v) => v * 60;
  if (h === "double") return (v) => v / 2;
  if (h === "negate_and_double") return (v) => -v / 2;
  if (h === "times_twenty") return (v) => v / 20;
  if (h === "multiply_by_four") return (v) => v / 4;
  if (h === "60%_of_value") return (v) => v / 0.6;
  if (h === "30%_of_value") return (v) => v / 0.3;
  if (h === "plus_two_hundred") return (v) => v - 200;
  if (h === "add_one") return (v) => v - 1;
  if (h === "subtract_one") return (v) => v + 1;
  return undefined;
}

/** Same skeleton for a template and a line: numbers and placeholders become "#", signs dropped. */
function skeleton(text: string, isTemplate: boolean): string {
  let s = isTemplate ? text.replace(PLACEHOLDER, "#") : text;
  s = s.replace(/\d+(?:\.\d+)?/g, "#");
  return s.replace(/[+-]#/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface Compiled {
  translation: StatTranslation;
  variant: TranslationVariant;
  /** Placeholder index of each capture group, in order. */
  captures: number[];
  regex: RegExp;
  lineCount: number;
  /** Inverse handlers per stat index; null when one can't be inverted. */
  inverses: (((v: number) => number)[] | null)[];
}

function compile(translation: StatTranslation, variant: TranslationVariant): Compiled | undefined {
  const text = variant.text.trim();
  if (!text) return undefined;
  const captures: number[] = [];
  let pattern = "";
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    pattern += escapeRegex(text.slice(last, m.index));
    const idx = Number(m[1]);
    if (captures.includes(idx)) pattern += String.raw`[+-]?\d+(?:\.\d+)?`;
    else {
      captures.push(idx);
      pattern += NUM;
    }
    last = m.index! + m[0].length;
  }
  pattern += escapeRegex(text.slice(last));
  pattern = pattern.replace(/\s+/g, String.raw`\s+`);
  const inverses = translation.ids.map((_, i) => {
    const hs = variant.handlers[i] ?? [];
    const fns = hs.map(inverse);
    return fns.every(Boolean) ? (fns as ((v: number) => number)[]).reverse() : null;
  });
  return { translation, variant, captures, regex: new RegExp(`^${pattern}$`), lineCount: text.split("\n").length, inverses };
}

function meets(cond: TranslationVariant["condition"][number] | undefined, v: number): boolean {
  if (!cond) return true;
  const eps = 1e-6;
  if (cond.min !== undefined && v < cond.min - eps) return false;
  if (cond.max !== undefined && v > cond.max + eps) return false;
  return true;
}

function clean(n: number): number {
  const r = Math.round(n);
  return Math.abs(n - r) < 1e-6 ? r : Math.round(n * 1e6) / 1e6;
}

export function normaliseLine(line: string): string {
  return stripMarkup(line).replace(/\s+/g, " ").trim();
}

export class StatMatcher {
  private bySkeleton = new Map<string, Compiled[]>();
  private maxLines = 1;

  constructor(translations: readonly StatTranslation[]) {
    for (const t of translations) {
      for (const v of t.variants) {
        const c = compile(t, v);
        if (!c) continue;
        const key = skeleton(v.text, true);
        const list = this.bySkeleton.get(key);
        if (list) list.push(c);
        else this.bySkeleton.set(key, [c]);
        this.maxLines = Math.max(this.maxLines, c.lineCount);
      }
    }
  }

  /** Every reading of one line of text (or several joined with "\n"). */
  readings(text: string): StatReading[] {
    const line = text.split("\n").map(normaliseLine).join("\n");
    const out: StatReading[] = [];
    const seen = new Set<string>();
    for (const c of this.bySkeleton.get(skeleton(line, false)) ?? []) {
      const m = c.regex.exec(line);
      if (!m) continue;
      const values = this.values(c, m);
      if (!values || !Object.keys(values).length) continue;
      // The same stats can be described in several files; keep one reading per stat set.
      const key = Object.keys(values).sort().join(",") + "|" + c.translation.ids.join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ translation: c.translation, values, tradeIds: c.translation.tradeIds });
    }
    return out;
  }

  private values(c: Compiled, m: RegExpExecArray): Record<string, number> | undefined {
    const values: Record<string, number> = {};
    const ids = c.translation.ids;
    for (let i = 0; i < ids.length; i++) {
      const cond = c.variant.condition[i];
      const at = c.captures.indexOf(i);
      if (at >= 0) {
        const inv = c.inverses[i];
        if (!inv) return undefined;
        const raw = clean(inv.reduce((acc, f) => f(acc), Number(m[at + 1])));
        // Lossy handlers ("_0dp") can push a value just past a bound; only reject clear misses.
        const lossy = (c.variant.handlers[i] ?? []).some((h) => /dp/.test(h));
        if (!lossy && !meets(cond, raw)) return undefined;
        values[ids[i]!] = raw;
      } else if (cond && cond.min !== undefined && cond.min === cond.max) {
        values[ids[i]!] = cond.min;
      } else if (cond && cond.min !== undefined && cond.max === undefined && cond.min > 0) {
        values[ids[i]!] = cond.min;
      } else if (cond && cond.max !== undefined && cond.min === undefined && cond.max < 0) {
        values[ids[i]!] = cond.max;
      } else if (!c.captures.length && cond?.min === undefined && cond?.max === undefined) {
        // A flag line ("Cannot be Ignited"): the stat is simply on.
        values[ids[i]!] = 1;
      }
    }
    return values;
  }

  /**
   * Match a list of lines, trying descriptions that span several lines first. Lines nothing
   * matches come back with no readings, so the caller can show them as "not understood".
   */
  matchLines(lines: string[]): LineMatch[] {
    const out: LineMatch[] = [];
    for (let i = 0; i < lines.length; ) {
      let done = false;
      for (let n = Math.min(this.maxLines, lines.length - i); n >= 2; n--) {
        const chunk = lines.slice(i, i + n);
        const r = this.readings(chunk.join("\n"));
        if (r.length) {
          out.push({ lines: chunk, readings: r });
          i += n;
          done = true;
          break;
        }
      }
      if (done) continue;
      out.push({ lines: [lines[i]!], readings: this.readings(lines[i]!) });
      i++;
    }
    return out;
  }
}
