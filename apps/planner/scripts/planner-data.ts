// Reshape GameData into the planner bundle (no side effects, so tests can import it).
import type { GameData, PassiveVariant } from "@poe2/gamedata";
import type { PlannerBase, PlannerClass, PlannerData, PlannerGem, PlannerMod, PlannerRune, PlannerSkill, TreeNode } from "../src/data/types.ts";

// Tree roots carry the old class names; each PoE 2 class starts on the root of its attribute pair.
const ROOT_BY_ATTRIBUTES: Record<string, string> = { Str: "MARAUDER", Int: "WITCH", Dex: "RANGER", StrDex: "DUELIST", StrInt: "TEMPLAR", DexInt: "SIX" };

export function buildPlannerData(gd: GameData, source: string): PlannerData {
  const lines = (stats: Record<string, number>) => gd.translations.describe(stats).filter((l) => !/^display_passive_attribute_text/.test(l));
  // A class's own text for a shared node; the node keeps its id, position and links.
  const variants = (table: Record<string, PassiveVariant> | undefined) =>
    table &&
    Object.fromEntries(
      Object.entries(table).map(([who, v]) => [
        who,
        { name: v.name, stats: v.stats, lines: lines(v.stats), ...(v.kind ? { kind: v.kind } : {}), ...(v.grantedSkill ? { grantedSkill: v.grantedSkill } : {}) },
      ]),
    );
  const nodes: TreeNode[] = [];
  for (const n of gd.tree.nodes.values()) {
    // Nodes without a place or a link are leftovers in the export.
    if (n.x === 0 && n.y === 0 && n.links.length === 0) continue;
    nodes.push({
      id: n.id,
      name: n.name,
      kind: n.kind,
      x: Math.round(n.x),
      y: Math.round(n.y),
      links: n.links,
      lines: lines(n.stats),
      stats: n.stats,
      variants: variants(n.variants),
      ascendancyVariants: variants(n.ascendancyVariants),
      ascendancy: n.ascendancy,
      grantedSkill: n.grantedSkill,
      attribute: "display_passive_attribute_text" in n.stats || undefined,
      multipleChoice: n.multipleChoice || undefined,
      choiceOption: n.multipleChoiceOption || undefined,
      weaponSetPoints: n.weaponSetPoints || undefined,
      classStart: n.kind === "classStart" ? n.name : undefined,
    });
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    if (n.multipleChoice) n.options = n.links.filter((l) => byId.get(l)?.choiceOption);
  }
  const main = nodes.filter((n) => !n.ascendancy);
  const bounds = {
    minX: Math.min(...main.map((n) => n.x)),
    minY: Math.min(...main.map((n) => n.y)),
    maxX: Math.max(...main.map((n) => n.x)),
    maxY: Math.max(...main.map((n) => n.y)),
  };

  const classes: PlannerClass[] = [];
  for (const c of gd.classes.values()) {
    const attrs = /Characters\/(\w+)\//.exec(c.id)?.[1] ?? "";
    const start = nodes.find((n) => n.classStart === ROOT_BY_ATTRIBUTES[attrs]);
    if (!start) continue;
    const ascendancies = nodes
      .filter((n) => n.kind === "ascendancyStart" && n.ascendancy && n.ascendancy.replace(/\d+$/, "") === c.name && !n.name.startsWith("[DNT]"))
      .map((n) => ({ id: n.ascendancy!, name: n.name, start: n.id }))
      .sort((a, b) => a.id.localeCompare(b.id));
    classes.push({ name: c.name, str: c.str, dex: c.dex, int: c.int, life: c.life, mana: c.mana, start: start.id, ascendancies });
  }
  // PoE 2 classes first (they have ascendancies), then the rest.
  classes.sort((a, b) => Number(b.ascendancies.length > 0) - Number(a.ascendancies.length > 0) || a.name.localeCompare(b.name));

  const EQUIPMENT = /^(Body Armour|Helmet|Gloves|Boots|Shield|Buckler|Focus|Quiver|Ring|Amulet|Belt|Jewel|.*Flask|Charm|One Hand .*|Two Hand .*|Bow|Crossbow|Spear|Flail|Warstaff|Staff|Wand|Sceptre|Dagger|Claw|Talisman|SoulCore|Rune)$/;
  const bases: PlannerBase[] = [...gd.baseItems.values()]
    .filter((b) => b.releaseState === "released" && EQUIPMENT.test(b.itemClass) && b.name)
    .map((b) => ({ id: b.id, name: b.name, itemClass: b.itemClass, tags: b.tags, implicits: b.implicits, req: b.requirements, props: b.properties, grantsSkills: b.grantsSkills }));

  const MOD_KINDS = new Set(["prefix", "suffix", "corrupted", "unique", "implicit", "enchantment"]);
  const mods: PlannerMod[] = [];
  for (const m of gd.mods.values()) {
    if (!(m.domain === "item" || m.domain === "desecrated" || m.domain === "flask" || m.domain === "misc")) continue;
    if (!MOD_KINDS.has(m.generation) || !m.text) {
      // Stat-only implicits matter for jewels (radius); the picker hides blank text.
      if (!(m.generation === "implicit" || m.generation === "unique")) continue;
      if (!m.stats.some((s) => s.id === "local_jewel_effect_base_radius")) continue;
    }
    if (m.domain === "misc" && m.generation !== "unique") continue;
    const spawn = m.spawnWeights.map((w) => (w.weight > 0 ? w.tag : `!${w.tag}`));
    mods.push({
      id: m.id,
      name: m.name,
      domain: m.domain,
      gen: m.generation,
      group: m.groups[0] ?? m.type,
      text: m.text,
      level: m.requiredLevel,
      stats: m.stats,
      spawn,
    });
  }

  const skills: Record<string, PlannerSkill> = {};
  const gems: PlannerGem[] = [];
  for (const g of gd.gems.values()) {
    const skillId = g.skills[0];
    const s = skillId ? gd.skills.get(skillId) : undefined;
    if (!skillId || !s || !g.name || g.name.startsWith("[")) continue;
    gems.push({ id: g.id, name: g.name, skillId, support: s.support || g.type === "support", tags: g.tags, colour: g.colour });
  }
  // Skills from gems, item bases and tree nodes.
  const wanted = new Set([...gems.map((g) => g.skillId), ...bases.flatMap((b) => b.grantsSkills), ...nodes.flatMap((n) => (n.grantedSkill ? [n.grantedSkill] : []))]);
  for (const id of wanted) {
    const s = gd.skills.get(id);
    if (!s) continue;
    const levels = s.statSets.flatMap((set) => [...set.levels.keys()]);
    skills[id] = {
      id,
      name: s.name,
      types: s.types,
      minion: s.types.includes("Minion") || s.minionTypes.length > 0 || gd.minionsForSkill(id).length > 0,
      maxLevel: levels.length ? Math.max(...levels) : 20,
      description: s.description,
    };
  }

  // Runes and soul cores: what they give depends on the item class, so store display lines per class.
  const runes: PlannerRune[] = [...gd.runes.values()].map((r) => ({
    id: r.id,
    name: r.name,
    byClass: Object.fromEntries(Object.entries(r.byClass).map(([cls, e]) => [cls, { lines: gd.translations.describe(e.stats), bonded: gd.translations.describe(e.bonded) }])),
    ...(r.any ? { any: { lines: gd.translations.describe(r.any.stats), bonded: gd.translations.describe(r.any.bonded) } } : {}),
  }));

  return {
    version: gd.version,
    source,
    classes,
    tree: { nodes, bounds },
    bases,
    mods,
    gems: gems.sort((a, b) => a.name.localeCompare(b.name)),
    runes: runes.sort((a, b) => a.name.localeCompare(b.name)),
    skills,
    uniques: gd.uniques.map((u) => ({ name: u.name, itemClass: u.itemClass })),
  };
}
