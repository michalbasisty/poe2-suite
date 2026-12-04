import type { GameData, MonsterVariety } from "@poe2/gamedata";
import type { ModStore, Modifier } from "../mods.ts";
import type { StatCollector } from "../sources.ts";
import { isUnmodelled } from "../stats.ts";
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
  /** Override the minion level. Default: the game's level for this gem level. */
  minionLevel?: number;
  /** Used only when the game data has no minion level for this skill (extraction not run). */
  playerLevel?: number;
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
  /** The minion level used, and where it came from. "assumed" means the result needs checking. */
  minionLevel: number;
  minionLevelSource: "input" | "game" | "assumed";
  /** Stats from the gem and its supports that the engine couldn't use yet. */
  notCalculated: { source: string; stat: string; text: string }[];
}

/** Stats on one stat set of a skill at a level, interpreted as modifiers. */
export function skillStatMods(gd: GameData, collector: StatCollector, skillId: string, level: number, source: string, statSet = 0): Modifier[] {
  const set = gd.skills.get(skillId)?.statSets[statSet];
  if (!set) return [];
  const lvl = set.levels.get(level) ?? set.levels.get(Math.max(...set.levels.keys()));
  return lvl ? collector.add(source, lvl.stats, { skill: true }) : [];
}

/**
 * A support may modify only a skill it lists. The game's data mixes two things in a support's types:
 * the skill class it works with (Attack / Spell / Minion, and weapon markers like CrossbowAmmoSkill —
 * hard requirements) and keywords it shares with the skill (Projectile, Melee, …). Requiring every type
 * rejects real supports like Multishot on Fireball; requiring none lets an attack support halve a
 * spell. So: the hard types must match, and the skill must share at least one type.
 */
const HARD_SUPPORT_TYPES = ["Attack", "Spell", "Minion", "CrossbowAmmoSkill"];

export function supportFits(gd: GameData, activeTypes: string[], supportSkillId: string): boolean {
  const sup = gd.skills.get(supportSkillId);
  if (!sup) return false;
  const allowed = sup.types ?? [];
  if (!allowed.length) return true;
  const required = HARD_SUPPORT_TYPES.filter((t) => allowed.includes(t));
  if (required.length && !required.every((t) => activeTypes.includes(t))) return false;
  return allowed.some((t) => activeTypes.includes(t));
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
  // Supports on a minion gem change the minion, not this skill, so they are not type-checked against the
  // summon skill: Brutality lists Attack/Melee while "Raise Zombie" is a spell, yet it does modify the
  // zombies' attacks. Player skills are checked in calcBuild, where the linked skill is the target.
  const supportMods = (input.supports ?? []).flatMap((s) => {
    const sup = gd.skills.get(s.skillId);
    return skillStatMods(gd, collector, s.skillId, s.level ?? 1, `support:${sup?.name ?? s.skillId}`).map((m) => ({ ...m, target: "self" as const }));
  });

  const fromGame = gd.minionLevelFor(input.skillId, input.level);
  const [minionLevel, minionLevelSource] =
    input.minionLevel !== undefined
      ? [input.minionLevel, "input" as const]
      : fromGame !== undefined
        ? [fromGame, "game" as const]
        : [input.playerLevel ?? 1, "assumed" as const];

  const varieties: MonsterVariety[] = gd.minionsForSkill(input.skillId);
  const minions = varieties.map((variety) =>
    calcMinion(gd, {
      variety,
      level: minionLevel,
      player,
      extra: [...gemMods, ...supportMods],
      count: input.count ?? limit ?? 1,
      conditions: input.conditions,
      enemy: input.enemy,
    }),
  );

  const notCalculated = collector.reports.slice(before).flatMap((r) =>
    r.stats
      .filter((s) => s.status === "unknown" || isUnmodelled(s))
      .map((s) => ({ source: r.source, stat: s.stat, text: gd.translations.describe({ [s.stat]: s.value })[0] ?? s.stat })),
  );
  return { skill: skill.name, minions, limit, minionLevel, minionLevelSource, notCalculated };
}
