import type { GameData, MonsterVariety } from "@poe2/gamedata";
import { context, ModStore, type Modifier } from "../mods.ts";
import { calcHit, DAMAGE_TYPES, type DamageType, type Enemy, type HitResult, type HitSkill } from "./hit.ts";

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
   * Why this skill is left out of `best`: it deals no damage, or its game data has no cast or attack
   * time so there is no sustained rate to report.
   */
  notChecked?: string;
  /** Shown with the number: how the damage was derived, when it is not fully verified. */
  note?: string;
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
    const set = skill?.statSets[0];
    // A minion's own skills carry their numbers on one or two level rows while the minion itself is
    // much higher level, so take the highest row the skill has rather than the first.
    const row = set ? [...set.levels.entries()].sort((a, b) => a[0] - b[0]).pop()?.[1] : undefined;
    const staticStats = row?.stats ?? {};
    const command = Boolean(staticStats.is_commandable_skill);
    const keywords = [...(skill?.types ?? ["Attack"]), ...(command ? ["Command"] : [])];
    // A skill that deals no damage (a bubble, a well, a buff) must not borrow the minion's plain hit:
    // that gave utility skills DPS and made one of them the "best" skill.
    const noDamage = Boolean(staticStats.base_deal_no_damage);
    // Minion spells and secondary hits carry their own damage numbers; use them instead of the hit.
    const ownBase = ownDamageBase(staticStats);
    const base = ownBase ?? { Physical: { min: damage * (1 - variety.damageSpread), max: damage * (1 + variety.damageSpread) } };
    // How often it can be used: the skill's own cast time for spells, the minion's attack time
    // otherwise. With neither there is no sustained rate (triggered / instant), which must not become
    // an infinite one.
    const rate = ownBase ? (skill?.castTime ? 1 / skill.castTime : 0) : variety.attackTime > 0 ? 1 / variety.attackTime : 0;
    const hit = calcHit(
      store,
      {
        name: skill?.name ?? skillId,
        keywords,
        base: noDamage ? {} : base,
        baseRate: rate || 1,
        baseCrit: ownBase ? (set?.critChance ?? variety.critChance) : variety.critChance,
      },
      { conditions: input.conditions, enemy: input.enemy },
    );
    // A cooldown caps the use rate: base cooldown / (1 + increased cooldown recovery).
    const baseCooldown = gd.cooldown(skillId);
    const cooldown = baseCooldown ? baseCooldown / (1 + store.sum("INC", ["CooldownRecovery"], context(keywords, input.conditions)) / 100) : undefined;
    const raw = noDamage || !rate ? 0 : cooldown ? Math.min(hit.dps, hit.averageHit / cooldown) : hit.dps;
    const dps = Number.isFinite(raw) ? raw : 0;
    return {
      skill: hit.skill,
      hit,
      dps,
      totalDps: dps * input.count,
      command: command || undefined,
      cooldown,
      notChecked: noDamage ? "deals no damage" : rate ? undefined : "no cast or attack time in its game data",
      // Its own numbers are the skill's base row; the game scales them with the minion's level, which is
      // not modelled yet, so this is a first figure rather than the in-game damage.
      note: ownBase ? "its own base damage; scaling with minion level is not verified" : undefined,
    };
  });

  // Prefer a skill whose damage we scale the way the game does. A skill computed from its own base
  // numbers still counts when it is the only thing the minion can hit with, so a minion whose whole
  // kit is such skills reports damage instead of nothing (the note says it is unverified).
  const usable = skills.filter((s) => !s.notChecked);
  const exact = usable.filter((s) => !s.note);
  const pick = (list: MinionSkillResult[]) => list.reduce<MinionSkillResult | undefined>((b, s) => (!b || s.totalDps > b.totalDps ? s : b), undefined);
  const best = pick(exact.length ? exact : usable);
  return { id: variety.id, name: variety.name, level: input.level, count: input.count, defence, skills, best, store };
}

/**
 * The damage a minion skill carries itself, if any. The game prefixes these (`spell_`, `attack_`,
 * `secondary_`) so match on the suffix; the same numbers appear on minion spells and command skills.
 */
function ownDamageBase(stats: Record<string, number>): HitSkill["base"] | undefined {
  const base: HitSkill["base"] = {};
  for (const t of DAMAGE_TYPES) {
    const key = t.toLowerCase();
    const value = (kind: "minimum" | "maximum") => {
      const hit = Object.entries(stats).find(([id]) => id.endsWith(`${kind}_base_${key}_damage`));
      return hit?.[1];
    };
    const min = value("minimum") ?? 0;
    const max = value("maximum") ?? min;
    if (min || max) base[t as DamageType] = { min, max };
  }
  return Object.keys(base).length ? base : undefined;
}
