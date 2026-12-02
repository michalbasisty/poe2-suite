/**
 * Unique item mods. The game client doesn't say which mods a unique has (it only lists names),
 * so we read each unique's mod lines from poe2db.tw's unique list (one page, kept current after
 * patches) and turn every line back into the game's own mod ids by matching it against the
 * wording of the unique mods in our extraction. Lines that match no mod are kept as text so the
 * planner can list them as "not calculated".
 */

export interface UniqueSource {
  name: string;
  base: string;
  /** Item class as poe2db shows it, e.g. "Two Hand Maces". */
  classText: string;
  implicitLines: string[];
  explicitLines: string[];
}

export interface UniqueWithMods {
  name: string;
  base: string;
  /** Explicit mod ids, in the order the item shows them. */
  mods: string[];
  /** Lines no mod matched (left for manual entry). */
  unmatched: string[];
  /** Internal stats poe2db prints by id (art variations, hidden sockets): nothing to calculate. */
  hidden: string[];
}

/** poe2db prints stats without wording as "stat words [value]" in lower case. */
const isHiddenLine = (line: string) => /^[a-z0-9 _%+-]+ \[-?\d+\]$/.test(line) || /\(Hidden\)$/.test(line);

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&ndash;": "-", "&mdash;": "-", "&minus;": "-" };

/** HTML fragment -> plain text line(s). */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e] ?? e)
    .replace(/[—–]/g, "-")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** Parse poe2db's unique item list page (https://poe2db.tw/us/Unique_item). */
export function parsePoe2dbUniqueList(html: string): UniqueSource[] {
  const out: UniqueSource[] = [];
  const starts = [...html.matchAll(/<span class="uniqueName">/g)].map((m) => m.index!);
  for (let i = 0; i < starts.length; i++) {
    const block = html.slice(starts[i], starts[i + 1] ?? html.length);
    const end = block.search(/<div class="col">/);
    const item = end > 0 ? block.slice(0, end) : block;
    const name = htmlToText(/<span class="uniqueName">([\s\S]*?)<\/span>/.exec(item)?.[1] ?? "");
    const base = htmlToText(/<span class="uniqueTypeLine">([\s\S]*?)<\/span>/.exec(item)?.[1] ?? "");
    const classText = htmlToText(/<\/a><\/div><div>([^<]*)<\/div>/.exec(item)?.[1] ?? "");
    const lines = (cls: string) =>
      [...item.matchAll(new RegExp(`<div class="${cls}">([\\s\\S]*?)</div>(?=<div|$)`, "g"))].flatMap((m) => htmlToText(m[1]!).split("\n"));
    if (name) out.push({ name, base, classText, implicitLines: lines("implicitMod"), explicitLines: lines("explicitMod") });
  }
  return out;
}

/** Text used to compare a mod line with a mod's wording: no markup, ranges as "#", lower case. */
export function lineKey(text: string): string {
  return exactKey(text)
    .replace(/[+-]?\(\s*-?[\d.]+\s*-\s*-?[\d.]+\s*\)/g, "#")
    .replace(/[+-]?\d+(\.\d+)?/g, "#");
}

/** Text with its numbers kept, for choosing between mods that share a wording. */
export function exactKey(text: string): string {
  return text
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export interface ModForMatching {
  id: string;
  text: string;
  generation: string;
}

/**
 * Match each unique's lines to unique mods. A mod with several lines (text with "\n") matches
 * that many consecutive lines. When several mods share a wording, the one whose numbers match
 * the line exactly wins, then the one whose id mentions the item's name.
 */
export function matchUniqueMods(uniques: UniqueSource[], mods: ModForMatching[]): UniqueWithMods[] {
  const byKey = new Map<string, ModForMatching[]>();
  for (const m of mods) {
    if (m.generation !== "unique" || !m.text) continue;
    const key = lineKey(m.text);
    (byKey.get(key) ?? byKey.set(key, []).get(key)!).push(m);
  }
  const maxLines = Math.max(1, ...mods.map((m) => m.text.split("\n").length));
  return uniques.map((u) => {
    const out: UniqueWithMods = { name: u.name, base: u.base, mods: [], unmatched: [], hidden: [] };
    const nameWords = u.name.toLowerCase().replace(/[^a-z ]/g, "").split(" ").filter((w) => w.length > 3);
    const lines = u.explicitLines;
    for (let i = 0; i < lines.length; ) {
      let found: { mod: ModForMatching; span: number } | undefined;
      for (let span = Math.min(maxLines, lines.length - i); span >= 1 && !found; span--) {
        const text = lines.slice(i, i + span).join("\n");
        const candidates = byKey.get(lineKey(text));
        if (!candidates) continue;
        const exact = candidates.filter((c) => exactKey(c.text) === exactKey(text));
        const pool = exact.length ? exact : candidates;
        const named = pool.find((c) => nameWords.some((w) => c.id.toLowerCase().includes(w)));
        found = { mod: named ?? pool[0]!, span };
      }
      if (found) {
        out.mods.push(found.mod.id);
        i += found.span;
      } else {
        (isHiddenLine(lines[i]!) ? out.hidden : out.unmatched).push(lines[i]!);
        i++;
      }
    }
    return out;
  });
}
