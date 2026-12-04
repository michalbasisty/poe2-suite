import type { GameData } from "@poe2/gamedata";
import type { Build, BuildItem, BuildResult, BuildSkillGroup, ItemSlot, SkillResult } from "../build.ts";
import { context, ModStore, modApplied, modKey, modReads, resetModReads, type Modifier } from "../mods.ts";
import { checkTree, passiveFor, StatCollector } from "../sources.ts";
import { characterMods, characterValues, classStartNode, findClass } from "../defence/character.ts";
import { CHARACTER, unverifiedConstants } from "../defence/constants.ts";
import { calcDefence } from "../defence/defence.ts";
import { addBuildItem, type ItemDefence } from "../defence/items.ts";
import { minionDefence } from "../defence/minion.ts";
import { calcMinionGem, skillStatMods, supportFits } from "./gems.ts";
import { calcAilments, ailmentRulesFrom } from "./ailments.ts";
import { calcHit, DAMAGE_TYPES, type DamageType, type Enemy, type HitResult, type HitSkill } from "./hit.ts";
import { attackHit, weaponFromItem } from "./weapon.ts";
import { spellHit } from "./skill.ts";

/**
 * calcBuild: Build in, BuildResult out. The one entry point the UI and import use.
 *
 *   1. Character: class attributes and base life/mana (game data) + level + attribute bonuses.
 *   2. Tree: allocated nodes (with attribute choices and the active weapon set's nodes).
 *   3. Items: each item's own defences (local mods), then its global mods.
 *   4. "Per N Strength / level / charge" modifiers are resolved with the final attributes.
 *   5. Defences (defence/*), then every skill group through the damage pipeline (calc/*).
 */

/** Values for tree.choices on "+5 to any Attribute" nodes. */
export const ATTRIBUTE_CHOICE = { Str: 1, Dex: 2, Int: 3 } as const;
const ATTRIBUTE_BY_CHOICE: Record<number, { name: string; stat: string }> = {
  1: { name: "Str", stat: "base_strength" },
  2: { name: "Dex", stat: "base_dexterity" },
  3: { name: "Int", stat: "base_intelligence" },
};

const SKIPPED_SLOTS = /^(Flask|Charm) /;

export interface CalcBuildOptions {
  /** Leave out the unverified-constants warning (tests, repeated calls). */
  quiet?: boolean;
}

/**
 * Nodes that count for the active weapon set: tree.nodes holds every allocated node (weapon-set ones
 * included, as the importers write it); the inactive set's nodes must not count and a node listed in
 * both counts once.
 */
export function activeTreeNodes(build: Build): number[] {
  const weaponSet = build.config.counters?.weaponSet === 2 ? 2 : 1;
  const activeSet = weaponSet === 2 ? build.tree.weaponSet2 : build.tree.weaponSet1;
  const inactiveSet = new Set(weaponSet === 2 ? (build.tree.weaponSet1 ?? []) : (build.tree.weaponSet2 ?? []));
  const keep = new Set(activeSet ?? []);
  // A node listed in both sets is active with either; only nodes exclusive to the other set drop.
  return [...new Set([...build.tree.nodes, ...(activeSet ?? [])])].filter((id) => !inactiveSet.has(id) || keep.has(id));
}

export function calcBuild(gd: GameData, build: Build, opts: CalcBuildOptions = {}): BuildResult {
  const warnings: string[] = [];
  const collector = new StatCollector(gd);
  const store = new ModStore();
  resetModReads();
  const counters = build.config.counters ?? {};
  const conditions = build.config.conditions ?? [];
  const weaponSet = counters.weaponSet === 2 ? 2 : 1;

  // 1. Character.
  const cls = findClass(gd, build.className);
  if (!cls) warnings.push(`Unknown class "${build.className}": no base attributes, life or mana.`);
  const questSpirit = counters.questSpirit ?? CHARACTER.questSpirit.value;
  if (cls) store.add(...characterMods(cls, build.level, questSpirit));

  // 2. Tree.
  const treeNodes = activeTreeNodes(build);
  const start = classStartNode(gd, build.className);
  const check = start !== undefined ? checkTree(gd, { start, nodes: treeNodes }) : { orphans: [], missing: treeNodes.filter((n) => !gd.tree.nodes.has(n)) };
  if (start === undefined && treeNodes.length) warnings.push("No tree start node for this class: tree connections not checked.");
  for (const id of treeNodes) {
    const node = gd.tree.nodes.get(id);
    if (!node) continue;
    // Some nodes read differently per class (Witch's Intelligence start is "Spell and Minion
    // Damage", Sorceress's is "Spell Damage"): same id and links, different stats.
    const view = passiveFor(node, build.className, build.ascendancy);
    store.add(...collector.add(`tree:${view.name}`, view.stats));
    const choice = build.tree.choices?.[id];
    if ("display_passive_attribute_text" in node.stats) {
      const attr = choice !== undefined ? ATTRIBUTE_BY_CHOICE[choice] : undefined;
      if (attr) store.add({ name: attr.name, type: "BASE", value: CHARACTER.attributeNodeValue.value, keywords: [], target: "self", stat: attr.stat, source: `tree:${view.name}` });
      else warnings.push(`Attribute node ${id} has no Str/Dex/Int choice.`);
    } else if (choice !== undefined) {
      const option = gd.tree.nodes.get(choice);
      if (option) {
        const picked = passiveFor(option, build.className, build.ascendancy);
        store.add(...collector.add(`tree:${view.name}: ${picked.name}`, picked.stats));
      }
    }
  }

  // 3. Items.
  // A jewel only counts while its socket is allocated. The mapping (tree.jewels) is optional: the
  // slot name carries the socket hash, so an editor-made "Jewel <node>" with no mapping still works.
  const allocatedJewelNodes = new Set(treeNodes.filter((id) => gd.tree.nodes.get(id)?.kind === "jewel"));
  const jewelAllowed = (slot: string) => allocatedJewelNodes.has(Number(slot.slice(6)));
  // Bonded rune lines only apply with the Shaman's "Wisdom of the Maji" (0.5.5), not with two runes.
  const bondedRunes = treeNodes.some((id) => gd.tree.nodes.get(id)?.stats.ascendancy_shaman_gain_additional_socketable_mods);
  const itemDefences: ItemDefence[] = [];
  let skippedSlots = 0;
  for (const [slot, item] of Object.entries(build.items) as [ItemSlot, BuildItem][]) {
    if (!item) continue;
    if (SKIPPED_SLOTS.test(slot)) {
      skippedSlots++;
      continue;
    }
    if (/^(Weapon|Offhand) [12]$/.test(slot) && !slot.endsWith(String(weaponSet))) continue;
    if (slot.startsWith("Jewel ") && !jewelAllowed(slot)) continue;
    if (!gd.baseItems.has(item.baseId)) warnings.push(`${slot}: unknown base ${item.baseId}.`);
    const unknownMods = item.mods.filter((m) => !gd.mods.has(m.id)).map((m) => m.id);
    if (unknownMods.length) warnings.push(`${slot}: unknown mods ${unknownMods.join(", ")}.`);
    if (item.socketed?.length) {
      const base = gd.baseItems.get(item.baseId);
      for (const runeId of item.socketed) {
        const rune = gd.runes.get(runeId);
        if (!rune) {
          warnings.push(`${slot}: unknown rune ${runeId}.`);
          continue;
        }
        const effect = base ? (rune.byClass[base.itemClass] ?? rune.any) : undefined;
        if (!effect) warnings.push(`${slot}: ${rune.name} has no effect in ${base?.itemClass ?? "this slot"}.`);
      }
    }
    itemDefences.push(addBuildItem(gd, collector, store, slot, item, { bonded: bondedRunes }));
  }
  if (skippedSlots) warnings.push("Flasks and charms only apply while used: not included.");

  // 4. Resolve "per" modifiers with the final attributes.
  const { values } = characterValues(store, build.level, counters, conditions);
  const player = store.resolved(values);
  const ctx = context([], conditions, values);

  // 5a. Spirit reserved by persistent skills.
  let spiritReserved = 0;
  for (const g of build.skills) {
    if (g.active.enabled === false) continue;
    const lvl = levelOf(gd, g.active.skillId, g.active.level);
    spiritReserved += lvl?.reservations?.spirit ?? 0;
  }

  // 5b. Defences.
  const enemyLevel = gd.monsterLevels.size ? gd.monsterLevel(build.config.enemy.level) : undefined;
  // Chaos Inoculation is a behaviour flag on the node, not a stat with a value.
  const chaosInoculation = treeNodes.some((id) => gd.tree.nodes.get(id)?.stats.keystone_chaos_inoculation);
  const ironReflexes = treeNodes.some((id) => gd.tree.nodes.get(id)?.stats.keystone_iron_reflexes);
  const defence = calcDefence(player, ctx, {
    enemy: enemyLevel,
    resistPenalty: counters.resistPenalty,
    spiritReserved,
    maxEvade: gd.constants.get("DefaultMaxEvadeChancePercent"),
    deflectPrevented: gd.constants.get("BasePercentDamageDeflected"),
    chaosInoculation,
    ironReflexes,
  });
  if (defence.spirit < spiritReserved) warnings.push(`Skills reserve ${spiritReserved} spirit but the character has ${defence.spirit}.`);

  // 5c. Skills.
  const enemy: Enemy = {
    resists: Object.fromEntries(Object.entries(build.config.enemy.resists ?? {})) as Partial<Record<DamageType, number>>,
    evasion: build.config.enemy.evasion ?? 0,
  };
  const skills: SkillResult[] = [];
  build.skills.forEach((group, i) => {
    if (group.active.enabled === false) return;
    try {
      const r = calcSkillGroup(gd, collector, player, group, i, build, enemy, conditions, warnings);
      if (r) skills.push(r);
    } catch (e) {
      warnings.push(`Skill ${group.active.skillId}: ${(e as Error).message}`);
    }
  });
  const main = skills.find((s) => s.group === build.mainSkill);
  const included = build.skills.some((g) => g.includeInTotal) ? skills.filter((s) => build.skills[s.group]?.includeInTotal) : main ? [main] : [];
  const totalDps = included.reduce((s, r) => s + r.totalDps, 0);

  if (!opts.quiet) {
    const unverified = unverifiedConstants();
    if (unverified.length) warnings.push(`Not yet checked in game: ${unverified.length} character constants (see defence/constants.ts).`);
  }

  const seen = new Set<string>();
  const notCalculated = collector.unknown().filter((u) => {
    const key = `${u.source}|${u.stat}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Interpreted, but no calculation ever asked for the modifier: it cannot have changed a number, so it
  // belongs in the same list as the stats nobody understood rather than doing nothing in silence.
  const unread: { source: string; stat: string; text: string }[] = [];
  for (const report of collector.reports) {
    for (const s of report.stats) {
      // A passive or an item the player chose that the engine deliberately ignores is still reported:
      // they picked it for a reason. Gem and support plumbing is not — those are not choices.
      if ((s.status === "ignored" || s.status === "metadata") && (report.source.startsWith("tree:") || report.source.startsWith("item:"))) {
        const key = `${report.source}|${s.stat}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unread.push({ source: report.source, stat: s.stat, text: `${gd.translations.describe({ [s.stat]: s.value })[0] ?? s.stat} (not modelled)` });
        continue;
      }
      if ((s.status !== "ok" && s.status !== "conditional") || !s.mods.length) continue;
      const asked = s.mods.some((m) => modReads.has(m.name));
      const applied = s.mods.some((m) => modApplied.has(modKey(m)));
      if (asked && applied) continue;
      const key = `${report.source}|${s.stat}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const why = asked ? "not applied here" : "nothing reads it";
      unread.push({ source: report.source, stat: s.stat, text: `${gd.translations.describe({ [s.stat]: s.value })[0] ?? s.stat} (${why})` });
    }
  }

  return {
    gameVersion: gd.version,
    defence,
    skills,
    main,
    totalDps,
    conditionsAvailable: collector.conditions(),
    notCalculated: [...notCalculated, ...unread].map(({ source, stat, text }) => ({ source, stat, text })),
    treeIssues: { orphans: check.orphans, missing: check.missing },
    warnings,
  };
}

function levelOf(gd: GameData, skillId: string, level: number) {
  const set = gd.skills.get(skillId)?.statSets[0];
  if (!set) return undefined;
  return set.levels.get(level) ?? set.levels.get(Math.max(...set.levels.keys()));
}

function calcSkillGroup(
  gd: GameData,
  collector: StatCollector,
  player: ModStore,
  group: BuildSkillGroup,
  index: number,
  build: Build,
  enemy: Enemy,
  conditions: string[],
  warnings: string[],
): SkillResult | undefined {
  const skill = gd.skills.get(group.active.skillId);
  if (!skill) {
    warnings.push(`Unknown skill ${group.active.skillId}.`);
    return undefined;
  }
  const supports = group.supports.filter((s) => s.enabled !== false);

  if (skill.types.includes("Minion") && !gd.minionsForSkill(skill.id).length) {
    warnings.push(`${skill.name}: no minion data for this skill yet (needs the game data extraction).`);
  }
  if (gd.minionsForSkill(skill.id).length) {
    const r = calcMinionGem(gd, collector, player, {
      skillId: skill.id,
      level: group.active.level,
      supports: supports.map((s) => ({ skillId: s.skillId, level: s.level })),
      // The gem's own level for the minion level unless the group overrides it; the character level
      // is only a fallback for game data that states nothing.
      minionLevel: group.minionLevel,
      playerLevel: build.level,
      count: group.minionCount,
      conditions,
      enemy,
    });
    if (r.minionLevelSource === "assumed") warnings.push(`${skill.name}: no minion level in the game data for gem level ${group.active.level}; using ${r.minionLevel}.`);
    const ctx = context([], conditions);
    const minions = r.minions.map((m) => {
      const variety = gd.monsterVarieties.get(m.id)!;
      const d = minionDefence(gd, variety, m.level, m.store, ctx);
      return {
        id: m.id,
        name: m.name,
        count: m.count,
        level: m.level,
        life: d.life,
        energyShield: d.energyShield,
        armour: d.armour,
        evasion: d.evasion,
        resists: d.resists,
        maxResists: d.maxResists,
        skills: m.skills.map((s) => ({
          name: s.skill,
          dps: s.dps,
          totalDps: s.totalDps,
          averageHit: s.hit.averageHit,
          critChance: s.hit.crit.chance,
          critMultiplier: s.hit.crit.multiplier,
          speed: s.hit.speed.rate,
          ...(s.note ? { note: s.note } : {}),
        })),
      };
    });
    const notes = [...new Set(r.minions.flatMap((m) => m.skills.map((s) => s.note).filter((n): n is string => !!n)))];
    for (const note of notes) warnings.push(`${skill.name}: ${note}.`);
    const best = r.minions.map((m) => m.best).filter((b) => b !== undefined);
    const top = best.reduce<(typeof best)[number] | undefined>((a, b) => (!a || b.totalDps > a.totalDps ? b : a), undefined);
    return {
      group: index,
      name: skill.name,
      hitDps: best.reduce((s, b) => s + b.dps, 0),
      dotDps: 0,
      totalDps: best.reduce((s, b) => s + b.totalDps, 0),
      averageHit: top?.hit.averageHit ?? 0,
      critChance: top?.hit.crit.chance ?? 0,
      critMultiplier: top?.hit.crit.multiplier ?? 1,
      speed: top?.hit.speed.rate ?? 0,
      hitChance: top?.hit.hitChance ?? 100,
      minions,
    };
  }

  // The skill's own stats and its supports apply to this skill only. A support may modify only a skill
  // that carries every type the support asks for (the game's own rule), so an attack support cannot be
  // linked to a spell — that used to halve a spell's DPS instead of being refused.
  const refused = supports.filter((s) => !supportFits(gd, skill.types ?? [], s.skillId));
  if (refused.length) {
    warnings.push(
      `${skill.name}: ${refused.map((s) => gd.skills.get(s.skillId)?.name ?? s.skillId).join(", ")} cannot support this skill (wrong type) and were left out.`,
    );
  }
  const local = new ModStore().add(...player.mods);
  const own: Modifier[] = [
    ...skillStatMods(gd, collector, skill.id, group.active.level, `gem:${skill.name}`),
    ...supports
      .filter((s) => supportFits(gd, skill.types ?? [], s.skillId))
      .flatMap((s) => skillStatMods(gd, collector, s.skillId, s.level, `support:${gd.skills.get(s.skillId)?.name ?? s.skillId}`)),
  ].filter((m) => m.target === "self");
  local.add(...own);

  let hitSkill: HitSkill | undefined;
  if (skill.types.includes("Attack")) hitSkill = weaponAttack(gd, build, skill.id, group.active.level);
  else if (skill.types.includes("Spell")) hitSkill = spellHit(gd, skill.id, group.active.level);
  if (!hitSkill) {
    // An attack with nothing to swing is dropped from the results; say so instead of letting the skill
    // vanish from the list with no reason.
    if (skill.types.includes("Attack")) warnings.push(`${skill.name}: no weapon in the active weapon set, so this attack deals nothing.`);
    return undefined;
  }
  const hit: HitResult = calcHit(local, hitSkill, { conditions, enemy });
  const ailments = calcAilments(local, hit, hitSkill.keywords, { conditions, rules: ailmentRulesFrom(gd.constants) }).filter((a) => a.dps > 0);
  // Skills that deal their damage over time (Contagion) state it per minute in the game data.
  const skillDot = skillDotDps(local, gd, skill.id, group.active.level, enemy, conditions);
  const dotDps = ailments.reduce((sum, a) => sum + a.dps, 0) + skillDot;
  return {
    group: index,
    name: skill.name,
    hitDps: hit.dps,
    dotDps,
    ...(ailments.length ? { dotDuration: Math.max(...ailments.map((a) => a.duration)) } : {}),
    totalDps: hit.dps + dotDps,
    averageHit: hit.averageHit,
    critChance: hit.crit.chance,
    critMultiplier: hit.crit.multiplier,
    speed: hit.speed.rate,
    hitChance: hit.hitChance,
  };
}

/**
 * A skill that deals its own damage over time states it per minute (`base_chaos_damage_to_deal_per_minute`
 * on Contagion). Damage-over-time and the skill's own tags scale it; the enemy's resistance reduces it.
 * Not scaled: duration-based uptime (a refreshed DoT is assumed to keep burning).
 */
function skillDotDps(store: ModStore, gd: GameData, skillId: string, level: number, enemy: Enemy, conditions: string[]): number {
  const skill = gd.skills.get(skillId);
  const row = skill ? levelOf(gd, skillId, level) : undefined;
  if (!skill || !row) return 0;
  const ctx = context(["DamageOverTime", ...skill.types], conditions);
  const spellDot = Boolean(row.stats.spell_damage_modifiers_apply_to_skill_dot);
  let dps = 0;
  for (const t of DAMAGE_TYPES) {
    const perMinute = row.stats[`base_${t.toLowerCase()}_damage_to_deal_per_minute`];
    if (!perMinute) continue;
    const names = ["Damage", `${t}Damage`, ...(spellDot ? ["SpellDamage"] : [])];
    const scale = Math.max(0, 1 + store.sum("INC", names, ctx) / 100) * store.more(names, ctx);
    const resist = enemy.resists?.[t] ?? 0;
    dps += (perMinute / 60) * scale * Math.max(0, 1 - resist / 100);
  }
  return dps;
}

/** Attack with the active weapon set's main hand, through the damage pipeline's weapon model. */
function weaponAttack(gd: GameData, build: Build, skillId: string, level: number): HitSkill | undefined {
  const set = build.config.counters?.weaponSet === 2 ? 2 : 1;
  const slot = `Weapon ${set}` as ItemSlot;
  const item = build.items[slot];
  if (!item || !gd.baseItems.has(item.baseId)) return undefined;
  return attackHit(gd, skillId, level, weaponFromItem(gd, item, slot));
}
