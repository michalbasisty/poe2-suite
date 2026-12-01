import type { GameData, MonsterVariety } from "@poe2/gamedata";
import type { ModStore, Modifier } from "../mods.ts";
import type { StatCollector } from "../sources.ts";
import type { Enemy } from "./hit.ts";
import { calcMinion, type MinionResult } from "./minion.ts";

/**
 * A minion gem as the player socketed it: the summoning skill, its level, its supports.
 * Supports on a minion gem change the minions, so their stats go to the minion's own store.
 */
export interface MinionGemInput {
  skillId: string;
  level: number;
  supports?: { skillId: string; level?: number }[];
  /** Minion level. Not yet derived from the gem (see plan); pass the in-game value. */
  minionLevel: number;
  /** Override how many are alive; default comes from the gem's limit stats. */
  count?: number;
  conditions?: string[];
  enemy?: Enemy;
}

export interface MinionGemResult {
  skill: string;
  minions: MinionResult[];
  /** The gem's minion limit as the game data states it. */
  limit?: number;
  /** Stats from the gem and its supports that the engine couldn't use yet. */
  notCalculated: { source: string; stat: string; text: string }[];
}

/** Stats on one stat set of a skill at a level, interpreted as modifiers. */
export function skillStatMods(gd: GameData, collector: StatCollector, skillId: string, level: number, source: string): Modifier[] {
  const skill = gd.skills.get(skillId);
  const out: Modifier[] = [];
  for (const set of skill?.statSets ?? []) {
    const lvl = set.levels.get(level) ?? set.levels.get(Math.max(...set.levels.keys()));
    if (lvl) out.push(...collector.add(source, lvl.stats));
  }
  return out;
}

/** "base_number_of_zombies_allowed", "skill_desired_initial_amount", ... */
function limitFrom(stats: Record<string, number>): number | undefined {
  for (const [id, v] of Object.entries(stats)) {
    if (/^base_number_of_.*_allowed$/.test(id) || id === "skill_desired_initial_amount" || id === "number_of_minions_allowed") return v;
  }
  return undefined;
}

export function calcMinionGem(gd: GameData, collector: StatCollector, player: ModStore, input: MinionGemInput): MinionGemResult {
  const skill = gd.skills.get(input.skillId);
  if (!skill) throw new Error(`Unknown skill ${input.skillId}`);
  const firstSet = skill.statSets[0];
  const gemStats = firstSet?.levels.get(input.level)?.stats ?? {};
  const limit = limitFrom(gemStats);

  const before = collector.reports.length;
  // The gem's own minion stats ("minion_*") apply to its minions; supports apply to them fully.
  const gemMods = skillStatMods(gd, collector, input.skillId, input.level, `gem:${skill.name}`)
    .filter((m) => m.target === "minion")
    .map((m) => ({ ...m, target: "self" as const }));
  const supportMods = (input.supports ?? []).flatMap((s) => {
    const sup = gd.skills.get(s.skillId);
    return skillStatMods(gd, collector, s.skillId, s.level ?? 1, `support:${sup?.name ?? s.skillId}`).map((m) => ({ ...m, target: "self" as const }));
  });

  const varieties: MonsterVariety[] = gd.minionsForSkill(input.skillId);
  const minions = varieties.map((variety) =>
    calcMinion(gd, {
      variety,
      level: input.minionLevel,
      player,
      extra: [...gemMods, ...supportMods],
      count: input.count ?? limit ?? 1,
      conditions: input.conditions,
      enemy: input.enemy,
    }),
  );

  const notCalculated = collector.reports.slice(before).flatMap((r) =>
    r.stats
      .filter((s) => s.status === "unknown")
      .map((s) => ({ source: r.source, stat: s.stat, text: gd.translations.describe({ [s.stat]: s.value })[0] ?? s.stat })),
  );
  return { skill: skill.name, minions, limit, notCalculated };
}
