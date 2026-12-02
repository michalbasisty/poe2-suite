import type { GameData, MonsterVariety } from "@poe2/gamedata";
import { context, ModStore, type Modifier } from "../mods.ts";
import { calcHit, type Enemy, type HitResult } from "./hit.ts";

/**
 * Minions are first-class: each minion is its own actor with its own ModStore, built from
 *   monster level table x variety multipliers  (game data)
 *   + every "Minions ..." modifier the player has (tree, items, gems)
 *   + the minion stats on the summoning gem and its supports.
 * Then the same hit pipeline as the player runs for each of the minion's skills.
 */

export interface MinionInput {
  variety: MonsterVariety;
  level: number;
  /** Player modifiers; the ones targeting minions are taken. */
  player: ModStore;
  /** Modifiers from the summoning gem / supports that apply to the minion itself. */
  extra?: Modifier[];
  /** How many are alive. */
  count: number;
  conditions?: string[];
  enemy?: Enemy;
}

export interface MinionDefence {
  life: number;
  lifeIncreased: number;
  lifeMore: number;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  movementSpeed: number;
}

export interface MinionSkillResult {
  skill: string;
  hit: HitResult;
  /** One minion. */
  dps: number;
  /** All of them. */
  totalDps: number;
  /** Used through a Command skill ("is_commandable_skill"); gets "Command" stats. */
  command?: boolean;
  /** Seconds, after cooldown recovery. The skill can't be used more often than this. */
  cooldown?: number;
  /**
   * Set when the skill has its own damage numbers we don't scale yet (minion spells and
   * secondary hits). Its damage here is the minion's plain hit, so it is left out of `best`.
   */
  notChecked?: string;
}

export interface MinionResult {
  id: string;
  name: string;
  level: number;
  count: number;
  defence: MinionDefence;
  skills: MinionSkillResult[];
  best?: MinionSkillResult;
  store: ModStore;
}

export function calcMinion(gd: GameData, input: MinionInput): MinionResult {
  const { variety } = input;
  const store = new ModStore().add(...input.player.forMinions(), ...(input.extra ?? []));
  const levelStats = gd.monsterLevel(input.level);
  const ctx = context([], input.conditions);

  const lifeIncreased = store.sum("INC", ["Life"], ctx);
  const lifeMore = store.more(["Life"], ctx);
  const life = (levelStats.allyLife * variety.lifeMultiplier + store.sum("BASE", ["Life"], ctx)) * (1 + lifeIncreased / 100) * lifeMore;
  const res = (n: string, base: number) => base + store.sum("BASE", [`${n}Resist`], ctx) + (n !== "Chaos" ? store.sum("BASE", ["ElementalResist"], ctx) : 0);
  const defence: MinionDefence = {
    life,
    lifeIncreased,
    lifeMore,
    resists: {
      fire: res("Fire", variety.resists.fire),
      cold: res("Cold", variety.resists.cold),
      lightning: res("Lightning", variety.resists.lightning),
      chaos: res("Chaos", variety.resists.chaos),
    },
    movementSpeed: (1 + store.sum("INC", ["MovementSpeed"], ctx) / 100) * store.more(["MovementSpeed"], ctx),
  };

  const damage = levelStats.physicalDamage * variety.damageMultiplier;
  // Minion accuracy comes from the level table unless modified.
  store.add({ name: "Accuracy", type: "BASE", value: levelStats.accuracy, keywords: [], target: "self", stat: "monster_level_accuracy", source: `monster level ${input.level}` });

  const skills: MinionSkillResult[] = variety.skills.map((skillId) => {
    const skill = gd.skills.get(skillId);
    const staticStats = skill?.statSets[0]?.levels.values().next().value?.stats ?? {};
    const command = Boolean(staticStats.is_commandable_skill);
    const keywords = [...(skill?.types ?? ["Attack"]), ...(command ? ["Command"] : [])];
    const ownDamage = Object.keys(staticStats).some((id) => /(minimum|maximum)_base_\w+_damage$/.test(id));
    const hit = calcHit(
      store,
      {
        name: skill?.name ?? skillId,
        keywords,
        base: { Physical: { min: damage * (1 - variety.damageSpread), max: damage * (1 + variety.damageSpread) } },
        baseRate: 1 / variety.attackTime,
        baseCrit: variety.critChance,
      },
      { conditions: input.conditions, enemy: input.enemy },
    );
    // A cooldown caps the use rate: base cooldown / (1 + increased cooldown recovery).
    const baseCooldown = gd.cooldown(skillId);
    const cooldown = baseCooldown ? baseCooldown / (1 + store.sum("INC", ["CooldownRecovery"], context(keywords, input.conditions)) / 100) : undefined;
    const dps = cooldown ? Math.min(hit.dps, hit.averageHit / cooldown) : hit.dps;
    return {
      skill: hit.skill,
      hit,
      dps,
      totalDps: dps * input.count,
      command: command || undefined,
      cooldown,
      notChecked: ownDamage ? "uses its own damage numbers, which aren't scaled to minion level yet" : undefined,
    };
  });

  const best = skills.filter((s) => !s.notChecked).reduce<MinionSkillResult | undefined>((b, s) => (!b || s.totalDps > b.totalDps ? s : b), undefined);
  return { id: variety.id, name: variety.name, level: input.level, count: input.count, defence, skills, best, store };
}
