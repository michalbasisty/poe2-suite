// Turn RePoE's PoE 2 export (https://repoe-fork.github.io/poe2/) into our types.
// RePoE is extracted from the game files with PyPoE; we only reshape it here.
import type {
  BaseItem,
  CharacterClass,
  Gem,
  Mod,
  MonsterLevelStats,
  PassiveNode,
  PassiveTree,
  Skill,
  SkillLevel,
  SkillStatSet,
  UniqueItem,
} from "./types.ts";

type Json = any; // RePoE shapes change between versions; we read defensively.

/** "[Minion|Minions] deal (14-16)% increased Damage" -> "Minions deal (14-16)% increased Damage" */
export function stripMarkup(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1");
}

export function normaliseBaseItems(raw: Record<string, Json>): BaseItem[] {
  return Object.entries(raw).map(([id, b]) => {
    const req = b.requirements ?? {};
    return {
      id,
      name: String(b.name ?? ""),
      itemClass: String(b.item_class ?? ""),
      tags: b.tags ?? [],
      implicits: b.implicits ?? [],
      dropLevel: b.drop_level ?? 0,
      releaseState: b.release_state ?? "unknown",
      requirements: { level: req.level ?? 0, str: req.strength ?? 0, dex: req.dexterity ?? 0, int: req.intelligence ?? 0 },
      properties: b.properties ?? {},
      grantsSkills: b.skills_granted ?? [],
      width: b.inventory_width ?? 1,
      height: b.inventory_height ?? 1,
    };
  });
}

export function normaliseMods(raw: Record<string, Json>): Mod[] {
  return Object.entries(raw).map(([id, m]) => ({
    id,
    name: String(m.name ?? ""),
    domain: String(m.domain ?? ""),
    generation: String(m.generation_type ?? ""),
    groups: m.groups ?? [],
    type: String(m.type ?? ""),
    requiredLevel: m.required_level ?? 0,
    stats: (m.stats ?? []).map((s: Json) => ({ id: String(s.id), min: Number(s.min ?? 0), max: Number(s.max ?? s.min ?? 0) })),
    spawnWeights: m.spawn_weights ?? [],
    text: stripMarkup(String(m.text ?? "")),
    tags: m.implicit_tags ?? [],
  }));
}

export function normaliseTree(raw: Json): PassiveTree {
  const passives: Record<string, Json> = raw.passives ?? {};
  const orbitRadii: number[] = raw.orbit_radii ?? [];
  const perOrbit: number[] = raw.skills_per_orbit ?? [];
  const roots = new Set<number>((raw.roots ?? []).map(Number));
  const nodes = new Map<number, PassiveNode>();
  const links = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (!links.has(a)) links.set(a, new Set());
    links.get(a)!.add(b);
  };
  const position = new Map<number, { x: number; y: number }>();

  for (const group of raw.groups ?? []) {
    for (const p of group.passives ?? []) {
      const hash = Number(p.hash);
      const radius = orbitRadii[p.radius ?? 0] ?? 0;
      const slots = perOrbit[p.radius ?? 0] || 1;
      const angle = (2 * Math.PI * (p.position_clockwise ?? 0)) / slots;
      position.set(hash, { x: group.x + radius * Math.sin(angle), y: group.y - radius * Math.cos(angle) });
      for (const c of p.connections ?? []) {
        link(hash, Number(c));
        link(Number(c), hash);
      }
    }
  }

  for (const [key, p] of Object.entries(passives)) {
    const id = Number(p.hash ?? key);
    const kind: PassiveNode["kind"] = roots.has(id)
      ? "classStart"
      : p.is_ascendancy_starting_node
        ? "ascendancyStart"
        : p.is_keystone
          ? "keystone"
          : p.is_jewel_socket
            ? "jewel"
            : p.is_notable
              ? "notable"
              : "normal";
    const pos = position.get(id) ?? { x: 0, y: 0 };
    nodes.set(id, {
      id,
      key: String(p.id ?? key),
      name: String(p.name ?? ""),
      kind,
      ascendancy: p.ascendancy || undefined,
      stats: p.stats ?? {},
      grantedSkill: p.granted_skill || undefined,
      multipleChoice: !!p.is_multiple_choice,
      multipleChoiceOption: !!p.is_multiple_choice_option,
      weaponSetPoints: p.weapon_set_points ?? 0,
      x: pos.x,
      y: pos.y,
      links: [...(links.get(id) ?? [])],
    });
  }
  // Per-class and per-ascendancy payload swaps: table[class][source hash] = { name, stats, kind, … }.
  const attach = (table: Json, field: "variants" | "ascendancyVariants") => {
    for (const [who, byHash] of Object.entries<Json>(table ?? {})) {
      for (const [hash, v] of Object.entries<Json>(byHash ?? {})) {
        const node = nodes.get(Number(hash));
        if (!node || !v?.stats) continue;
        (node[field] ??= {})[who] = {
          name: String(v.name ?? ""),
          stats: v.stats,
          ...(v.kind ? { kind: v.kind } : {}),
          ...(v.granted_skill ? { grantedSkill: String(v.granted_skill) } : {}),
        };
      }
    }
  };
  attach(raw.class_variants, "variants");
  attach(raw.ascendancy_variants, "ascendancyVariants");
  const jewelSlots = Array.isArray(raw.jewel_slots) ? raw.jewel_slots.map(Number) : undefined;
  return { nodes, roots: [...roots], ...(jewelSlots ? { jewelSlots } : {}) };
}

/**
 * Skill stat sets store constant stats once and per-level values as an array lined up with the
 * static stat list (null = no change at that level). Merge them into one map per level.
 */
function normaliseStatSet(set: Json, skillPerLevel: Record<string, Json>): SkillStatSet {
  const staticStats: Json[] = set.static?.stats ?? [];
  const levels = new Map<number, SkillLevel>();
  const perLevel: Record<string, Json> = set.per_level ?? {};
  const levelKeys = new Set([...Object.keys(perLevel), ...Object.keys(skillPerLevel)]);
  if (levelKeys.size === 0) levelKeys.add("1");

  for (const key of levelKeys) {
    const level = Number(key);
    const stats: Record<string, number> = {};
    for (const s of staticStats) {
      if (typeof s.value === "number") stats[s.id] = s.value;
    }
    const row = perLevel[key] ?? {};
    (row.stats ?? []).forEach((v: Json, i: number) => {
      const def = staticStats[i];
      if (v && def && typeof v.value === "number") stats[def.id] = v.value;
    });
    levels.set(level, {
      level,
      stats,
      costs: skillPerLevel[key]?.costs ?? {},
      damageMultiplier: typeof row.damage_multiplier === "number" ? row.damage_multiplier : 100,
      reservations: skillPerLevel[key]?.reservations ?? {},
      statText: { ...(set.static?.stat_text ?? {}), ...(row.stat_text ?? {}) },
    });
  }
  const crit = set.static?.crit_chance;
  return {
    id: String(set.id ?? ""),
    label: Array.isArray(set.label) ? set.label[1] : set.label,
    critChance: typeof crit === "number" ? crit / 100 : undefined,
    levels,
  };
}

export function normaliseSkills(raw: Record<string, Json>): Skill[] {
  return Object.entries(raw).map(([id, s]) => {
    const active = s.active_skill ?? {};
    const perLevel = s.per_level ?? {};
    return {
      id,
      name: String(active.display_name || id),
      description: stripMarkup(String(active.description ?? "")),
      support: !!s.is_support,
      types: active.types ?? s.support_gem?.allowed_types ?? [],
      minionTypes: active.minion_types ?? [],
      castTime: typeof s.cast_time === "number" ? s.cast_time / 1000 : undefined,
      statSets: (s.stat_sets ?? []).map((set: Json) => normaliseStatSet(set, perLevel)),
    };
  });
}

export function normaliseGems(raw: Record<string, Json>): Gem[] {
  return Object.entries(raw).map(([id, g]) => ({
    id,
    name: String(g.base_item?.display_name ?? g.display_name ?? id),
    type: String(g.gem_type ?? (g.is_support ? "support" : "active")),
    tags: g.tags ?? [],
    skills: g.grants_skills ?? [],
    colour: String(g.color ?? ""),
  }));
}

export function normaliseCharacters(raw: Json[]): CharacterClass[] {
  return raw.map((c) => {
    const b = c.base_stats ?? {};
    const u = b.unarmed ?? {};
    return {
      id: String(c.metadata_id ?? c.name),
      name: String(c.name),
      str: b.strength ?? 0,
      dex: b.dexterity ?? 0,
      int: b.intelligence ?? 0,
      life: b.life ?? 0,
      mana: b.mana ?? 0,
      unarmed: {
        attackTime: (u.attack_time ?? 1000) / 1000,
        minPhysical: u.min_physical_damage ?? 0,
        maxPhysical: u.max_physical_damage ?? 0,
        range: u.range ?? 0,
      },
    };
  });
}

export function normaliseMonsterLevels(raw: Record<string, Json>): MonsterLevelStats[] {
  return Object.entries(raw)
    .map(([level, m]) => ({
      level: Number(level),
      life: m.life ?? 0,
      allyLife: m.ally_life ?? 0,
      physicalDamage: m.physical_damage ?? 0,
      accuracy: m.accuracy ?? 0,
      armour: m.armour ?? 0,
      evasion: m.evasion ?? 0,
    }))
    .sort((a, b) => a.level - b.level);
}

export function normaliseUniques(raw: Record<string, Json>): UniqueItem[] {
  return Object.values(raw).map((u) => ({ name: String(u.name), itemClass: String(u.item_class ?? ""), mods: [] }));
}
