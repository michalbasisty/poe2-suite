import type { GameData } from "./gamedata.ts";

/**
 * Compare two GameData builds of the same patch (ours vs RePoE) on what the engine reads.
 * Used to prove our extraction before launch day, when RePoE may not have 1.0 yet.
 */
export interface CompareSection {
  name: string;
  ours: number;
  theirs: number;
  missing: string[];
  extra: string[];
  /** Ids whose compared fields differ, with the first difference. */
  different: { id: string; field: string; ours: unknown; theirs: unknown }[];
}

function canon(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, x]) => [String(k), canon(x)]));
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const x = (v as any)[k];
      if (x === undefined) continue;
      out[k] = canon(x);
    }
    return out;
  }
  if (typeof v === "number") return Math.round(v * 1e4) / 1e4;
  return v;
}

function firstDiff(a: unknown, b: unknown, path = ""): { field: string; ours: unknown; theirs: unknown } | undefined {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) === !Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const d = firstDiff((a as any)[k], (b as any)[k], path ? `${path}.${k}` : k);
      if (d) return d;
    }
  }
  return { field: path || "(value)", ours: a, theirs: b };
}

function section<T>(name: string, ours: Map<string, T>, theirs: Map<string, T>, pick: (x: T) => unknown): CompareSection {
  const s: CompareSection = { name, ours: ours.size, theirs: theirs.size, missing: [], extra: [], different: [] };
  for (const id of theirs.keys()) if (!ours.has(id)) s.missing.push(id);
  for (const id of ours.keys()) if (!theirs.has(id)) s.extra.push(id);
  for (const [id, t] of theirs) {
    const o = ours.get(id);
    if (o === undefined) continue;
    const d = firstDiff(canon(pick(o)), canon(pick(t)));
    if (d) s.different.push({ id, ...d });
  }
  return s;
}

export function compareGameData(ours: GameData, theirs: GameData): CompareSection[] {
  const nodes = (g: GameData) => new Map([...g.tree.nodes].map(([k, v]) => [String(k), v]));
  const classes = (g: GameData) => g.classes;
  const levels = (g: GameData) => new Map([...g.monsterLevels].map(([k, v]) => [String(k), v]));
  const translations = (g: GameData) => {
    const m = new Map<string, unknown>();
    for (const id of g.allStatIds().keys()) {
      const t = g.translations.get(id);
      if (t) m.set(id, t.variants.map((v) => ({ text: v.text, handlers: v.handlers, condition: v.condition })));
    }
    return m;
  };
  return [
    section("passive nodes", nodes(ours), nodes(theirs), (n) => ({ ...n, links: [...n.links].sort((a, b) => a - b) })),
    section("mods", ours.mods, theirs.mods, (m) => ({ ...m, text: undefined })),
    section("mod text", ours.mods, theirs.mods, (m) => m.text),
    section("base items", ours.baseItems, theirs.baseItems, (b) => ({ ...b, tags: [...new Set(b.tags)].sort() })),
    section("skills", ours.skills, theirs.skills, (s) => ({ ...s, description: undefined, statSets: s.statSets.map((x) => ({ ...x, levels: [...x.levels.values()].map((l) => ({ level: l.level, stats: l.stats })) })) })),
    section("gems", ours.gems, theirs.gems, (g) => g),
    section("classes", classes(ours), classes(theirs), (c) => c),
    section("monster levels", levels(ours), levels(theirs), (l) => l),
    section("stat descriptions (stats in use)", translations(ours), translations(theirs), (t) => t),
  ];
}

export function compareReport(sections: CompareSection[], max = 8): string {
  const lines = ["| Data | Ours | RePoE | Missing | Extra | Different |", "|---|---|---|---|---|---|"];
  for (const s of sections) lines.push(`| ${s.name} | ${s.ours} | ${s.theirs} | ${s.missing.length} | ${s.extra.length} | ${s.different.length} |`);
  for (const s of sections) {
    if (!s.missing.length && !s.extra.length && !s.different.length) continue;
    lines.push("", `### ${s.name}`);
    if (s.missing.length) lines.push(`Missing: ${s.missing.slice(0, max).join(", ")}${s.missing.length > max ? ", ..." : ""}`);
    if (s.extra.length) lines.push(`Extra: ${s.extra.slice(0, max).join(", ")}${s.extra.length > max ? ", ..." : ""}`);
    for (const d of s.different.slice(0, max)) lines.push(`- \`${d.id}\` ${d.field}: ours ${JSON.stringify(d.ours)?.slice(0, 160)}, RePoE ${JSON.stringify(d.theirs)?.slice(0, 160)}`);
  }
  return lines.join("\n");
}
