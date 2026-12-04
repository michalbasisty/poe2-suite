/**
 * Our own extraction: turn a dump of the game's tables and files (scripts/dump.ts) into the same
 * JSON files the RePoE export has, so GameData reads either. Only the fields our normalisers
 * read, plus a few extras, are written. Where RePoE adds data that isn't in the game files
 * (release state, trade site ids), we carry it over from a previous export when given one.
 */
import { linkMinionSkills, minionsFromTables, type DatTables } from "./extracted.ts";
import { parsePsg } from "./psg.ts";
import { decodeStatDescFile, parseStatDescriptions, type StatDescEntry } from "./statdesc.ts";
import { applyHandler, matches } from "./translations.ts";
import type { Essence, Rune, RuneEffect } from "./types.ts";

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

/**
 * Mod domains and generation types as the game numbers them (PoE 2). The dat schema's enum lists
 * have gaps in other places, so these follow PyPoE's poe2constants, which RePoE uses.
 */
const KNOWN_ENUMS: Record<string, Record<number, string>> = {
  ModDomains: {
    1: "ITEM", 2: "FLASK", 3: "MONSTER", 4: "CHEST", 5: "STRONGBOX", 6: "AREA", 8: "SANCTUM_RELIC", 10: "CRAFTED", 11: "MISC",
    12: "ATLAS", 13: "LEAGUESTONE", 15: "MAP_DEVICE", 16: "DUMMY", 18: "DELVE_AREA", 19: "SYNTHESIS_A", 20: "SYNTHESIS_GLOBALS",
    21: "SYNTHESIS_BONUS", 22: "AFFLICTION_JEWEL", 23: "HEIST_AREA", 24: "HEIST_NPC", 25: "HEIST_TRINKET", 26: "WATCHSTONE",
    27: "VEILED", 28: "DESECRATED", 29: "EXPEDITION_RELIC", 31: "SENTINEL", 32: "MEMORY_LINE", 33: "SANCTIFIED_RELIC", 34: "TABLET",
    35: "ULTIMATUM_KEY", 36: "VAULT_KEY", 37: "INCURSION_LIMB",
  },
  ModGenerationType: {
    1: "PREFIX", 2: "SUFFIX", 3: "UNIQUE", 4: "NEMESIS", 5: "CORRUPTED", 6: "BLOODLINES", 7: "TORMENT", 8: "TEMPEST", 9: "TALISMAN",
    11: "ESSENCE", 13: "BESTIARY", 14: "DELVE_AREA", 15: "SYNTHESIS_A", 16: "SYNTHESIS_GLOBALS", 17: "SYNTHESIS_BONUS", 18: "BLIGHT",
    20: "MONSTER_AFFLICTION", 23: "EXPEDITION_LOGBOOK", 26: "SCOURGE_GIMMICK", 33: "INSTILLED", 34: "AZMERI_EMPOWERED_MONSTER",
  },
};

export function enumName(dump: Dump, enumeration: string, value: unknown): string | undefined {
  if (typeof value !== "number") return undefined;
  return KNOWN_ENUMS[enumeration]?.[value] ?? dump.enums[enumeration]?.[value] ?? `${enumeration.toLowerCase()}_${value}`;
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

/** Output path (RePoE layout) for a stat description file: "stat_translations/<name>.min.json". */
export function statTranslationPath(gamePath: string): string {
  const rel = gamePath.replace(/^(data|metadata)\/statdescriptions\//i, "").replace(/\.(csd|txt)$/i, "");
  return `stat_translations/${rel.toLowerCase()}.min.json`;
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

export function buildMods(
  dump: Dump,
  describe?: (stats: { id: string; min: number; max: number }[], domain: string) => string,
): Record<string, unknown> {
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
      text: describe ? describe(stats, lower(enumName(dump, "ModDomains", m.Domain))) : "",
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
  const flasks = byBase("Flasks");
  const currency = byBase("CurrencyItems");
  const charges = new Map<string, Row>();
  for (const r of t.ComponentCharges ?? []) if (typeof r.BaseItemTypesKey === "string") charges.set(r.BaseItemTypesKey, r);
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
    if (sp) props.spirit = sp.SpiritGranted;
    const f = flasks.get(b._index);
    if (f) {
      if (f.LifePerUse > 0) props.life_per_use = f.LifePerUse;
      if (f.ManaPerUse > 0) props.mana_per_use = f.ManaPerUse;
      if (f.RecoveryTime > 0) props.duration = f.RecoveryTime;
    }
    const ch = charges.get(b.Id);
    if (ch) {
      props.charges_max = ch.MaxCharges;
      props.charges_per_use = ch.PerCharge;
    }
    const cur = currency.get(b._index);
    if (cur) {
      props.stack_size = cur.StackSize;
      if (cur.Description) props.description = cur.Description;
    }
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
      ...(skills ? { skills_granted: [skills.SkillsGranted].flat().map((k) => at(t.BaseItemTypes, at(t.SkillGems, k)?.BaseItemType)?.Id).filter(Boolean) } : {}),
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

/** Stat id -> value for a PassiveSkills row. */
function passiveStats(t: Tables, p: Row): Record<string, number> {
  const statIds = ids(t.Stats, p.Stats);
  const stats: Record<string, number> = {};
  statIds.forEach((id, i) => (stats[id] = p[`Stat${i + 1}Value`] ?? 0));
  return stats;
}

/**
 * Per-class and per-ascendancy replacement of a node's payload, as `owner -> graph hash -> variant`.
 * The replacement is a PassiveSkills row with no place of its own, so `placed` (the hashes that are
 * on the graph) decides what a swap can apply to. A swap can also change what the node *is* (a
 * notable turning small, or granting a skill), not only its text and numbers.
 */
export function buildNodeVariants(t: Tables, placed: Set<number>) {
  const kindOf = (p: Row) => (p.IsKeystone ? "keystone" : p.IsJewelSocket ? "jewel" : p.IsNotable ? "notable" : "normal");
  const collect = (rows: Row[] | undefined, owner: (o: Row) => string | undefined) => {
    const out: Record<string, Record<number, unknown>> = {};
    for (const o of rows ?? []) {
      const who = owner(o);
      const from = at(t.PassiveSkills, o.SkillToOverride)?.PassiveSkillGraphId;
      const to = at(t.PassiveSkills, o.Override);
      if (!who || typeof from !== "number" || !to || !placed.has(from)) continue;
      (out[who] ??= {})[from] = {
        id: to.Id,
        name: to.Name ?? "",
        stats: passiveStats(t, to),
        icon: to.Icon_DDSFile || undefined,
        kind: kindOf(to),
        granted_skill: at(t.BaseItemTypes, at(t.SkillGems, to.GrantedSkill)?.BaseItemType)?.Id,
      };
    }
    return out;
  };
  const ascRows = t.AscendancyPassiveSkillOverrides ?? [];
  const byId = collect(ascRows, (o) => at(t.Ascendancy, o.AscendancyToOverrideFor)?.Id);
  // Imports (GGG, PoB) store the ascendancy's display name while the tree stores its id, so a build
  // carries one or the other. Key the swaps by both; `passiveFor` picks whichever it is given.
  const byName = collect(ascRows, (o) => at(t.Ascendancy, o.AscendancyToOverrideFor)?.Name);
  return {
    class: collect(t.ClassPassiveSkillOverrides, (o) => at(t.Characters, o.CharacterToOverrideFor)?.Name),
    ascendancy: { ...byName, ...byId },
  };
}

export function buildPassiveTrees(dump: Dump): Map<string, unknown> {
  const t = dump.tables;
  const byHash = new Map<number, Row>();
  for (const p of t.PassiveSkills ?? []) byHash.set(p.PassiveSkillGraphId, p);
  const statsOf = (p: Row) => passiveStats(t, p);
  const passive = (p: Row) => {
    const stats = statsOf(p);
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
    const jewelSlots = (t.PassiveJewelSlots ?? [])
      .map((j) => at(t.PassiveSkills, j.Slot)?.PassiveSkillGraphId as number | undefined)
      .filter((h): h is number => h !== undefined && !!nodes[h]);
    // The graph holds one node per hash; the game swaps that node's name and stats for some classes
    // (Witch sees "Spell and Minion Damage" where Sorceress sees "Spell Damage").
    const variants = buildNodeVariants(t, new Set(Object.keys(nodes).map(Number)));
    trees.set(tree.Id, { roots: psg.roots, skills_per_orbit: psg.skillsPerOrbit, orbit_radii: ORBIT_RADII, groups, passives: nodes, jewel_slots: jewelSlots, class_variants: variants.class, ascendancy_variants: variants.ascendancy });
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
    label: label ? (label.Text ?? label.Id) : undefined,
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

// ---------------------------------------------------------------------------------------------
// Everything together

/** Mod text with value ranges, e.g. "+(5-8) to [Strength|Strength]", from stat descriptions. */
export function rangeDescriber(entries: StatDescEntry[]): (stats: { id: string; min: number; max: number }[]) => string {
  const byId = new Map<string, StatDescEntry>();
  for (const e of entries) for (const id of e.ids) if (!byId.has(id)) byId.set(id, e);

  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
  return (stats) => {
    const lines: string[] = [];
    const done = new Set<string>();
    // Stats at 0 aren't shown (the game hides them, e.g. "+0 Suffix Modifier allowed").
    const shown = stats.filter((s) => s.min !== 0 || s.max !== 0);
    const values = new Map(shown.map((s) => [s.id, s]));
    for (const s of shown) {
      if (done.has(s.id)) continue;
      const e = byId.get(s.id);
      if (!e) continue;
      e.ids.forEach((i) => done.add(i));
      const vals = e.ids.map((i) => values.get(i) ?? { id: i, min: 0, max: 0 });
      const variant = e.English.find((v) => vals.every((x, i) => matches(v.condition[i], x.max)));
      if (!variant || !variant.string) continue;
      lines.push(
        variant.string.replace(/\{(\d+)\}/g, (_m, idx: string) => {
          const i = Number(idx);
          const x = vals[i]!;
          const apply = (v: number) => (variant.index_handlers[i] ?? []).reduce((acc, h) => applyHandler(h, acc), v);
          let [a, b] = [apply(x.min), apply(x.max)];
          if (a > b) [a, b] = [b, a];
          if (a === b) return `${variant.format[i] === "+#" && a >= 0 ? "+" : ""}${fmt(a)}`;
          if (b < 0) return `-(${fmt(-b)}-${fmt(-a)})`;
          return `${variant.format[i] === "+#" && b >= 0 ? "+" : ""}(${fmt(a)}-${fmt(b)})`;
        }),
      );
    }
    return lines.join("\n");
  };
}

export interface BuildResult {
  /** Output files by RePoE-style relative path. */
  files: Map<string, unknown>;
  report: { patch: string; counts: Record<string, number>; notes: string[] };
}

/**
 * Build every data file from a dump. `previous(file)` returns the same file from an older build
 * or RePoE export (for release states and trade site ids that aren't in the game files).
 */
/**
 * Minion data: monster varieties, which skills summon which minions, minion level by gem level,
 * and the stats every player minion has.
 */
export function buildMinions(dump: Dump, seedLinks?: { links?: Record<string, string[]>; anyMonster?: string[] }) {
  const t = dump.tables;
  const links = linkMinionSkills(t as DatTables, seedLinks);
  const summoners = new Set(Object.keys({ ...links.guessed, ...links.links }));
  // Per-skill minion level (GrantedEffectsPerLevel.ActorLevel) for summoning skills, and cooldowns.
  const { varieties, displayTypes, actorLevels, cooldowns } = minionsFromTables(t as DatTables, { actorLevelSkills: (id) => summoners.has(id) });
  const minionLevels: Record<number, number> = {};
  for (const r of t.MinionGemLevelScaling ?? []) minionLevels[r.GemLevel] = r.MinionLevel;
  const intrinsicStats: Record<string, number> = {};
  for (const r of t.PlayerMinionIntrinsicStats ?? []) {
    const id = at(t.Stats, r.Stat)?.Id;
    if (id) intrinsicStats[id] = (intrinsicStats[id] ?? 0) + (r.Value ?? 0);
  }
  return {
    patch: dump.patch,
    varieties,
    displayTypes,
    skillMinions: { ...links.guessed, ...links.links },
    guessedSkillMinions: Object.keys(links.guessed),
    anyMonsterSkills: links.anyMonster,
    unlinkedMinionSkills: links.unmatched,
    minionLevels,
    intrinsicStats,
    actorLevels,
    cooldowns,
  };
}

/** PoE 2 item classes behind the game's empty-target rune categories ("Martial Weapon", "Armour"). */
const MARTIAL_WEAPON_CLASSES = [
  "Claw", "Dagger", "One Hand Sword", "One Hand Axe", "One Hand Mace",
  "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Bow", "Crossbow", "Spear", "Warstaff", "Flail", "Talisman",
];
const ARMOUR_CLASSES = ["Gloves", "Boots", "Body Armour", "Helmet", "Shield", "Focus", "Buckler"];

/**
 * Runes and soul cores: SoulCores -> BaseItemTypes for the id/name, SoulCoreStats for the stats and
 * SoulCoreStatCategories for which item classes each block applies to. A rune can have several
 * blocks (weapon / wand / armour); the most specific class match wins, "All" is the fallback.
 */
export function buildRunes(t: Tables): { runes: Record<string, Rune>; notes: string[] } {
  const notes: string[] = [];
  const itemClasses = t.ItemClasses ?? [];
  const categories = t.SoulCoreStatCategories ?? [];
  const stats = t.Stats ?? [];
  const bases = t.BaseItemTypes ?? [];
  const cores = t.SoulCores ?? [];
  const rows = t.SoulCoreStats ?? [];
  const className = (i: number) => itemClasses[i]?.Id as string | undefined;
  const category = (i: number) => categories.find((c) => c._index === i) ?? categories[i];

  const classesOf = (cat: Row | undefined): string[] => {
    if (!cat) return [];
    const targets = ((cat.TargetItemClasses ?? []) as number[]).map(className).filter(Boolean) as string[];
    if (targets.length) return targets;
    if (cat.Id === "All") return [];
    if (cat.Id === "Martial Weapon") return MARTIAL_WEAPON_CLASSES;
    if (cat.Id === "Armour") return ARMOUR_CLASSES;
    notes.push(`Rune category "${cat.Id}" has no item classes: its stats are not applied.`);
    return [];
  };

  const statMap = (ids: number[] = [], values: number[] = []) => {
    const out: Record<string, number> = {};
    ids.forEach((i, k) => {
      const id = stats[i]?.Id as string | undefined;
      if (id) out[id] = (out[id] ?? 0) + (values[k] ?? 0);
    });
    return out;
  };

  const runes: Record<string, Rune> = {};
  for (const core of cores) {
    const base = bases[core.BaseItemType];
    if (!base) continue;
    const effects = rows.filter((r) => r.SoulCore === core._index);
    if (!effects.length) continue;
    const byClass: Record<string, RuneEffect> = {};
    let any: RuneEffect | undefined;
    // Most specific category (fewest classes) first; "All" has none and only fills `any`.
    const ordered = effects
      .map((row) => ({ row, classes: classesOf(category(row.StatCategory)) }))
      .sort((a, b) => (a.classes.length || 999) - (b.classes.length || 999));
    for (const { row, classes } of ordered) {
      const effect: RuneEffect = { stats: statMap(row.Stats, row.StatsValues), bonded: statMap(row.BondedStats, row.BondedStatsValues) };
      if (!classes.length) {
        any ??= effect;
        continue;
      }
      for (const c of classes) byClass[c] ??= effect;
    }
    runes[base.Id as string] = { id: base.Id, name: base.Name, byClass, ...(any ? { any } : {}) };
  }
  return { runes, notes };
}

/**
 * Essences: Essences (base item + tier) and EssenceMods (essence x item category -> mod).
 * EssenceTargetItemCategories lists the item classes each entry applies to. The guaranteed mod is a
 * normal prefix/suffix, so its text and stats come from the mods we already built.
 */
function stripMarkup(text: string): string {
  return text.replace(/\[[^\]|]*\|([^\]]*)\]/g, "$1").replace(/\[([^\]]*)\]/g, "$1");
}

export function buildEssences(t: Tables, mods: Record<string, unknown>): { essences: Record<string, Essence>; notes: string[] } {
  const notes: string[] = [];
  const essences = t.Essences ?? [];
  const rows = t.EssenceMods ?? [];
  const categories = t.EssenceTargetItemCategories ?? [];
  const bases = t.BaseItemTypes ?? [];
  const itemClasses = t.ItemClasses ?? [];
  const classNames = (indices: number[] = []) => indices.map((i) => itemClasses[i]?.Id as string | undefined).filter(Boolean) as string[];
  const currency = t.CurrencyItems ?? [];
  const descriptionOf = (baseIndex: number) => {
    const row = currency.find((c) => c.BaseItemType === baseIndex);
    return row?.Description ? stripMarkup(String(row.Description)) : undefined;
  };
  // "Upgrades a Magic item to a Rare item" -> Magic; "augments a Rare item" -> Rare.
  const raritiesOf = (description: string | undefined) =>
    !description ? [] : /\bMagic\b/.test(description) ? ["Magic"] : /\bRare\b/.test(description) ? ["Rare"] : [];
  const out: Record<string, Essence> = {};
  let skipped = 0;
  for (const row of rows) {
    const essence = essences[row.Essence];
    const base = essence && bases[essence.BaseItemType];
    const category = categories[row.TargetItemCategory];
    if (!base || !category) {
      skipped++;
      continue;
    }
    const modId = t.Mods?.[row.Mod]?.Id as string | undefined;
    const text = (modId && (mods[modId] as { text?: string } | undefined)?.text) || String(row.Text ?? "").trim();
    if (!modId || !text) {
      skipped++;
      continue;
    }
    const entry: Essence =
      out[base.Id] ?? {
        id: base.Id,
        name: base.Name,
        tier: Number(essence.Tier ?? 0),
        perfect: !!essence.Perfect,
        description: descriptionOf(essence.BaseItemType as number),
        rarities: raritiesOf(descriptionOf(essence.BaseItemType as number)),
        byClass: {},
      };
    for (const cls of classNames(category.ItemClasses as number[])) entry.byClass[cls] ??= { modId, text: stripMarkup(text) };
    out[base.Id] = entry;
  }
  if (skipped) notes.push(`${skipped} essence rows had no item class or mod text and were skipped.`);
  return { essences: out, notes };
}

/**
 * GameConstants: engine numbers the game ships as data (ailment magnitudes and durations, deflect
 * share, max evade, impale, cull thresholds, rage, ...). Value/Divisor gives the real number.
 */export function buildGameConstants(t: Tables): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of t.GameConstants ?? []) {
    const id = String(row.Id ?? "").trim();
    if (!id) continue;
    const divisor = Number(row.Divisor ?? 1) || 1;
    const value = Number(row.Value ?? 0);
    if (Number.isFinite(value)) out[id] = value / divisor;
  }
  return out;
}

/**
 * Omens: currency items whose own description says which currency they change ("your next Chaos Orb
 * will remove the lowest level modifier"). We keep name + text; the crafter matches the currency.
 */
export function buildOmens(t: Tables): Record<string, { id: string; name: string; description: string }> {
  const bases = t.BaseItemTypes ?? [];
  const currency = t.CurrencyItems ?? [];
  const out: Record<string, { id: string; name: string; description: string }> = {};
  for (const row of currency) {
    const base = bases[row.BaseItemType];
    if (!base || !/omen/i.test(String(base.Name ?? ""))) continue;
    if (!row.Description) continue;
    const description = stripMarkup(String(row.Description)).replace(/\s+/g, " ").trim();
    out[base.Id] = { id: base.Id, name: base.Name, description };
  }
  return out;
}

export function buildFromDump(
  dump: Dump,
  previous: (file: string) => any = () => undefined,
  seeds: { minionLinks?: { links?: Record<string, string[]>; anyMonster?: string[] } } = {},
): BuildResult {
  const files = new Map<string, unknown>();
  const notes: string[] = [];
  const counts: Record<string, number> = {};

  const prevTranslations = new Map<string, any[]>();
  for (const f of ["stat_descriptions", "passive_skill_stat_descriptions", "skill_stat_descriptions", "gem_stat_descriptions", "monster_stat_descriptions"]) {
    const p = previous(`stat_translations/${f}.min.json`);
    if (p) prevTranslations.set(f, p);
  }
  const translations = buildStatTranslations(dump, prevTranslations);
  for (const [path, entries] of translations) files.set(path, entries);
  counts.statDescriptionFiles = translations.size;
  const main = translations.get("stat_translations/stat_descriptions.min.json") ?? [];
  if (!main.length) notes.push("No stat_descriptions file: mod text will be empty.");
  counts.statDescriptions = main.length;
  // Mod wording: the domain's own description file first (monsters, maps), then the general ones.
  const fromFiles = (names: string[]) => names.flatMap((f) => translations.get(`stat_translations/${f}.min.json`) ?? []);
  const general = ["stat_descriptions", "advanced_mod_stat_descriptions", "passive_skill_stat_descriptions", "skill_stat_descriptions", "gem_stat_descriptions"];
  const describers: Record<string, ReturnType<typeof rangeDescriber>> = {
    default: rangeDescriber(fromFiles(general)),
    monster: rangeDescriber(fromFiles(["monster_stat_descriptions", ...general])),
    area: rangeDescriber(fromFiles(["map_stat_descriptions", "endgame_map_stat_descriptions", ...general])),
    atlas: rangeDescriber(fromFiles(["atlas_stat_descriptions", ...general])),
  };
  const mods = buildMods(dump, (stats, domain) => (describers[domain] ?? describers.default!)(stats));
  files.set("mods.min.json", mods);
  counts.mods = Object.keys(mods).length;

  const bases = buildBaseItems(dump, previous("base_items.min.json"));
  files.set("base_items.min.json", bases);
  counts.baseItems = Object.keys(bases).length;

  const skills = buildSkills(dump);
  files.set("skills.min.json", skills);
  counts.skills = Object.keys(skills).length;

  const gems = buildGems(dump, previous("skill_gems.min.json"));
  files.set("skill_gems.min.json", gems);
  counts.gems = Object.keys(gems).length;

  files.set("characters.min.json", buildCharacters(dump));
  files.set("default_monster_stats.min.json", buildMonsterStats(dump));
  const uniques = buildUniques(dump);
  files.set("uniques.min.json", uniques);
  counts.uniques = Object.keys(uniques).length;

  const minions = buildMinions(dump, seeds.minionLinks);
  files.set("extracted/minions.json", minions);
  counts.monsterVarieties = minions.varieties.length;
  counts.linkedMinionSkills = Object.keys(minions.skillMinions).length;
  if (minions.guessedSkillMinions.length) notes.push(`Minion links guessed by name (check): ${minions.guessedSkillMinions.join(", ")}`);
  if (minions.unlinkedMinionSkills.length) notes.push(`Minion skills without a minion: ${minions.unlinkedMinionSkills.join(", ")}`);
  if (!Object.keys(minions.minionLevels).length) notes.push("No MinionGemLevelScaling rows: minion level by gem level unknown.");

  // Runes and soul cores: the same rune gives different stats by item class (SoulCoreStatCategories).
  const runes = buildRunes(dump.tables);
  files.set("runes.min.json", runes.runes);
  counts.runes = Object.keys(runes.runes).length;
  notes.push(...runes.notes);

  const essences = buildEssences(dump.tables, mods);
  files.set("essences.min.json", essences.essences);
  counts.essences = Object.keys(essences.essences).length;
  notes.push(...essences.notes);

  const gameConstants = buildGameConstants(dump.tables);
  files.set("game_constants.min.json", gameConstants);
  counts.gameConstants = Object.keys(gameConstants).length;

  const omens = buildOmens(dump.tables);
  files.set("omens.min.json", omens);
  counts.omens = Object.keys(omens).length;

  for (const [id, tree] of buildPassiveTrees(dump)) files.set(`passive_skill_trees/${id}.min.json`, tree);
  const tree = files.get("passive_skill_trees/Default.min.json") as any;
  if (!tree) notes.push("No Default passive tree built.");
  counts.passives = tree ? Object.keys(tree.passives).length : 0;

  return { files, report: { patch: dump.patch, counts, notes } };
}
