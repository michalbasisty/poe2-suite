/**
 * Our own extraction: turn a dump of the game's tables and files (scripts/dump.ts) into the same
 * JSON files the RePoE export has, so GameData reads either. Only the fields our normalisers
 * read, plus a few extras, are written. Where RePoE adds data that isn't in the game files
 * (release state, trade site ids), we carry it over from a previous export when given one.
 */
import { parsePsg } from "./psg.ts";
import { decodeStatDescFile, parseStatDescriptions, type StatDescEntry } from "./statdesc.ts";

export type Row = Record<string, any> & { _index: number };
export type Tables = Record<string, Row[]>;

export interface Dump {
  patch: string;
  tables: Tables;
  /** Raw files by game path. */
  files: Map<string, Uint8Array>;
  /** Enum names by enumeration name, index = stored value. */
  enums: Record<string, (string | null)[]>;
}

/** Look up a row by foreign key, tolerating nulls and out-of-range keys. */
const at = (t: Row[] | undefined, key: unknown): Row | undefined => (typeof key === "number" && t ? t[key] : undefined);
const ids = (t: Row[] | undefined, keys: unknown, col = "Id"): string[] =>
  Array.isArray(keys) ? keys.map((k) => at(t, k)?.[col]).filter((v): v is string => typeof v === "string" && v !== "") : [];
const lower = (s: string | null | undefined) => (s ?? "").toLowerCase();

export function enumName(dump: Dump, enumeration: string, value: unknown): string | undefined {
  if (typeof value !== "number") return undefined;
  const list = dump.enums[enumeration];
  return list?.[value] ?? undefined;
}

/** Read the enumerations from a dat-schema file (schema.json in the dump). */
export function enumsFromSchema(schema: any): Dump["enums"] {
  const out: Dump["enums"] = {};
  for (const e of schema.enumerations ?? []) {
    if (!(e.validFor & 2) && out[e.name]) continue;
    // `indexing` is the first stored value (0 or 1).
    const list: (string | null)[] = [];
    e.enumerators.forEach((name: string | null, i: number) => (list[i + (e.indexing ?? 0)] = name));
    out[e.name] = list;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Stat descriptions

/** Output path (RePoE style) for a stat description file: "stat_translations/<name>.min.json". */
export function statTranslationPath(gamePath: string): string {
  const rel = gamePath.replace(/^metadata\/statdescriptions\//i, "").replace(/\.(csd|txt)$/i, "");
  const name = rel.endsWith("_stat_descriptions") ? rel.slice(0, -"_stat_descriptions".length) : rel;
  return `stat_translations/${name.toLowerCase() === "stat_descriptions" ? "stat_descriptions" : name}.min.json`;
}

/**
 * Parse every stat description file. Returns RePoE-shaped entry lists by output path. Entries
 * of a file's includes are not copied in (as in RePoE); GameData merges the files itself.
 */
export function buildStatTranslations(dump: Dump, previous?: Map<string, any[]>): Map<string, StatDescEntry[]> {
  const tradeByIds = new Map<string, unknown>();
  for (const list of previous?.values() ?? []) for (const e of list) if (e.trade_stats) tradeByIds.set((e.ids ?? []).join("\n"), e.trade_stats);
  const out = new Map<string, StatDescEntry[]>();
  for (const [path, bin] of dump.files) {
    if (!/\.csd$/i.test(path) || !/statdescriptions\//i.test(path)) continue;
    const parsed = parseStatDescriptions(decodeStatDescFile(bin));
    const entries = parsed.entries.map((e) => {
      const trade = tradeByIds.get(e.ids.join("\n"));
      return trade ? { ...e, trade_stats: trade } : e;
    });
    out.set(statTranslationPath(path), entries as StatDescEntry[]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Stats, mods, items

export function buildMods(dump: Dump, describe?: (stats: { id: string; min: number; max: number }[]) => string): Record<string, unknown> {
  const t = dump.tables;
  const out: Record<string, unknown> = {};
  for (const m of t.Mods ?? []) {
    const stats: { id: string; min: number; max: number }[] = [];
    for (let i = 1; i <= 8; i++) {
      const stat = at(t.Stats, m[`Stat${i}`]);
      if (!stat) continue;
      const v = m[`Stat${i}Value`];
      const [min, max] = Array.isArray(v) ? v : [v ?? 0, v ?? 0];
      stats.push({ id: stat.Id, min, max });
    }
    const weights = (tags: unknown, values: unknown) =>
      (Array.isArray(tags) ? tags : []).map((tag, i) => ({ tag: at(t.Tags, tag)?.Id ?? String(tag), weight: (values as number[])?.[i] ?? 0 }));
    out[m.Id] = {
      name: m.Name ?? "",
      domain: lower(enumName(dump, "ModDomains", m.Domain) ?? "undefined"),
      generation_type: lower(enumName(dump, "ModGenerationType", m.GenerationType) ?? "unknown"),
      groups: ids(t.ModFamily, m.Families),
      type: at(t.ModType, m.ModType)?.Name ?? "",
      required_level: m.Level ?? 0,
      stats,
      spawn_weights: weights(m.SpawnWeight_Tags, m.SpawnWeight_Values),
      generation_weights: weights(m.GenerationWeight_Tags, m.GenerationWeight_Values),
      implicit_tags: ids(t.Tags, m.ImplicitTags),
      grants_effects: (m.GrantedEffectsPerLevel ?? []).map((k: number) => {
        const gepl = at(t.GrantedEffectsPerLevel, k);
        return { granted_effect_id: at(t.GrantedEffects, gepl?.GrantedEffect)?.Id, level: gepl?.Level };
      }),
      is_essence_only: !!m.IsEssenceOnlyModifier,
      text: describe ? describe(stats) : "",
    };
  }
  return out;
}

/**
 * Item templates (.it files): `extends "Parent"` plus a Base block with `tag = "x"` lines.
 * Returns the tags of a template including everything it inherits.
 */
export function itemTemplateTags(files: Map<string, Uint8Array>): (path: string) => string[] {
  const byPath = new Map<string, { parent?: string; tags: string[]; removed: string[] }>();
  for (const [path, bin] of files) {
    if (!/\.it$/i.test(path)) continue;
    const text = decodeStatDescFile(bin);
    const parent = /^\s*extends\s+"([^"]+)"/m.exec(text)?.[1];
    const tags = [...text.matchAll(/^\s*tag\s*=\s*"?([\w]+)"?/gm)].map((m) => m[1]!);
    const removed = [...text.matchAll(/^\s*remove_tag\s*=\s*"?([\w]+)"?/gm)].map((m) => m[1]!);
    byPath.set(path.replace(/\.it$/i, "").toLowerCase(), { parent: parent && parent !== "nothing" ? parent : undefined, tags, removed });
  }
  const cache = new Map<string, string[]>();
  const resolve = (path: string, depth = 0): string[] => {
    const key = path.toLowerCase();
    const hit = cache.get(key);
    if (hit) return hit;
    const it = byPath.get(key);
    if (!it || depth > 30) return [];
    const inherited = it.parent ? resolve(it.parent, depth + 1) : [];
    // Own tags first (RePoE lists the base item's own tags first, then inherited ones).
    const tags = [...new Set([...it.tags, ...inherited])].filter((tag) => !it.removed.includes(tag));
    cache.set(key, tags);
    return tags;
  };
  return resolve;
}

export function buildBaseItems(dump: Dump, previous?: Record<string, any>): Record<string, unknown> {
  const t = dump.tables;
  const byBase = (table: string, col = "BaseItemType") => {
    const m = new Map<number, Row>();
    for (const r of t[table] ?? []) if (typeof r[col] === "number") m.set(r[col], r);
    return m;
  };
  const armour = byBase("ArmourTypes");
  const weapon = byBase("WeaponTypes");
  const shield = byBase("ShieldTypes");
  const attrs = byBase("AttributeRequirements");
  const spirit = byBase("ItemSpirit");
  const inherent = byBase("ItemInherentSkills");
  const templateTags = itemTemplateTags(dump.files);
  const out: Record<string, unknown> = {};
  for (const b of t.BaseItemTypes ?? []) {
    const props: Record<string, unknown> = {};
    const a = armour.get(b._index);
    if (a) {
      for (const [col, key] of [["Armour", "armour"], ["Evasion", "evasion"], ["EnergyShield", "energy_shield"], ["Ward", "ward"]] as const)
        if (a[col] > 0) props[key] = { min: a[col], max: a[col] };
      if (a.IncreasedMovementSpeed) props.movement_speed = a.IncreasedMovementSpeed;
    }
    const s = shield.get(b._index);
    if (s) props.block = s.Block;
    const w = weapon.get(b._index);
    if (w) {
      props.critical_strike_chance = w.CritChance;
      props.attack_time = w.Speed;
      props.physical_damage_min = w.DamageMin;
      props.physical_damage_max = w.DamageMax;
      props.range = w.RangeMax;
      if (w.ReloadTime) props.reload_time = w.ReloadTime;
    }
    const sp = spirit.get(b._index);
    if (sp) props.spirit = sp.Value ?? sp.Spirit ?? Object.values(sp).find((v) => typeof v === "number" && v !== sp._index && v !== b._index);
    const req = attrs.get(b._index);
    const skills = inherent.get(b._index);
    const ownTags = ids(t.Tags, b.Tags);
    const inherited = b.InheritsFrom ? templateTags(b.InheritsFrom) : [];
    out[b.Id] = {
      name: b.Name ?? "",
      item_class: at(t.ItemClasses, b.ItemClass)?.Id ?? "",
      inherits_from: b.InheritsFrom ?? "",
      inventory_width: b.Width ?? 1,
      inventory_height: b.Height ?? 1,
      drop_level: b.DropLevel ?? 0,
      implicits: ids(t.Mods, b.Implicit_Mods),
      tags: [...new Set([...ownTags, ...inherited])],
      requirements: req ? { strength: req.ReqStr ?? 0, dexterity: req.ReqDex ?? 0, intelligence: req.ReqInt ?? 0, level: b.DropLevel ?? 0 } : null,
      properties: props,
      release_state: previous?.[b.Id]?.release_state ?? "released",
      domain: lower(enumName(dump, "ModDomains", b.ModDomain) ?? "undefined"),
      ...(skills ? { skills_granted: ids(t.GrantedEffects, skills.SkillsGranted ?? skills.GrantedEffects) } : {}),
    };
  }
  return out;
}

export function buildUniques(dump: Dump): Record<string, unknown> {
  const t = dump.tables;
  const out: Record<string, unknown> = {};
  for (const u of t.UniqueStashLayout ?? []) {
    const word = at(t.Words, u.WordsKey);
    const type = at(t.UniqueStashTypes, u.UniqueStashTypesKey);
    out[String(u._index)] = {
      id: word?.Text ?? "",
      name: word?.Text2 || word?.Text || "",
      item_class: type?.Id ?? "",
      inventory_width: u.OverrideWidth || type?.Width || 1,
      inventory_height: u.OverrideHeight || type?.Height || 1,
      is_alternate_art: !!u.IsAlternateArt,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Classes and monsters

export function buildCharacters(dump: Dump): unknown[] {
  return (dump.tables.Characters ?? []).map((c, i) => ({
    metadata_id: c.Id,
    integer_id: c.IntegerId ?? i,
    name: c.Name,
    description: c.Description ?? "",
    base_stats: {
      strength: c.BaseStrength,
      dexterity: c.BaseDexterity,
      intelligence: c.BaseIntelligence,
      life: c.BaseMaxLife,
      mana: c.BaseMaxMana,
      unarmed: { attack_time: c.WeaponSpeed, min_physical_damage: c.MinDamage, max_physical_damage: c.MaxDamage, range: c.MaxAttackDistance },
    },
  }));
}

export function buildMonsterStats(dump: Dump): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const m of dump.tables.DefaultMonsterStats ?? []) {
    out[String(m.DisplayLevel)] = {
      life: m.MonsterLife,
      ally_life: m.AllyLife,
      physical_damage: m.Damage,
      minion_physical_damage: m.MinionDamage,
      accuracy: m.Accuracy,
      armour: m.Armour,
      evasion: m.Evasion,
      experience: m.Experience,
      ailment_threshold: m.AilmentThreshold,
      poise_threshold: m.PoiseThreshold,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Passive tree

/** Orbit radii aren't in the game data we read; these are the client's (same as RePoE). */
export const ORBIT_RADII = [0, 82, 162, 335, 493, 662, 846, 251, 1080, 1332];

export function buildPassiveTrees(dump: Dump): Map<string, unknown> {
  const t = dump.tables;
  const byHash = new Map<number, Row>();
  for (const p of t.PassiveSkills ?? []) byHash.set(p.PassiveSkillGraphId, p);
  const passive = (p: Row) => {
    const statIds = ids(t.Stats, p.Stats);
    const stats: Record<string, number> = {};
    statIds.forEach((id, i) => (stats[id] = p[`Stat${i + 1}Value`] ?? 0));
    const out: Record<string, unknown> = {
      id: p.Id,
      hash: p.PassiveSkillGraphId,
      name: p.Name ?? "",
      flavour_text: p.FlavourText ?? "",
      skill_points: p.SkillPointsGranted ?? 0,
      is_keystone: !!p.IsKeystone,
      is_notable: !!p.IsNotable,
      is_multiple_choice: !!p.IsMultipleChoice,
      is_multiple_choice_option: !!p.IsMultipleChoiceOption,
      is_icon_only: !!p.IsJustIcon,
      is_jewel_socket: !!p.IsJewelSocket,
      is_ascendancy_starting_node: !!p.IsAscendancyStartingNode,
      is_attribute: !!p.IsAttribute,
      weapon_set_points: p.WeaponPointsGranted ?? 0,
      is_free: !!p.IsFree,
      icon: p.Icon_DDSFile || undefined,
      stats,
    };
    const asc = at(t.Ascendancy, p.Ascendancy);
    if (asc) out.ascendancy = asc.Id;
    const granted = at(t.SkillGems, p.GrantedSkill);
    if (granted) out.granted_skill = at(t.BaseItemTypes, granted.BaseItemType)?.Id;
    return out;
  };

  const trees = new Map<string, unknown>();
  for (const tree of t.PassiveSkillTrees ?? []) {
    const bin = [...dump.files].find(([p]) => p.toLowerCase() === `${tree.PassiveSkillGraph}.psg`.toLowerCase())?.[1];
    if (!bin) continue;
    const psg = parsePsg(bin);
    const nodes: Record<string, unknown> = {};
    const add = (hash: number) => {
      const p = byHash.get(hash);
      if (p && !nodes[hash]) nodes[hash] = passive(p);
    };
    psg.roots.forEach(add);
    const groups = psg.groups.map((g) => {
      g.nodes.forEach((n) => add(n.hash));
      return {
        x: g.x,
        y: g.y,
        flag: g.flag,
        passives: g.nodes.map((n) => ({ hash: n.hash, radius: n.radius, position_clockwise: n.position, connections: n.connections, splines: n.splines })),
      };
    });
    trees.set(tree.Id, { roots: psg.roots, skills_per_orbit: psg.skillsPerOrbit, orbit_radii: ORBIT_RADII, groups, passives: nodes });
  }
  return trees;
}

// ---------------------------------------------------------------------------------------------
// Skills and gems

export function buildSkills(dump: Dump): Record<string, unknown> {
  const t = dump.tables;
  const typeIds = (keys: unknown) => ids(t.ActiveSkillType, keys);
  const geplBy = new Map<number, Row[]>();
  for (const r of t.GrantedEffectsPerLevel ?? []) {
    if (typeof r.GrantedEffect !== "number") continue;
    (geplBy.get(r.GrantedEffect) ?? geplBy.set(r.GrantedEffect, []).get(r.GrantedEffect)!).push(r);
  }
  const gessplBy = new Map<number, Row[]>();
  for (const r of t.GrantedEffectStatSetsPerLevel ?? []) {
    if (typeof r.StatSet !== "number") continue;
    (gessplBy.get(r.StatSet) ?? gessplBy.set(r.StatSet, []).get(r.StatSet)!).push(r);
  }
  for (const list of [...geplBy.values(), ...gessplBy.values()]) list.sort((a, b) => (a.Level ?? a.GemLevel) - (b.Level ?? b.GemLevel));

  const statId = (k: number) => at(t.Stats, k)?.Id as string | undefined;
  /** Stats of one stat set at one level, as RePoE builds them (summed duplicates). */
  const levelStats = (gess: Row, pl: Row, primary: Row, primaryPl: Row | undefined) => {
    const list: { id: string; value: number; type: string }[] = [];
    const push = (keys: unknown, values: unknown, type: string, ignored?: Set<number>) =>
      (Array.isArray(keys) ? keys : []).forEach((k: number, i: number) => {
        if (ignored?.has(k)) return;
        const id = statId(k);
        if (id) list.push({ id, value: Array.isArray(values) ? (values[i] ?? 0) : (values as number), type });
      });
    push(pl.FloatStats, pl.BaseResolvedValues, "float");
    push(gess.ConstantStats, gess.ConstantStatsValues, "constant");
    push(pl.AdditionalStats, pl.AdditionalStatsValues, "additional");
    push(gess.ImplicitStats, 1, "implicit");
    push(pl.AdditionalFlags, 1, "flag");
    if (gess !== primary && primaryPl) {
      const ignored = new Set<number>(gess.IgnoredStats ?? []);
      push(primaryPl.FloatStats, primaryPl.BaseResolvedValues, "float", ignored);
      push(primary.ConstantStats, primary.ConstantStatsValues, "constant", ignored);
      push(primaryPl.AdditionalStats, primaryPl.AdditionalStatsValues, "constant", ignored);
      push(primary.ImplicitStats, 1, "implicit", ignored);
    }
    const merged = new Map<string, { id: string; value: number; type: string }>();
    for (const s of list) {
      const prev = merged.get(s.id);
      if (!prev) merged.set(s.id, { ...s });
      else if (s.type !== "implicit") prev.value += s.value;
    }
    return [...merged.values()];
  };

  const out: Record<string, unknown> = {};
  for (const ge of t.GrantedEffects ?? []) {
    const obj: Record<string, any> = { is_support: !!ge.IsSupport };
    if (ge.IsSupport) {
      obj.support_gem = {
        letter: ge.SupportGemLetter ?? "",
        supports_gems_only: !!ge.SupportsGemsOnly,
        allowed_types: typeIds(ge.AllowedActiveSkillTypes),
        excluded_types: typeIds(ge.ExcludedActiveSkillTypes),
        added_types: typeIds(ge.AddedActiveSkillTypes),
        added_minion_types: typeIds(ge.AddedMinionActiveSkillTypes),
      };
    }
    const as = at(t.ActiveSkills, ge.ActiveSkill);
    if (as) {
      obj.cast_time = ge.CastTime;
      const conv: Record<string, string> = {};
      (as.Input_Stats ?? []).forEach((k: number, i: number) => {
        const a = statId(k);
        const b = statId(as.Output_Stats?.[i]);
        if (a && b) conv[a] = b;
      });
      obj.active_skill = {
        id: as.Id,
        display_name: as.DisplayedName ?? "",
        description: as.Description ?? "",
        types: typeIds(as.ActiveSkillTypes),
        weapon_restrictions: [],
        is_manually_casted: !!as.IsManuallyCasted,
        stat_conversions: conv,
        ...(as.MinionActiveSkillTypes?.length ? { minion_types: typeIds(as.MinionActiveSkillTypes) } : {}),
      };
    }
    const costTypes = ids(t.CostTypes, ge.CostTypes);
    obj.per_level = {};
    for (const gepl of geplBy.get(ge._index) ?? []) {
      const r: Record<string, unknown> = {};
      if (gepl.Cooldown > 0) r.cooldown = gepl.Cooldown;
      if (gepl.StoredUses > 0) r.stored_uses = gepl.StoredUses;
      if (ge.IsSupport) r.cost_multiplier = gepl.CostMultiplier;
      else {
        const costs: Record<string, number> = {};
        costTypes.forEach((c, i) => (costs[c] = gepl.CostAmounts?.[i] ?? 0));
        r.costs = costs;
        if (gepl.AttackSpeedMultiplier) r.attack_speed_multiplier = gepl.AttackSpeedMultiplier;
      }
      if (gepl.Reservation > 0) r.reservations = { spirit: gepl.Reservation };
      if (gepl.ActorLevel) r.actor_level = gepl.ActorLevel;
      obj.per_level[String(gepl.Level)] = r;
    }

    const sets = [at(t.GrantedEffectStatSets, ge.StatSet), ...(ge.AdditionalStatSets ?? []).map((k: number) => at(t.GrantedEffectStatSets, k))].filter(
      (s): s is Row => !!s,
    );
    const primary = sets[0];
    obj.stat_sets = sets.map((gess) => {
      const levels = gessplBy.get(gess._index) ?? [];
      const primaryLevels = primary ? (gessplBy.get(primary._index) ?? []) : [];
      const perLevel = new Map<number, { stats: { id: string; value: number; type: string }[]; crit?: number; mult?: number }>();
      levels.forEach((pl, i) => {
        perLevel.set(pl.GemLevel, {
          stats: levelStats(gess, pl, primary!, primaryLevels[i]),
          crit: pl.SpellCritChance || pl.AttackCritChance || undefined,
          mult: pl.BaseMultiplier ? 100 + pl.BaseMultiplier / 100 : undefined,
        });
      });
      return statSetToRepoe(gess, at(t.GrantedEffectLabels, gess.Label), perLevel);
    });
    out[ge.Id] = obj;
  }
  return out;
}

/**
 * Lay out a stat set like RePoE: `static.stats` lists every stat once (with a value when it is
 * the same at every level), `per_level[lvl].stats[i]` is {value} where it differs, else null.
 */
function statSetToRepoe(
  gess: Row,
  label: Row | undefined,
  perLevel: Map<number, { stats: { id: string; value: number; type: string }[]; crit?: number; mult?: number }>,
) {
  const order: { id: string; type: string }[] = [];
  const seen = new Set<string>();
  for (const lvl of perLevel.values())
    for (const s of lvl.stats)
      if (!seen.has(s.id)) {
        seen.add(s.id);
        order.push({ id: s.id, type: s.type });
      }
  const levels = [...perLevel.entries()];
  const staticStats = order.map((o) => {
    const values = levels.map(([, l]) => l.stats.find((s) => s.id === o.id)?.value);
    const same = values.length > 0 && values.every((v) => v !== undefined && v === values[0]);
    return same ? { id: o.id, type: o.type, value: values[0] } : { id: o.id, type: o.type };
  });
  const crits = new Set(levels.map(([, l]) => l.crit));
  const mults = new Set(levels.map(([, l]) => l.mult));
  const per_level: Record<string, unknown> = {};
  for (const [lvl, l] of levels) {
    const row: Record<string, unknown> = {
      stats: staticStats.map((s) => {
        if (s.value !== undefined) return null;
        const v = l.stats.find((x) => x.id === s.id)?.value;
        return v === undefined ? null : { value: v };
      }),
    };
    if (crits.size > 1 && l.crit) row.crit_chance = l.crit;
    if (mults.size > 1 && l.mult) row.damage_multiplier = l.mult;
    per_level[String(lvl)] = row;
  }
  const first = levels[0]?.[1];
  const stat: Record<string, unknown> = { stats: staticStats };
  if (crits.size === 1 && first?.crit) stat.crit_chance = first.crit;
  if (mults.size === 1 && first?.mult) stat.damage_multiplier = first.mult;
  return {
    id: gess.Id,
    label: label ? label.Id ?? label.Name : undefined,
    static: stat,
    per_level,
  };
}

export function buildGems(dump: Dump, previous?: Record<string, any>): Record<string, unknown> {
  const t = dump.tables;
  const out: Record<string, unknown> = {};
  for (const g of t.SkillGems ?? []) {
    const base = at(t.BaseItemTypes, g.BaseItemType);
    if (!base) continue;
    for (const k of g.GemEffects ?? []) {
      const eff = at(t.GemEffects, k);
      if (!eff || (eff.Name && eff.Name.includes("[DNT]"))) continue;
      const grants = [at(t.GrantedEffects, eff.GrantedEffect)?.Id, ...ids(t.GrantedEffects, eff.AdditionalGrantedEffects)].filter(Boolean);
      out[base.Id] = {
        base_item: { id: base.Id, display_name: base.Name, release_state: previous?.[base.Id]?.base_item?.release_state ?? "released" },
        tags: ids(t.GemTags, eff.GemTags),
        gem_type: ["active", "support", "spirit"][g.GemType ?? 0] ?? "active",
        color: [null, "r", "g", "b", "w"][g.GemColour ?? 0] ?? null,
        requirement_weights: {
          strength: g.StrengthRequirementPercent ?? 0,
          dexterity: g.DexterityRequirementPercent ?? 0,
          intelligence: g.IntelligenceRequirementPercent ?? 0,
        },
        grants_skills: grants,
        support_name: eff.SupportName || null,
        support_text: eff.SupportText || null,
        skill_name: eff.Name || null,
        crafting_level: g.CraftingLevel ?? 0,
      };
    }
  }
  return out;
}
