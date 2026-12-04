import type { GameData } from "@poe2/gamedata";
import { classStartNode, emptyBuild, type Build } from "@poe2/engine";

/**
 * GGG's build planner file — the `.build` JSON poe.ninja exports ("Export Build Planner file"). It names
 * passives by their node id and gems by their item path, and carries **no items and no character level**,
 * so the result is a starting point: the tree and the skills are exact, the rest is defaulted and said so.
 */
export function importBuildPlanner(gd: GameData, text: string): { build: Build; warnings: string[] } {
  const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as {
    name?: string;
    ascendancy?: string;
    passives?: { id?: string }[];
    skills?: { id?: string; support_skills?: { id?: string }[] }[];
  };
  if (!Array.isArray(raw.passives) || raw.passives.length === 0) throw new Error("Not a build planner file: it has no passives.");

  const warnings: string[] = [];
  const ascendancy = raw.ascendancy?.trim() || undefined;
  // The file names the ascendancy ("Sorceress3"), not the class; the id starts with the class name.
  const fromAscendancy = ascendancy?.replace(/\d+[a-z]?$/i, "");
  const className =
    [...gd.classes.values()].find((c) => c.name.toLowerCase() === (fromAscendancy ?? "").toLowerCase())?.name ??
    [...gd.classes.values()].find((c) => c.name === "Witch")?.name ??
    [...gd.classes.keys()][0];
  if (!className) throw new Error("This game data has no classes.");
  if (!fromAscendancy || className.toLowerCase() !== fromAscendancy.toLowerCase()) warnings.push(`Could not tell the class from "${ascendancy ?? ""}"; using ${className}.`);

  const byKey = new Map([...gd.tree.nodes.values()].filter((n) => n.key).map((n) => [n.key, n.id]));
  const nodes = new Set<number>();
  const start = classStartNode(gd, className);
  if (start !== undefined) nodes.add(start);
  const unknown: string[] = [];
  for (const p of raw.passives) {
    const hash = p.id ? byKey.get(p.id) : undefined;
    if (hash === undefined) unknown.push(p.id ?? "(no id)");
    else nodes.add(hash);
  }
  if (unknown.length) warnings.push(`${unknown.length} node(s) in the file are not in this game data's tree: ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? "…" : ""}.`);

  const skillOf = (itemId: string) => gd.gems.get(itemId)?.skills?.[0];
  const groups = (raw.skills ?? [])
    .map((s) => {
      const active = s.id ? skillOf(s.id) : undefined;
      if (!active) {
        if (s.id) warnings.push(`Unknown gem ${s.id}.`);
        return undefined;
      }
      const supports = (s.support_skills ?? []).flatMap((x) => {
        const support = x.id ? skillOf(x.id) : undefined;
        if (!support) {
          if (x.id) warnings.push(`Unknown support gem ${x.id}.`);
          return [];
        }
        return [{ skillId: support, level: 20 }];
      });
      return { active: { skillId: active, level: 20 }, supports };
    })
    .filter((g): g is { active: { skillId: string; level: number }; supports: { skillId: string; level: number }[] } => g !== undefined);

  const build = emptyBuild(gd.version, className);
  // No level, no gems' real levels and no items travel in this format; 90 is a neutral stand-in.
  build.level = 90;
  if (ascendancy) build.ascendancy = ascendancy;
  build.tree = { ...build.tree, nodes: [...nodes] };
  build.skills = groups;
  build.mainSkill = 0;
  warnings.push("The build planner file has no items and no character level: level 90 and no gear are assumed, gems are level 20.");
  return { build, warnings };
}
