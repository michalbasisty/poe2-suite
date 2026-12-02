import type { MonsterVariety } from "./types.ts";

/**
 * Our own extraction: tables read straight from the game's bundles (pathofexile-dat), in the
 * JSON shape its exporter writes: one object per row with "_index" and the requested columns;
 * foreign keys are row indexes into the target table.
 */

export type DatRow = Record<string, unknown> & { _index: number };
export type DatTables = Record<string, DatRow[]>;

/** The tables and columns the extractor asks for. Column names follow poe-tool-dev/dat-schema. */
export const EXTRACT_TABLES = [
  {
    name: "MonsterVarieties",
    columns: ["Id", "Name", "MonsterType", "DamageMultiplier", "LifeMultiplier", "AttackSpeed", "AttackCrit", "GrantedEffects", "MovementSpeed"],
  },
  { name: "MonsterTypes", columns: ["Id", "IsSummoned", "Armour", "Evasion", "EnergyShieldFromLife", "DamageSpread", "MonsterResistances"] },
  { name: "MonsterResistances", columns: ["Id", "Fire1", "Cold1", "Lightning1", "Chaos1"] },
  { name: "DisplayMinionMonsterType", columns: ["Id", "MonsterVarietiesKey"] },
  { name: "GrantedEffects", columns: ["Id"] },
  // ActorLevel: the level of the actor a skill creates (a minion's level) at each gem level.
  { name: "GrantedEffectsPerLevel", columns: ["GrantedEffect", "Level", "ActorLevel", "Cooldown"] },
] as const;

const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const critPercent = (v: number) => Math.round((v > 0 && v < 1 ? v * 100 : v) * 1e4) / 1e4;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export interface ExtractedMinions {
  varieties: MonsterVariety[];
  /** display_minion_monster_type stat value -> variety id. */
  displayTypes: Record<number, string>;
  /** Skill id -> actor (minion) level per gem level, index 0 = gem level 1. 0 where unknown. */
  actorLevels: Record<string, number[]>;
  /** Skill id -> cooldown in seconds: one number when every level has the same, else per gem level. */
  cooldowns: Record<string, number | number[]>;
}

/**
 * Turn the monster tables into MonsterVariety records. Units: multipliers are stored as
 * percent (75 = 0.75), attack speed as milliseconds per attack, damage spread as percent.
 * `checkAgainstSeed` in the extract script compares a few against known values after each run.
 */
export function minionsFromTables(
  t: DatTables,
  opts: { onlyMinions?: boolean; actorLevelSkills?: (skillId: string) => boolean } = {},
): ExtractedMinions {
  const types = t.MonsterTypes ?? [];
  const resists = t.MonsterResistances ?? [];
  const effects = t.GrantedEffects ?? [];
  const varietiesRows = t.MonsterVarieties ?? [];

  const displayTypes: Record<number, string> = {};
  const minionRows = new Set<number>();
  for (const row of t.DisplayMinionMonsterType ?? []) {
    const v = varietiesRows[num(row.MonsterVarietiesKey, -1)];
    if (v) {
      displayTypes[num(row.Id)] = str(v.Id);
      minionRows.add(v._index);
    }
  }

  const varieties: MonsterVariety[] = [];
  for (const row of varietiesRows) {
    const type = types[num(row.MonsterType, -1)];
    if (opts.onlyMinions && !minionRows.has(row._index) && !type?.IsSummoned) continue;
    const res = type ? resists[num(type.MonsterResistances, -1)] : undefined;
    const skills = (Array.isArray(row.GrantedEffects) ? row.GrantedEffects : [])
      .map((i) => str(effects[num(i, -1)]?.Id))
      .filter(Boolean);
    varieties.push({
      id: str(row.Id),
      name: str(row.Name),
      lifeMultiplier: num(row.LifeMultiplier, 100) / 100,
      damageMultiplier: num(row.DamageMultiplier, 100) / 100,
      damageSpread: num(type?.DamageSpread, 20) / 100,
      attackTime: num(row.AttackSpeed, 1000) / 1000,
      // Stored as a fraction in PoE 2 (0.05) and as percent in older data (5).
      critChance: critPercent(num(row.AttackCrit, 5)),
      resists: { fire: num(res?.Fire1), cold: num(res?.Cold1), lightning: num(res?.Lightning1), chaos: num(res?.Chaos1) },
      skills,
      source: "extracted",
    });
  }
  return { varieties, displayTypes, actorLevels: actorLevelsFromTable(t, opts.actorLevelSkills), cooldowns: cooldownsFromTable(t) };
}

/** Cooldowns (ms in the table) from GrantedEffectsPerLevel; monster and minion skills have no other source. */
export function cooldownsFromTable(t: DatTables): Record<string, number | number[]> {
  const effects = t.GrantedEffects ?? [];
  const per: Record<string, number[]> = {};
  for (const row of t.GrantedEffectsPerLevel ?? []) {
    const id = str(effects[num(row.GrantedEffect, -1)]?.Id);
    const level = num(row.Level);
    const ms = num(row.Cooldown);
    if (!id || level < 1 || ms <= 0) continue;
    const levels = (per[id] ??= []);
    while (levels.length < level) levels.push(0);
    levels[level - 1] = ms / 1000;
  }
  const out: Record<string, number | number[]> = {};
  for (const [id, levels] of Object.entries(per)) out[id] = levels.every((v) => v === levels[0]) ? levels[0]! : levels;
  return out;
}

/** Gem level -> actor level for each skill, from GrantedEffectsPerLevel. */
export function actorLevelsFromTable(t: DatTables, keep: (skillId: string) => boolean = () => true): Record<string, number[]> {
  const effects = t.GrantedEffects ?? [];
  const out: Record<string, number[]> = {};
  for (const row of t.GrantedEffectsPerLevel ?? []) {
    const id = str(effects[num(row.GrantedEffect, -1)]?.Id);
    const level = num(row.Level);
    const actor = num(row.ActorLevel);
    if (!id || level < 1 || actor <= 0 || !keep(id)) continue;
    const levels = (out[id] ??= []);
    while (levels.length < level) levels.push(0);
    levels[level - 1] = actor;
  }
  return out;
}

/** Compare extracted values with hand-checked ones; returns readable mismatches. */
export function checkAgainstSeed(extracted: MonsterVariety[], seed: (MonsterVariety & { gameId?: string })[]): string[] {
  const out: string[] = [];
  for (const s of seed) {
    const e = extracted.find((v) => v.id === s.gameId || v.name === s.name);
    if (!e) {
      out.push(`${s.name}: not found in extraction`);
      continue;
    }
    for (const key of ["lifeMultiplier", "damageMultiplier", "damageSpread", "attackTime", "critChance"] as const) {
      if (Math.abs(e[key] - s[key]) > 1e-6) out.push(`${s.name}: ${key} extracted ${e[key]}, expected ${s[key]}`);
    }
  }
  return out;
}

/** Candidate next patch versions after a known one, for probing the patch CDN. */
export function nextPatchCandidates(version: string, depth = 6): string[] {
  const parts = version.split(".").map((p) => parseInt(p, 10) || 0);
  while (parts.length < 4) parts.push(0);
  const out = new Set<string>();
  for (let i = 1; i <= depth; i++) out.add([parts[0], parts[1], parts[2], parts[3]! + i].join("."));
  for (let i = 1; i <= 3; i++) out.add([parts[0], parts[1], parts[2]! + i, 0].join("."), );
  for (let i = 1; i <= 3; i++) for (const last of [0, 1, 2]) out.add([parts[0], parts[1]! + i, 0, last].join("."));
  // 1.0 may restart numbering: 1.0.0.x / 4.0.0.x style.
  for (const major of [1, 4]) for (const last of [0, 1, 2, 3, 4, 5]) out.add([major, 0, 0, last].join("."));
  return [...out];
}

export function patchIndexUrl(version: string): string {
  return `https://patch-poe2.poecdn.com/${version}/Bundles2/_.index.bin`;
}

/** The newest patch we have checked by hand; probing for new patches starts here. */
export const BASELINE_PATCH = "0.5.5.10";

/** Sort patch versions numerically ("0.5.5.10" after "0.5.5.9"). */
export function comparePatches(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Walk forward from a known patch: try each candidate (next hotfix, next minor, 1.0.0.x...)
 * with a HEAD request on its bundle index and follow the first that exists.
 */
export async function findLatestPatch(
  from: string,
  log: (msg: string) => void = () => {},
  exists: (version: string) => Promise<boolean> = async (v) => (await fetch(patchIndexUrl(v), { method: "HEAD" })).ok,
): Promise<string> {
  let current = from;
  for (let round = 0; round < 20; round++) {
    let next: string | undefined;
    for (const candidate of nextPatchCandidates(current)) {
      if (comparePatches(candidate, current) <= 0) continue;
      if (await exists(candidate)) {
        next = candidate;
        break;
      }
    }
    if (!next) return current;
    log(`Found newer patch ${next}`);
    current = next;
  }
  return current;
}

// ---------------------------------------------------------------------------------------------
// Which minions a skill summons

/**
 * The game has no table from a summoning skill to the monsters it creates (the old
 * DisplayMinionMonsterType table is empty in PoE 2, and display_minion_monster_type values are
 * shared by many skills). We match the skill's name and id against player-summoned monster
 * varieties, and take hand-checked links from seed/minion-links.json first.
 */
export interface MinionLinks {
  /** Skill (granted effect) id -> monster variety ids, from the hand-checked list. */
  links: Record<string, string[]>;
  /** Links guessed by name for minion skills not in the list: check these after a patch. */
  guessed: Record<string, string[]>;
  /** Skills that summon a monster the player picks (spectres, tamed beasts). */
  anyMonster: string[];
  /** Minion skills of gems with no link, or whose listed monster is gone from the game. */
  unmatched: string[];
}

const STOP = new Set(["summon", "summons", "player", "players", "minion", "minions", "the", "of", "a", "raise", "raised", "metadata", "monsters", "summoned", "playersummoned", "companion"]);

/** Words of a name or id: split camel case and paths, lower case, crude stem. */
export function nameTokens(text: string): Set<string> {
  const words = text
    .replace(/\{\d+\}/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length > 2 && !STOP.has(w));
  return new Set(words.map((w) => (w.length >= 6 ? w.slice(0, 6) : w.replace(/s$/, ""))));
}

export function linkMinionSkills(t: DatTables, seed: { links?: Record<string, string[]>; anyMonster?: string[] } = {}): MinionLinks {
  const overrides = seed.links ?? {};
  const anyMonster = new Set(seed.anyMonster ?? []);
  const types = t.ActiveSkillType ?? [];
  const actives = t.ActiveSkills ?? [];
  const effects = t.GrantedEffects ?? [];
  const varieties = t.MonsterVarieties ?? [];
  const gemSkills = new Set<number>();
  for (const g of t.SkillGems ?? [])
    for (const e of (g.GemEffects as number[] | undefined) ?? []) {
      const eff = t.GemEffects?.[e];
      if (eff) gemSkills.add(num(eff.GrantedEffect, -1));
    }
  const candidates = varieties
    .filter((v) => /PlayerSummoned|\/Player\/|Player$/i.test(str(v.Id)) && !/Daemon|MonsterMods/i.test(str(v.Id)))
    .map((v) => ({ id: str(v.Id), tokens: new Set([...nameTokens(str(v.Id).split("/").slice(2).join(" ")), ...nameTokens(str(v.Name))]) }));

  const out: MinionLinks = { links: {}, guessed: {}, anyMonster: [...anyMonster], unmatched: [] };
  const known = new Set(varieties.map((v) => str(v.Id)));
  for (const ge of effects) {
    const active = actives[num(ge.ActiveSkill, -1)];
    if (!active) continue;
    const typeIds = ((active.ActiveSkillTypes as number[] | undefined) ?? []).map((k) => str(types[k]?.Id));
    if (!typeIds.includes("CreatesMinion") && !typeIds.includes("CreatesCompanion")) continue;
    const id = str(ge.Id);
    if (anyMonster.has(id)) continue;
    // Monster-only skills (rogue exiles, bosses) are left out: the planner only needs gems.
    if (!overrides[id] && !gemSkills.has(ge._index)) continue;
    if (overrides[id]) {
      const ok = overrides[id]!.filter((v) => known.has(v));
      // A listed monster that is gone from the game means the list needs a look.
      if (ok.length) out.links[id] = ok;
      if (ok.length < overrides[id]!.length) out.unmatched.push(id);
      continue;
    }
    const want = new Set([...nameTokens(id), ...nameTokens(str(active.DisplayedName))]);
    let best = 0;
    let found: string[] = [];
    for (const c of candidates) {
      const score = [...want].filter((w) => c.tokens.has(w)).length;
      if (score > best) {
        best = score;
        found = [c.id];
      } else if (score === best && score > 0) found.push(c.id);
    }
    // Several equally good matches are only trusted when they look like one family (e.g. Rhoa).
    if (best > 0 && found.length <= 6) out.guessed[id] = found;
    else out.unmatched.push(id);
  }
  return out;
}

/**
 * Ask GGG's patch server which patch is live (what the game client does on start). The reply
 * holds the CDN URL, e.g. https://patch-poe2.poecdn.com/0.5.5.10/, as UTF-16 text. Resolves
 * undefined if the server can't be reached (cloud networks often block the port).
 */
export async function latestFromPatchServer(timeoutMs = 10000): Promise<string | undefined> {
  const net = await import("node:net");
  return new Promise((resolveVersion) => {
    let done = false;
    const finish = (v?: string) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolveVersion(v);
    };
    const socket = net.connect({ host: "patch.pathofexile2.com", port: 13060 }, () => socket.write(Buffer.from([1, 7])));
    let buf = Buffer.alloc(0);
    socket.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const v = patchFromServerReply(buf);
      if (v) finish(v);
    });
    socket.on("error", () => finish());
    socket.on("end", () => finish(patchFromServerReply(buf)));
    setTimeout(() => finish(), timeoutMs);
  });
}

/** Find the patch version in a patch server reply (UTF-16 or plain text URL). */
export function patchFromServerReply(buf: Uint8Array): string | undefined {
  const b = Buffer.from(buf);
  for (const text of [b.toString("utf16le"), b.subarray(1).toString("utf16le"), b.toString("latin1")]) {
    const m = /patch-poe2\.poecdn\.com\/(\d+(?:\.\d+){2,4})\//.exec(text);
    if (m) return m[1];
  }
  return undefined;
}