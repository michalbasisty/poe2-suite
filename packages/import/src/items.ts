import type { BuildItem } from "@poe2/engine";
import type { BaseItem, GameData, Mod } from "@poe2/gamedata";
import { StatMatcher, type LineMatch, type StatReading } from "./statmatch.ts";

/**
 * Turns an item's mod lines (from the game's Ctrl+C text, a PoB item or GGG's JSON) into mod
 * ids with rolled values, so the engine works on the same ids as items made in the planner.
 * Lines are read with the game's stat descriptions, then matched to mods that can roll on the
 * base. Anything left over is kept as raw stats (extraStats) and reported, never dropped.
 */

export type LineKind = NonNullable<BuildItem["mods"][number]["kind"]>;

export interface ItemLine {
  text: string;
  kind: LineKind;
  /**
   * Lines of one mod, from the advanced copy (Ctrl+Alt+C) headers: same number = same mod.
   * With it the mod's affix name and prefix/suffix are known and merged lines never happen.
   */
  modGroup?: number;
  affixName?: string;
  affixType?: "prefix" | "suffix" | "implicit" | "unique" | "corrupted";
}

export interface ItemInput {
  /** Base type name ("Expert Hexer's Robe"), or the full magic item name. */
  baseName: string;
  rarity: BuildItem["rarity"];
  name?: string;
  itemLevel?: number;
  quality?: number;
  corrupted?: boolean;
  lines: ItemLine[];
  /** Socketed rune / soul core names. */
  socketed?: string[];
}

export interface ItemImport {
  item?: BuildItem;
  /** Lines no stat description matched (flavour text, "Grants Skill", new wording). */
  unreadLines: ItemLine[];
  /** Lines read into stats but not matched to a mod: kept in extraStats. */
  modlessLines: ItemLine[];
  warnings: string[];
}

interface ModGroup {
  ids: string[];
  ranges: Record<string, { lo: number; hi: number }>;
}

interface Candidate {
  mod: Mod;
  groups: ModGroup[];
  /** Mod stats no description shows, filled with their fixed value. */
  hidden: Record<string, number>;
}

const EXPLICIT_DOMAINS = new Set(["item", "flask", "misc", "desecrated", "crafted", "jewel", "abyss_jewel"]);
const EPS = 1e-6;

export class ItemResolver {
  readonly matcher: StatMatcher;
  private candidatesByStat = new Map<string, Candidate[]>();
  private basesByLength: BaseItem[];

  constructor(readonly gd: GameData) {
    this.matcher = new StatMatcher(gd.translations.list);
    for (const mod of gd.mods.values()) {
      if (!EXPLICIT_DOMAINS.has(mod.domain)) continue;
      const c = this.candidate(mod);
      if (!c) continue;
      for (const g of c.groups) {
        const key = g.ids[0]!;
        const list = this.candidatesByStat.get(key);
        if (list) list.push(c);
        else this.candidatesByStat.set(key, [c]);
      }
    }
    this.basesByLength = [...gd.baseItemsByName.values()].sort((a, b) => b.name.length - a.name.length);
  }

  private candidate(mod: Mod): Candidate | undefined {
    const groups = new Map<unknown, ModGroup>();
    const hidden: Record<string, number> = {};
    for (const s of mod.stats) {
      const t = this.gd.translations.get(s.id);
      const shown = t?.variants.some((v) => v.text.trim());
      if (!t || !shown) {
        hidden[s.id] = s.min;
        continue;
      }
      let g = groups.get(t);
      if (!g) groups.set(t, (g = { ids: [], ranges: {} }));
      g.ids.push(s.id);
      g.ranges[s.id] = { lo: Math.min(s.min, s.max), hi: Math.max(s.min, s.max) };
    }
    if (!groups.size) return undefined;
    return { mod, groups: [...groups.values()], hidden };
  }

  /** Base item by exact name, or the longest base name inside a magic item's name. */
  findBase(name: string): BaseItem | undefined {
    const exact = this.gd.baseItemsByName.get(name);
    if (exact) return exact;
    return this.basesByLength.find((b) => b.name && name.includes(b.name));
  }

  /** Can this mod roll on the base (first matching spawn tag decides, as in the game)? */
  private canSpawn(mod: Mod, base: BaseItem | undefined): boolean {
    if (!base || !mod.spawnWeights.length) return true;
    for (const w of mod.spawnWeights) if (base.tags.includes(w.tag)) return w.weight > 0;
    return false;
  }

  private pool(kind: LineKind, rarity: BuildItem["rarity"], base: BaseItem | undefined, mod: Mod): number | undefined {
    // Lower = preferred. undefined = not allowed for this kind of line.
    const gen = mod.generation;
    if (kind === "implicit") {
      if (base?.implicits.includes(mod.id)) return 0;
      if (gen === "corrupted") return 1;
      if (gen === "implicit" || gen === "unique") return 2;
      return undefined;
    }
    if (kind === "enchant" || kind === "rune") return gen === "enchantment" ? 0 : 3;
    if (rarity === "Unique") return gen === "unique" ? 0 : undefined;
    if (gen !== "prefix" && gen !== "suffix" && gen !== "essence") return undefined;
    if (!this.canSpawn(mod, base)) return undefined;
    if (kind === "desecrated") return mod.domain === "desecrated" ? 0 : 1;
    if (kind === "crafted") return mod.domain === "crafted" ? 0 : 1;
    return mod.domain === "desecrated" ? 1 : 0;
  }

  /** Does a reading give this group's stats within the mod's ranges (and nothing else)? */
  private fits(reading: StatReading, g: ModGroup): boolean {
    for (const id of g.ids) {
      const v = reading.values[id];
      const r = g.ranges[id]!;
      if (v === undefined) return false;
      if (v < r.lo - EPS || v > r.hi + EPS) return false;
    }
    for (const [id, v] of Object.entries(reading.values)) if (!g.ids.includes(id) && v !== 0) return false;
    return true;
  }

  resolve(input: ItemInput): ItemImport {
    const warnings: string[] = [];
    const base = this.findBase(input.baseName);
    if (!base) warnings.push(`Unknown base "${input.baseName}"`);
    const unreadLines: ItemLine[] = [];
    const modlessLines: ItemLine[] = [];

    // Read lines per kind (and per advanced-copy mod), so a multi-line description never spans two.
    const matched: Slot[] = [];
    const chunks = new Map<string, ItemLine[]>();
    for (const l of input.lines) {
      const key = `${l.kind}|${l.modGroup ?? ""}`;
      const list = chunks.get(key);
      if (list) list.push(l);
      else chunks.set(key, [l]);
    }
    for (const list of chunks.values()) {
      const first = list[0]!;
      for (const m of this.matcher.matchLines(list.map((l) => l.text))) {
        if (!m.readings.length) m.lines.forEach((text) => unreadLines.push({ ...first, text }));
        else matched.push({ match: m, kind: first.kind, modGroup: first.modGroup, affixName: first.affixName, affixType: first.affixType });
      }
    }

    const state: SolveState = { input, base, matched, mods: [], usedGroups: new Set(), splitWarned: false };
    this.solveAdvanced(state);
    this.solveExact(state);
    this.solveMerged(state);
    if (state.splitWarned) warnings.push("Some lines are two mods added together; the split between them is an estimate");

    // Leftovers: keep the stats (first reading) so the engine still sees them.
    const extraStats: Record<string, number> = {};
    for (const m of matched) {
      if (m.owner) continue;
      m.match.lines.forEach((text) => modlessLines.push({ text, kind: m.kind }));
      const r = m.match.readings[0]!;
      for (const [id, v] of Object.entries(r.values)) if (v !== 0) extraStats[id] = (extraStats[id] ?? 0) + v;
    }
    if (modlessLines.length) warnings.push(`${modlessLines.length} line(s) kept as raw stats, no matching mod: ${modlessLines.map((l) => l.text).join("; ")}`);

    const socketed = (input.socketed ?? []).map((n) => this.findBase(n)?.id).filter((x): x is string => !!x);
    if (!base) return { unreadLines, modlessLines, warnings };
    const item: BuildItem = {
      baseId: base.id,
      rarity: input.rarity,
      mods: state.mods.map((m) => ({ id: m.c.mod.id, values: m.values, kind: m.kind })),
    };
    if (input.name) item.name = input.name;
    if (input.rarity === "Unique" && input.name) item.uniqueName = input.name;
    if (input.itemLevel !== undefined) item.itemLevel = input.itemLevel;
    if (input.quality !== undefined) item.quality = input.quality;
    if (input.corrupted) item.corrupted = true;
    if (Object.keys(extraStats).length) item.extraStats = extraStats;
    if (socketed.length) item.socketed = socketed;
    return { item, unreadLines, modlessLines, warnings };
  }

  /** Candidate mods for a set of lines, allowed for their kind, best first. */
  private candidates(state: SolveState, slots: Slot[]): { c: Candidate; pref: number; kind: LineKind }[] {
    const out: { c: Candidate; pref: number; kind: LineKind }[] = [];
    const seen = new Set<string>();
    for (const m of slots) {
      for (const r of m.match.readings) {
        for (const id of Object.keys(r.values)) {
          for (const c of this.candidatesByStat.get(id) ?? []) {
            const key = `${c.mod.id}|${m.kind}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const pref = this.pool(m.kind, state.input.rarity, state.base, c.mod);
            if (pref !== undefined) out.push({ c, pref, kind: m.kind });
          }
        }
      }
    }
    // Hybrid mods first (they need all their lines), then preferred pools, then higher tiers.
    out.sort((a, b) => b.c.groups.length - a.c.groups.length || a.pref - b.pref || b.c.mod.requiredLevel - a.c.mod.requiredLevel);
    return out;
  }

  private exclusive(state: SolveState, kind: LineKind): boolean {
    return (kind === "explicit" || kind === "fractured" || kind === "desecrated" || kind === "crafted") && state.input.rarity !== "Unique";
  }

  private allowed(state: SolveState, c: Candidate, kind: LineKind): boolean {
    if (c.mod.requiredLevel > (state.input.itemLevel ?? 100) && kind !== "implicit") return false;
    return !(this.exclusive(state, kind) && c.mod.groups.some((g) => state.usedGroups.has(g)));
  }

  private accept(state: SolveState, c: Candidate, kind: LineKind, picks: { slot: Slot; reading: StatReading }[]): ModPick {
    const values = c.mod.stats.map((s) => {
      for (const p of picks) if (s.id in p.reading.values) return p.reading.values[s.id]!;
      return c.hidden[s.id] ?? s.min;
    });
    const pick: ModPick = { c, kind, values };
    picks.forEach((p) => (p.slot.owner = pick));
    if (this.exclusive(state, kind)) c.mod.groups.forEach((g) => state.usedGroups.add(g));
    state.mods.push(pick);
    return pick;
  }

  /** Advanced copy: each header's lines are exactly one mod, named. */
  private solveAdvanced(state: SolveState): void {
    const groups = new Map<number, Slot[]>();
    for (const m of state.matched) {
      if (m.modGroup === undefined) continue;
      const list = groups.get(m.modGroup);
      if (list) list.push(m);
      else groups.set(m.modGroup, [m]);
    }
    for (const slots of groups.values()) {
      const head = slots[0]!;
      const named = this.candidates(state, slots).filter(
        ({ c }) =>
          c.groups.length === slots.length &&
          (!head.affixName || c.mod.name === head.affixName || head.affixType === "implicit" || head.affixType === "unique") &&
          (!head.affixType || head.affixType === "implicit" || head.affixType === "unique" || c.mod.generation === head.affixType || c.mod.generation === "essence"),
      );
      for (const { c, kind } of named) {
        const picks = this.assign(c, slots);
        if (picks) {
          this.accept(state, c, kind, picks);
          break;
        }
      }
    }
  }

  /** Each of the mod's stat groups on its own line, values inside the mod's ranges. */
  private assign(c: Candidate, slots: Slot[]): { slot: Slot; reading: StatReading }[] | undefined {
    const picks: { slot: Slot; reading: StatReading }[] = [];
    for (const g of c.groups) {
      const hit = slots.find((m) => !m.owner && !picks.some((p) => p.slot === m) && m.match.readings.some((r) => this.fits(r, g)));
      if (!hit) return undefined;
      picks.push({ slot: hit, reading: hit.match.readings.find((r) => this.fits(r, g))! });
    }
    return picks;
  }

  private solveExact(state: SolveState): void {
    const open = state.matched.filter((m) => !m.owner);
    for (const { c, kind } of this.candidates(state, open)) {
      if (!this.allowed(state, c, kind)) continue;
      const picks = this.assign(
        c,
        open.filter((m) => m.kind === kind),
      );
      if (picks) this.accept(state, c, kind, picks);
    }
  }

  /**
   * The game adds identical stats from two mods into one line (a hybrid and a plain mod of the
   * same stat). For each line left over, look for a hybrid mod plus a plain mod that add up to
   * it; the hybrid's other lines may be free or already given to a plain mod we then split.
   */
  private solveMerged(state: SolveState): void {
    for (const left of state.matched) {
      if (left.owner) continue;
      const cands = this.candidates(state, [left]);
      const hybrids = cands.filter((x) => x.c.groups.length >= 2 && x.kind === left.kind);
      const singles = cands.filter((x) => x.c.groups.length === 1 && x.kind === left.kind);
      let solved = false;
      for (const h of hybrids) {
        if (solved || !this.allowed(state, h.c, h.kind)) continue;
        for (const reading of left.match.readings) {
          const gI = h.c.groups.find((g) => sameIds(reading, g));
          if (!gI) continue;
          // The other groups: a free line that fits, or a line owned by a plain mod we can split.
          const plan: { g: ModGroup; slot: Slot; reading: StatReading; take?: number; from?: ModPick; tier?: Candidate }[] = [];
          for (const g of h.c.groups) {
            if (g === gI) continue;
            const free = state.matched.find((m) => !m.owner && m !== left && m.kind === left.kind && m.match.readings.some((r) => this.fits(r, g)));
            if (free) {
              plan.push({ g, slot: free, reading: free.match.readings.find((r) => this.fits(r, g))! });
              continue;
            }
            const owned = state.matched.find((m) => m.owner && m.owner.c.groups.length === 1 && m.kind === left.kind && m.match.readings.some((r) => sameIds(r, g)));
            const r = owned?.match.readings.find((x) => sameIds(x, g));
            const id = g.ids.length === 1 ? g.ids[0]! : undefined;
            if (!owned || !r || !id) break;
            // The plain mod may be a lower tier than the one picked for the whole value.
            const family = owned.owner!.c.mod.groups.join(",");
            const tiers = [owned.owner!.c, ...this.candidates(state, [owned]).map((x) => x.c)].filter(
              (c) => c.groups.length === 1 && c.mod.groups.join(",") === family && c.mod.requiredLevel <= (state.input.itemLevel ?? 100),
            );
            let take: number | undefined;
            let tier: Candidate | undefined;
            for (const t of tiers) {
              const range = t.groups[0]!.ranges[id];
              take = range && splitFor(r.values[id]!, g.ranges[id]!, range);
              if (take !== undefined) {
                tier = t;
                break;
              }
            }
            if (take === undefined || !tier) break;
            plan.push({ g, slot: owned, reading: r, take, from: owned.owner, tier });
          }
          if (plan.length !== h.c.groups.length - 1) continue;
          // This line: the hybrid alone, or the hybrid plus a plain mod.
          const id = gI.ids.length === 1 ? gI.ids[0]! : undefined;
          let single: (typeof singles)[number] | undefined;
          let take: number | undefined;
          if (this.fits(reading, gI)) take = id ? reading.values[id] : undefined;
          else if (id) {
            for (const s of singles) {
              if (!this.allowed(state, s.c, s.kind) || s.c.mod.groups.some((g) => h.c.mod.groups.includes(g))) continue;
              const r = s.c.groups[0]!.ranges[id];
              const t = r && splitFor(reading.values[id]!, gI.ranges[id]!, r);
              if (t !== undefined) {
                single = s;
                take = t;
                break;
              }
            }
          }
          if (id && take === undefined) continue;
          // Apply: hybrid values from each line, plain mods get the remainder.
          const hv: Record<string, number> = {};
          for (const p of plan) {
            for (const i of p.g.ids) hv[i] = p.take ?? p.reading.values[i]!;
            if (p.from) {
              if (p.tier) p.from.c = p.tier;
              const idx = p.from.c.mod.stats.findIndex((s) => s.id === p.g.ids[0]);
              p.from.values[idx] = p.reading.values[p.g.ids[0]!]! - p.take!;
              state.splitWarned = true;
            }
          }
          for (const i of gI.ids) hv[i] = i === id ? take! : reading.values[i]!;
          const pick = this.accept(state, h.c, h.kind, []);
          pick.values = h.c.mod.stats.map((s) => hv[s.id] ?? h.c.hidden[s.id] ?? s.min);
          plan.forEach((p) => (p.slot.owner ??= pick));
          left.owner = pick;
          if (single && id) {
            const sp = this.accept(state, single.c, single.kind, []);
            sp.values = single.c.mod.stats.map((s) => (s.id === id ? reading.values[id]! - take! : (single.c.hidden[s.id] ?? s.min)));
            state.splitWarned = true;
          }
          solved = true;
          break;
        }
      }
    }
  }
}

interface Slot {
  match: LineMatch;
  kind: LineKind;
  modGroup?: number;
  affixName?: string;
  affixType?: ItemLine["affixType"];
  /** The mod this line was given to. */
  owner?: ModPick;
}

interface ModPick {
  c: Candidate;
  kind: LineKind;
  values: number[];
}

interface SolveState {
  input: ItemInput;
  base: BaseItem | undefined;
  matched: Slot[];
  mods: ModPick[];
  usedGroups: Set<string>;
  splitWarned: boolean;
}

function sameIds(r: StatReading, g: ModGroup): boolean {
  return g.ids.every((id) => id in r.values) && Object.entries(r.values).every(([id, v]) => g.ids.includes(id) || v === 0);
}

/** Part of a total that goes to the first range so the rest fits the second; undefined if impossible. */
function splitFor(total: number, a: { lo: number; hi: number }, b: { lo: number; hi: number }): number | undefined {
  const lo = Math.max(a.lo, total - b.hi);
  const hi = Math.min(a.hi, total - b.lo);
  if (lo > hi + EPS) return undefined;
  // No way to know the real split from the merged line: take the middle of what's possible.
  return Math.round((lo + hi) / 2);
}
