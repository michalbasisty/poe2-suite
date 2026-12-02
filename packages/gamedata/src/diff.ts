import type { GameData } from "./gamedata.ts";

/**
 * What changed between two game versions, so a new patch can be checked in minutes:
 * which nodes, mods, skills, bases and minions changed and how.
 */

export interface Change {
  kind: "tree" | "mod" | "skill" | "base" | "minion";
  id: string;
  name: string;
  change: "added" | "removed" | "changed";
  /** Field-level differences for "changed": key -> [old, new]. */
  fields?: Record<string, [unknown, unknown]>;
}

export interface GameDiff {
  from: string;
  to: string;
  changes: Change[];
  /** Stat ids that appear in the new version and not the old: the engine may not know them. */
  newStatIds: string[];
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function compareRecords(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!same(a[k], b[k])) out[k] = [a[k], b[k]];
  }
  return out;
}

function diffMaps<T>(
  kind: Change["kind"],
  a: Map<string | number, T>,
  b: Map<string | number, T>,
  name: (v: T) => string,
  view: (v: T) => Record<string, unknown>,
): Change[] {
  const out: Change[] = [];
  for (const [id, nv] of b) {
    const ov = a.get(id);
    if (!ov) out.push({ kind, id: String(id), name: name(nv), change: "added" });
    else {
      const fields = compareRecords(view(ov), view(nv));
      if (Object.keys(fields).length) out.push({ kind, id: String(id), name: name(nv), change: "changed", fields });
    }
  }
  for (const [id, ov] of a) if (!b.has(id)) out.push({ kind, id: String(id), name: name(ov), change: "removed" });
  return out;
}

export function diffGameData(a: GameData, b: GameData): GameDiff {
  const changes: Change[] = [
    ...diffMaps("tree", a.tree.nodes as Map<string | number, any>, b.tree.nodes as Map<string | number, any>, (n) => n.name, (n) => ({ name: n.name, kind: n.kind, ...prefix("stat", n.stats), links: [...n.links].sort() })),
    ...diffMaps("mod", a.mods as Map<string | number, any>, b.mods as Map<string | number, any>, (m) => m.text || m.id, (m) => ({
      ...Object.fromEntries(m.stats.map((s: any) => [`stat:${s.id}`, [s.min, s.max]])),
      requiredLevel: m.requiredLevel,
      generation: m.generation,
    })),
    ...diffMaps("skill", a.skills as Map<string | number, any>, b.skills as Map<string | number, any>, (s) => s.name, skillView),
    ...diffMaps("base", a.baseItems as Map<string | number, any>, b.baseItems as Map<string | number, any>, (x) => x.name, (x) => ({ ...x.properties, implicits: x.implicits, requirements: x.requirements })),
    ...diffMaps("minion", a.monsterVarieties as Map<string | number, any>, b.monsterVarieties as Map<string | number, any>, (v) => v.name, (v) => ({
      lifeMultiplier: v.lifeMultiplier,
      damageMultiplier: v.damageMultiplier,
      damageSpread: v.damageSpread,
      attackTime: v.attackTime,
      critChance: v.critChance,
      resists: v.resists,
      skills: v.skills,
    })),
  ];
  const oldIds = a.allStatIds();
  const newStatIds = [...b.allStatIds().keys()].filter((id) => !oldIds.has(id)).sort();
  return { from: a.version, to: b.version, changes, newStatIds };
}

function prefix(p: string, r: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [`${p}:${k}`, v]));
}

/** Compare the stats at levels 1, 10, 20 and the max level of each stat set. */
function skillView(s: any): Record<string, unknown> {
  const out: Record<string, unknown> = { castTime: s.castTime, types: s.types };
  s.statSets.forEach((set: any, i: number) => {
    const levels: number[] = [...set.levels.keys()];
    const pick = new Set([1, 10, 20, Math.max(0, ...levels)].filter((l) => set.levels.has(l)));
    for (const l of pick) out[`set${i}:L${l}`] = set.levels.get(l).stats;
    out[`set${i}:crit`] = set.critChance;
  });
  return out;
}

/** A readable markdown report, grouped by kind. */
export function diffToMarkdown(d: GameDiff, opts: { maxPerKind?: number } = {}): string {
  const max = opts.maxPerKind ?? 200;
  const lines = [`# Game data changes ${d.from} -> ${d.to}`, ""];
  const kinds: Change["kind"][] = ["minion", "skill", "tree", "mod", "base"];
  const counts = kinds.map((k) => {
    const c = d.changes.filter((x) => x.kind === k);
    return `${k}: ${c.filter((x) => x.change === "added").length} added, ${c.filter((x) => x.change === "changed").length} changed, ${c.filter((x) => x.change === "removed").length} removed`;
  });
  lines.push(...counts.map((c) => `- ${c}`), `- new stat ids: ${d.newStatIds.length}`, "");
  for (const k of kinds) {
    const list = d.changes.filter((x) => x.kind === k);
    if (!list.length) continue;
    lines.push(`## ${k} (${list.length})`, "");
    for (const c of list.slice(0, max)) {
      lines.push(`- **${c.change}** ${c.name} \`${c.id}\``);
      for (const [f, [o, n]] of Object.entries(c.fields ?? {})) lines.push(`  - ${f}: ${JSON.stringify(o)} -> ${JSON.stringify(n)}`);
    }
    if (list.length > max) lines.push(`- ... ${list.length - max} more`);
    lines.push("");
  }
  if (d.newStatIds.length) lines.push("## New stat ids", "", ...d.newStatIds.map((s) => `- \`${s}\``), "");
  return lines.join("\n");
}
