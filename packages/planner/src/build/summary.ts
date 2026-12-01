import { XMLParser } from "fast-xml-parser";

/** What we can read from a build without running the engine. */
export interface BuildGem {
  nameSpec: string;
  skillId?: string;
  gemId?: string;
  level: number;
  quality: number;
  enabled: boolean;
  /** Set on minion skills: which minion is selected, e.g. "RaisedZombie". */
  skillMinion?: string;
  count?: number;
}

export interface BuildSocketGroup {
  index: number;
  label?: string;
  slot?: string;
  enabled: boolean;
  includeInFullDPS: boolean;
  gems: BuildGem[];
  /** True if any gem in it selects a minion or is a known minion skill. */
  minion: boolean;
}

export interface BuildSummary {
  className?: string;
  ascendancy?: string;
  level: number;
  mainSocketGroup: number;
  /** PlayerStat values PoB saved with the build (stale if the build was saved on an old PoB). */
  savedStats: Record<string, number>;
  /** Minion stats PoB saved, if it saved any. */
  savedMinionStats: Record<string, number>;
  socketGroups: BuildSocketGroup[];
}

const MINION_SKILL_HINT = /\b(raise|summon|skeleton|zombie|spectre|companion|minion|reaver|golem|arsonist|sniper|frost mage|brute|cleric|storm mage|unearth)\b/i;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  isArray: (name) => ["Skill", "Gem", "PlayerStat", "MinionStat", "SkillSet"].includes(name),
});

function bool(v: unknown, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  return v === true || v === "true";
}

function int(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : fallback;
}

function statMap(list: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of (list as Array<Record<string, unknown>> | undefined) ?? []) {
    const name = String(s.stat ?? "");
    const value = int(s.value, NaN);
    if (name && Number.isFinite(value)) out[name] = value;
  }
  return out;
}

export function summarizeBuildXml(xml: string): BuildSummary {
  const doc = parser.parse(xml) as Record<string, any>;
  const root = doc.PathOfBuilding2 ?? doc.PathOfBuilding;
  if (!root) throw new Error("Not a Path of Building build (no PathOfBuilding2 root)");
  const b = root.Build ?? {};

  // Newer builds keep skills in SkillSets; take the active one, else the first.
  const skillsNode = root.Skills ?? {};
  let skills: Array<Record<string, any>> = skillsNode.Skill ?? [];
  const sets: Array<Record<string, any>> = skillsNode.SkillSet ?? [];
  if (sets.length) {
    const active = sets.find((s) => String(s.id) === String(skillsNode.activeSkillSet)) ?? sets[0]!;
    skills = active.Skill ?? [];
  }

  const socketGroups: BuildSocketGroup[] = skills.map((s, i) => {
    const gems: BuildGem[] = (s.Gem ?? []).map((g: Record<string, unknown>) => ({
      nameSpec: String(g.nameSpec ?? ""),
      skillId: g.skillId ? String(g.skillId) : undefined,
      gemId: g.gemId ? String(g.gemId) : undefined,
      level: int(g.level, 1),
      quality: int(g.quality, 0),
      enabled: bool(g.enabled, true),
      skillMinion: g.skillMinion ? String(g.skillMinion) : undefined,
      count: g.count !== undefined ? int(g.count, 1) : undefined,
    }));
    return {
      index: i + 1,
      label: s.label ? String(s.label) : undefined,
      slot: s.slot ? String(s.slot) : undefined,
      enabled: bool(s.enabled, true),
      includeInFullDPS: bool(s.includeInFullDPS, false),
      gems,
      minion: gems.some((g) => g.skillMinion || MINION_SKILL_HINT.test(g.nameSpec)),
    };
  });

  return {
    className: b.className,
    ascendancy: b.ascendClassName && b.ascendClassName !== "None" ? b.ascendClassName : undefined,
    level: int(b.level, 1),
    mainSocketGroup: int(b.mainSocketGroup ?? b.mainSkillIndex, 1),
    savedStats: statMap(b.PlayerStat),
    savedMinionStats: statMap(b.MinionStat),
    socketGroups,
  };
}
