/**
 * Parser for the game's stat description files (Metadata/StatDescriptions/*.csd, UTF-16 text).
 * Output matches RePoE's stat_translations JSON, so `normaliseTranslations` reads either.
 *
 *   description [identifier]
 *       2 stat_a stat_b
 *       2
 *           1|# # "{0}% increased Foo"                     condition per stat, then the text
 *           #|-1 # "{0}% reduced Foo" negate 1           handlers after the text: name + stat indexes
 *       lang "French"
 *       ...
 */

export interface StatDescCondition {
  min?: number;
  max?: number;
  negated?: boolean;
}

export interface StatDescVariant {
  condition: StatDescCondition[];
  /** Per stat: "#", "+#" (always signed) or "ignore" (not shown). */
  format: string[];
  index_handlers: string[][];
  string: string;
  /** Handlers that take a string (reminderstring) or no argument (canonical_line). */
  reminder_text?: string;
  is_canonical_line?: boolean;
}

export interface StatDescEntry {
  ids: string[];
  English: StatDescVariant[];
  /** The `description <identifier>` name, when the file gives one. */
  identifier?: string;
}

export interface StatDescFile {
  includes: string[];
  entries: StatDescEntry[];
  /** Stats the file explicitly hides (`no_description id`). */
  hidden: string[];
}

/** Decode a .csd file: UTF-16 LE with a BOM; plain UTF-8 is accepted for tests. */
export function decodeStatDescFile(bin: Uint8Array): string {
  if (bin[0] === 0xff && bin[1] === 0xfe) return new TextDecoder("utf-16le").decode(bin.subarray(2));
  // No BOM: guess UTF-16 when every other byte of the start is zero.
  const sample = bin.subarray(0, Math.min(200, bin.length));
  let zeros = 0;
  for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) zeros++;
  return zeros > sample.length / 4 ? new TextDecoder("utf-16le").decode(bin) : new TextDecoder("utf-8").decode(bin);
}

const CONDITION_TOKEN = /^!?(#|-?\d+|(-?\d+|#)?\|(-?\d+|#)?)$/;

function parseCondition(token: string): StatDescCondition {
  let t = token;
  const out: StatDescCondition = {};
  if (t.startsWith("!")) {
    out.negated = true;
    t = t.slice(1);
  }
  if (t === "#" || t === "") return out;
  if (/^-?\d+$/.test(t)) {
    out.min = out.max = Number(t);
    return out;
  }
  const [lo, hi] = t.split("|");
  if (lo && lo !== "#") out.min = Number(lo);
  if (hi && hi !== "#") out.max = Number(hi);
  return out;
}

/** Split a line into tokens, keeping quoted strings whole (quotes removed, flagged). */
function tokenize(line: string): { text: string; quoted: boolean }[] {
  const out: { text: string; quoted: boolean }[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? { text: m[1], quoted: true } : { text: m[2]!, quoted: false });
  return out;
}

/**
 * Turn the game's placeholders into RePoE's: "{0:+d}" -> "{0}" with format "+#", "{}" -> the
 * next index. Returns the string and the per-stat formats.
 */
function normalisePlaceholders(raw: string, nIds: number): { string: string; format: string[] } {
  const format = Array.from({ length: nIds }, () => "ignore");
  let next = 0;
  const string = raw.replace(/\{(\d*)(?::([^}]*))?\}/g, (_m, idx: string, spec?: string) => {
    const i = idx === "" ? next++ : Number(idx);
    if (idx !== "") next = i + 1;
    if (i < nIds) format[i] = spec && spec.includes("+") ? "+#" : "#";
    return `{${i}}`;
  });
  return { string: string.replace(/\\n/g, "\n"), format };
}

/** Parse one stat description file (already decoded to text). Only English is kept. */
export function parseStatDescriptions(text: string): StatDescFile {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const file: StatDescFile = { includes: [], entries: [], hidden: [] };
  let i = 0;
  const nextLine = () => {
    while (i < lines.length) {
      const l = lines[i++]!.trim();
      if (l && !l.startsWith("//")) return l;
    }
    return undefined;
  };

  while (i < lines.length) {
    const line = nextLine();
    if (line === undefined) break;
    const inc = /^include\s+"([^"]+)"/.exec(line);
    if (inc) {
      file.includes.push(inc[1]!.replace(/\\/g, "/"));
      continue;
    }
    const hide = /^no_description\s+(\S+)/.exec(line);
    if (hide) {
      file.hidden.push(hide[1]!);
      continue;
    }
    const desc = /^description\b\s*(\S*)/.exec(line);
    if (!desc) continue;

    const idsLine = tokenize(nextLine() ?? "");
    const nIds = Number(idsLine[0]?.text ?? 0);
    const ids = idsLine.slice(1, 1 + nIds).map((t) => t.text);
    const entry: StatDescEntry = { ids, English: [] };
    const restrictedVariants: StatDescVariant[] = [];
    if (desc[1]) entry.identifier = desc[1];

    // Language blocks: English first (no header), then `lang "X"` blocks we skip.
    let language = "English";
    for (;;) {
      const save = i;
      const countLine = nextLine();
      if (countLine === undefined || !/^\d+$/.test(countLine)) {
        i = save;
        break;
      }
      const count = Number(countLine);
      for (let k = 0; k < count; k++) {
        const tokens = tokenize(nextLine() ?? "");
        const q = tokens.findIndex((t) => t.quoted);
        if (q < 0) continue;
        if (language !== "English") continue;
        const conds = tokens.slice(0, q).filter((t) => CONDITION_TOKEN.test(t.text));
        // Words before the text are restrictions (e.g. table_only, gem_quality): the line is
        // only used in that context, never on items or the tree, so RePoE leaves it out too.
        const restricted = tokens.slice(0, q).some((t) => !CONDITION_TOKEN.test(t.text));
        const { string, format } = normalisePlaceholders(tokens[q]!.text, nIds);
        const variant: StatDescVariant = {
          condition: Array.from({ length: nIds }, (_, j) => parseCondition(conds[j]?.text ?? "#")),
          format,
          index_handlers: Array.from({ length: nIds }, () => [] as string[]),
          string,
        };
        const rest = tokens.slice(q + 1).map((t) => t.text);
        for (let r = 0; r < rest.length; r++) {
          const name = rest[r]!;
          if (name === "reminderstring") {
            variant.reminder_text = rest[++r];
            continue;
          }
          if (name === "canonical_line") {
            variant.is_canonical_line = true;
            continue;
          }
          const indexes: number[] = [];
          while (r + 1 < rest.length && /^\d+$/.test(rest[r + 1]!)) indexes.push(Number(rest[++r]));
          for (const idx of indexes) variant.index_handlers[idx - 1]?.push(name);
        }
        (restricted ? restrictedVariants : entry.English).push(variant);
      }
      const save2 = i;
      const langLine = nextLine();
      const lang = langLine && /^lang\s+"([^"]+)"/.exec(langLine);
      if (lang) {
        language = lang[1]!;
        continue;
      }
      i = save2;
      break;
    }
    // Only restricted lines: keep them so the stat still has a wording.
    if (!entry.English.length) entry.English = restrictedVariants;
    if (!entry.English.length) continue;
    // A later description of the same stats replaces an earlier one in the same file.
    const key = ids.join("\n");
    const dup = file.entries.findIndex((e) => e.ids.join("\n") === key);
    if (dup >= 0) file.entries.splice(dup, 1);
    file.entries.push(entry);
  }
  return file;
}
