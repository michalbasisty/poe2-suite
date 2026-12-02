import type { GameData } from "@poe2/gamedata";
import type { Build, BuildItem, BuildResult, BuildSkillGroup, ItemSlot, SkillResult } from "../build.ts";
import { context, ModStore, type Modifier } from "../mods.ts";
import { checkTree, StatCollector } from "../sources.ts";
import { characterMods, characterValues, classStartNode, findClass } from "../defence/character.ts";
import { CHARACTER, unverifiedConstants } from "../defence/constants.ts";
import { calcDefence } from "../defence/defence.ts";
import { addBuildItem, type ItemDefence } from "../defence/items.ts";
import { minionDefence } from "../defence/minion.ts";
import { calcMinionGem, skillStatMods } from "./gems.ts";
import { calcHit, DAMAGE_TYPES, type DamageType, type Enemy, type HitResult, type HitSkill } from "./hit.ts";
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

export function calcBuild(gd: GameData, build: Build, opts: CalcBuildOptions = {}): BuildResult {
  const warnings: string[] = [];
  const collector = new StatCollector(gd);
  const store = new ModStore();
  const counters = build.config.counters ?? {};
  const conditions = build.config.conditions ?? [];
  const weaponSet = counters.weaponSet === 2 ? 2 : 1;

  // 1. Character.
  const cls = findClass(gd, build.className);
  if (!cls) warnings.push(`Unknown class "${build.className}": no base attributes, life or mana.`);
  const questSpirit = counters.questSpirit ?? CHARACTER.questSpirit.value;
  if (cls) store.add(...characterMods(cls, build.level, questSpirit));

  // 2. Tree.
  const treeNodes = [...build.tree.nodes, ...((weaponSet === 2 ? build.tree.weaponSet2 : build.tree.weaponSet1) ?? [])];
  const start = classStartNode(gd, build.className);
  const check = start !== undefined ? checkTree(gd, { start, nodes: treeNodes }) : { orphans: [], missing: treeNodes.filter((n) => !gd.tree.nodes.has(n)) };
  if (start === undefined && treeNodes.length) warnings.push("No tree start node for this class: tree connections not checked.");
  for (const id of treeNodes) {
    const node = gd.tree.nodes.get(id);
    if (!node) continue;
    store.add(...collector.add(`tree:${node.name}`, node.stats));
    const choice = build.tree.choices?.[id];
    if ("display_passive_attribute_text" in node.stats) {
      const attr = choice !== undefined ? ATTRIBUTE_BY_CHOICE[choice] : undefined;
      if (attr) store.add({ name: attr.name, type: "BASE", value: CHARACTER.attributeNodeValue.value, keywords: [], target: "self", stat: attr.stat, source: `tree:${node.name}` });
      else warnings.push(`Attribute node ${id} has no Str/Dex/Int choice.`);
    } else if (choice !== undefined) {
      const option = gd.tree.nodes.get(choice);
      if (option) store.add(...collector.add(`tree:${node.name}: ${option.name}`, option.stats));
    }
  }

  // 3. Items.
  const jewelSlots = build.tree.jewels ? new Set(Object.entries(build.tree.jewels).filter(([sock]) => treeNodes.includes(Number(sock))).map(([, slot]) => slot)) : undefined;
  const itemDefences: ItemDefence[] = [];
  let skippedSlots = 0;
  for (const [slot, item] of Object.entries(build.items) as [ItemSlot, BuildItem][]) {
    if (!item) continue;
    if (SKIPPED_SLOTS.test(slot)) {
      skippedSlots++;
      continue;
    }
    if (/^(Weapon|Offhand) [12]$/.test(slot) && !slot.endsWith(String(weaponSet))) continue;
    if (slot.startsWith("Jewel ") && jewelSlots && !jewelSlots.has(slot)) continue;
    if (!gd.baseItems.has(item.baseId)) warnings.push(`${slot}: unknown base ${item.baseId}.`);
    const unknownMods = item.mods.filter((m) => !gd.mods.has(m.id)).map((m) => m.id);
    if (unknownMods.length) warnings.push(`${slot}: unknown mods ${unknownMods.join(", ")}.`);
    if (item.socketed?.length) warnings.push(`${slot}: socketed runes / soul cores are not calculated yet.`);
    itemDefences.push(addBuildItem(gd, collector, store, slot, item));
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
  const defence = calcDefence(player, ctx, { enemy: enemyLevel, resistPenalty: counters.resistPenalty, spiritReserved });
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

  return {
    gameVersion: gd.version,
    defence,
    skills,
    main,
    totalDps,
    conditionsAvailable: collector.conditions(),
    notCalculated: notCalculated.map(({ source, stat, text }) => ({ source, stat, text })),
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
    const minionLevel = group.minionLevel ?? build.level;
    if (group.minionLevel === undefined) warnings.push(`${skill.name}: minion level not set, using character level ${build.level}.`);
    const r = calcMinionGem(gd, collector, player, {
      skillId: skill.id,
      level: group.active.level,
      supports: supports.map((s) => ({ skillId: s.skillId, level: s.level })),
      minionLevel,
      count: group.minionCount,
      conditions,
      enemy,
    });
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
        })),
      };
    });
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

  // The skill's own stats and its supports apply to this skill only.
  const local = new ModStore().add(...player.mods);
  const own: Modifier[] = [
    ...skillStatMods(gd, collector, skill.id, group.active.level, `gem:${skill.name}`),
    ...supports.flatMap((s) => skillStatMods(gd, collector, s.skillId, s.level, `support:${gd.skills.get(s.skillId)?.name ?? s.skillId}`)),
  ].filter((m) => m.target === "self");
  local.add(...own);

  let hitSkill: HitSkill | undefined;
  if (skill.types.includes("Attack")) hitSkill = weaponAttack(gd, build, skill.name, skill.types);
  else if (skill.types.includes("Spell")) hitSkill = spellHit(gd, skill.id, group.active.level);
  if (!hitSkill) return undefined;
  const hit: HitResult = calcHit(local, hitSkill, { conditions, enemy });
  return {
    group: index,
    name: skill.name,
    hitDps: hit.dps,
    dotDps: 0,
    totalDps: hit.dps,
    averageHit: hit.averageHit,
    critChance: hit.crit.chance,
    critMultiplier: hit.crit.multiplier,
    speed: hit.speed.rate,
    hitChance: hit.hitChance,
  };
}

/**
 * Plain weapon attack from the main-hand base and its local mods. Placeholder until stream A's
 * weapon pipeline (attack damage scaling per skill, dual wield, quality) replaces it.
 */
function weaponAttack(gd: GameData, build: Build, name: string, keywords: string[]): HitSkill | undefined {
  const set = build.config.counters?.weaponSet === 2 ? 2 : 1;
  const item = build.items[`Weapon ${set}` as ItemSlot];
  const base = item ? gd.baseItems.get(item.baseId) : undefined;
  const num = (k: string) => {
    const p = base?.properties[k];
    return typeof p === "number" ? p : (p?.max ?? 0);
  };
  if (!item || !base || !num("attack_time")) return undefined;
  const local = new ModStore();
  const collector = new StatCollector(gd);
  local.add(...collector.add("local", Object.fromEntries(item.mods.flatMap((m) => (gd.mods.get(m.id)?.stats ?? []).map((s, i) => [s.id, m.values?.[i] ?? s.max])))));
  const ctx = context([]);
  const physInc = local.sum("INC", ["LocalPhysicalDamage"], ctx) + (item.quality ?? 0);
  const out: HitSkill["base"] = {};
  for (const t of DAMAGE_TYPES) {
    const baseMin = t === "Physical" ? num("physical_damage_min") : 0;
    const baseMax = t === "Physical" ? num("physical_damage_max") : 0;
    const min = baseMin + local.sum("BASE", [`Local${t}Min`], ctx);
    const max = baseMax + local.sum("BASE", [`Local${t}Max`], ctx);
    if (min + max <= 0) continue;
    const f = t === "Physical" ? 1 + physInc / 100 : 1;
    out[t] = { min: min * f, max: max * f };
  }
  const time = num("attack_time") / 1000;
  return {
    name,
    keywords: ["Attack", ...keywords],
    base: out,
    baseRate: (1 / time) * (1 + local.sum("INC", ["LocalAttackSpeed"], ctx) / 100),
    baseCrit: (num("critical_strike_chance") / 100) * (1 + local.sum("INC", ["LocalCritChance"], ctx) / 100) + local.sum("BASE", ["LocalCritChance"], ctx),
  };
}
