import type { GameData, PassiveNode } from "@poe2/gamedata";
import { ModStore, type Modifier } from "./mods.ts";
import { interpretStats, isUnmodelled, type InterpretedStat } from "./stats.ts";

/**
 * Collect stats from where a character gets them (passive tree, item mods, gems) and turn them
 * into a ModStore. Each source keeps a list of stats the engine didn't understand.
 */

export interface SourceReport {
  source: string;
  stats: InterpretedStat[];
}

export class StatCollector {
  readonly reports: SourceReport[] = [];

  constructor(private readonly gd: GameData) {}

  add(source: string, stats: Record<string, number>, opts: { skill?: boolean } = {}): Modifier[] {
    const interpreted = interpretStats(stats, { translations: this.gd.translations, source, skill: opts.skill });
    this.reports.push({ source, stats: interpreted });
    return interpreted.flatMap((i) => i.mods);
  }

  /** Stats no one understood, for the "not calculated" panel. */
  unknown(): { source: string; stat: string; value: number; text: string }[] {
    return this.reports.flatMap((r) =>
      r.stats
        .filter((s) => s.status === "unknown" || isUnmodelled(s))
        .map((s) => ({ source: r.source, stat: s.stat, value: s.value, text: this.gd.translations.describe({ [s.stat]: s.value })[0] ?? s.stat })),
    );
  }

  /** Conditional stats, so the UI can offer a switch for each condition. */
  conditions(): string[] {
    const set = new Set<string>();
    for (const r of this.reports) for (const s of r.stats) for (const m of s.mods) if (m.condition) set.add(m.condition);
    return [...set].sort();
  }
}

export interface TreeAllocation {
  /** Class start node id (one of tree.roots) or ascendancy start. */
  start: number;
  nodes: number[];
  /** The class the tree is read for: some nodes carry a class-specific name and stats. */
  className?: string;
  ascendancy?: string;
}

/**
 * The payload of a node as a class sees it: the class's own version first, then its ascendancy's,
 * then the node's base text. Witch shares the Intelligence start node with Sorceress but sees
 * "Spell and Minion Damage" there; the node id, position and links are the same for both.
 */
export function passiveFor(node: PassiveNode, className?: string, ascendancy?: string): PassiveNode {
  const variant = className ? node.variants?.[className] : undefined;
  const asc = ascendancy ? node.ascendancyVariants?.[ascendancy] : undefined;
  const swap = variant ?? asc;
  return swap ? { ...node, ...swap } : node;
}

export interface TreeCheck {
  connected: boolean;
  /** Allocated nodes not reachable from the start through allocated nodes. */
  orphans: number[];
  missing: number[];
}

/** Check that every allocated node links back to the start through allocated nodes. */
export function checkTree(gd: GameData, alloc: TreeAllocation): TreeCheck {
  const allocated = new Set(alloc.nodes);
  const missing = alloc.nodes.filter((id) => !gd.tree.nodes.has(id));
  const seen = new Set<number>([alloc.start]);
  const queue = [alloc.start];
  while (queue.length) {
    const id = queue.shift()!;
    for (const next of gd.tree.nodes.get(id)?.links ?? []) {
      if (allocated.has(next) && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  // Ascendancy nodes connect to their own start, not the main tree.
  const orphans = alloc.nodes.filter((id) => !seen.has(id) && !gd.tree.nodes.get(id)?.ascendancy && gd.tree.nodes.has(id));
  return { connected: orphans.length === 0 && missing.length === 0, orphans, missing };
}

export function addTree(collector: StatCollector, gd: GameData, alloc: TreeAllocation, store: ModStore): void {
  for (const id of alloc.nodes) {
    const node = gd.tree.nodes.get(id);
    if (!node) continue;
    const view = passiveFor(node, alloc.className, alloc.ascendancy);
    store.add(...collector.add(`tree:${view.name}`, view.stats));
  }
}

/** An item as stat rolls: mod id -> chosen value per stat (defaults to the max roll). */
export interface ItemInput {
  slot: string;
  baseId?: string;
  mods: { id: string; values?: number[] }[];
}

export function itemStats(gd: GameData, item: ItemInput): Record<string, number> {
  const stats: Record<string, number> = {};
  const base = item.baseId ? gd.baseItems.get(item.baseId) : undefined;
  const mods = [...(base?.implicits ?? []).map((id) => ({ id, values: undefined as number[] | undefined })), ...item.mods];
  for (const ref of mods) {
    const mod = gd.mods.get(ref.id);
    if (!mod) continue;
    mod.stats.forEach((s, i) => {
      stats[s.id] = (stats[s.id] ?? 0) + (ref.values?.[i] ?? s.max);
    });
  }
  return stats;
}

export function addItem(collector: StatCollector, gd: GameData, item: ItemInput, store: ModStore): void {
  // Local weapon/armour stats stay on the item (Local* names) and are used by the weapon calc.
  store.add(...collector.add(`item:${item.slot}`, itemStats(gd, item)));
}
