/**
 * Passive tree allocation, as the game does it: a node can be taken only when it links to the
 * class start through taken nodes. Clicking a far node takes the shortest path to it; removing a
 * node also removes everything that no longer links back to the start.
 */
import type { PlannerClass, PlannerData, TreeNode } from "../data/types.ts";

export class TreeIndex {
  readonly nodes = new Map<number, TreeNode>();
  readonly classStarts = new Set<number>();
  readonly ascendancyStarts = new Map<string, number>();

  constructor(list: TreeNode[]) {
    for (const n of list) {
      this.nodes.set(n.id, n);
      if (n.kind === "classStart") this.classStarts.add(n.id);
      if (n.kind === "ascendancyStart" && n.ascendancy) this.ascendancyStarts.set(n.ascendancy, n.id);
    }
  }

  get(id: number): TreeNode | undefined {
    return this.nodes.get(id);
  }

  has(id: number): boolean {
    return this.nodes.has(id);
  }
}

/** Which part of the tree a node belongs to: "main" or an ascendancy key. */
export function area(n: TreeNode): string {
  return n.ascendancy ?? "main";
}

/**
 * The node as the selected class sees it: the class's own version first, then its ascendancy's,
 * then the node's base text. Only name and stats change; id, position and links are the same, so
 * pathing, allocation and saved builds are unaffected by the swap.
 */
export function nodeView(n: TreeNode, className?: string, ascendancy?: string): TreeNode {
  const own = className ? n.variants?.[className] : undefined;
  const asc = ascendancy ? n.ascendancyVariants?.[ascendancy] : undefined;
  const swap = own ?? asc;
  return swap ? { ...n, ...swap } : n;
}

/**
 * A jewel's radius in tree units: the local_jewel_effect_base_radius stat on its base implicit or
 * its own modifiers (Timeless jewels 800, unique jewels up to 1500). 0 when it has none.
 */
export function jewelRadius(data: PlannerData, item: { baseId: string; mods?: { id: string }[] }): number {
  const mods = new Map(data.mods.map((m) => [m.id, m]));
  const base = data.bases.find((b) => b.id === item.baseId);
  const refs = [...(base?.implicits ?? []), ...(item.mods ?? []).map((m) => m.id)];
  let radius = 0;
  for (const id of refs) {
    for (const s of mods.get(id)?.stats ?? []) {
      if (s.id === "local_jewel_effect_base_radius") radius = Math.max(radius, s.max ?? s.min);
    }
  }
  return radius;
}

/** The start node for an area: the class start for the main tree, the ascendancy start otherwise. */
export function startFor(idx: TreeIndex, cls: PlannerClass, areaKey: string): number | undefined {
  return areaKey === "main" ? cls.start : idx.ascendancyStarts.get(areaKey);
}

/**
 * Classes that begin at the same node. The 0.5 tree has six starts for its twelve classes, in pairs
 * (Witch/Sorceress at the Intelligence start, Ranger/Huntress at Dexterity, and so on), so two classes
 * can share one tree and differ only by attributes and ascendancy.
 */
export function classesAtStart(data: PlannerData, start: number): string[] {
  return data.classes.filter((c) => c.start === start).map((c) => c.name);
}

/** What to call a start node: the class you play, or the classes that share it. */
export function startLabel(data: PlannerData, start: number, cls: PlannerClass): string {
  if (cls.start === start) return cls.name;
  const names = classesAtStart(data, start);
  return names.length ? names.join(" / ") : "";
}

function walkable(idx: TreeIndex, n: TreeNode, areaKey: string, start: number): boolean {
  if (area(n) !== areaKey) return false;
  if (n.choiceOption) return false;
  // Other classes' starts block the way.
  if (n.kind === "classStart" && n.id !== start) return false;
  if (n.kind === "ascendancyStart" && n.id !== start) return false;
  return idx.nodes.has(n.id);
}

/**
 * Shortest path of unallocated nodes from the allocated set (plus the start) to target, target
 * included. Empty when target is already allocated or can't be reached.
 */
export function pathTo(idx: TreeIndex, cls: PlannerClass, allocated: ReadonlySet<number>, target: number): number[] {
  const t = idx.get(target);
  if (!t || allocated.has(target)) return [];
  const areaKey = area(t);
  const start = startFor(idx, cls, areaKey);
  if (start === undefined) return [];
  if (!walkable(idx, t, areaKey, start)) return [];
  if (target === start) return [start];

  const from: number[] = [start];
  for (const id of allocated) {
    const n = idx.get(id);
    if (n && area(n) === areaKey) from.push(id);
  }
  const sources = new Set(from);
  const seenSource = (id: number) => sources.has(id);
  const prev = new Map<number, number>();
  const seen = new Set<number>(from);
  const queue = [...from];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of idx.get(cur)?.links ?? []) {
      if (seen.has(next)) continue;
      const n = idx.get(next);
      if (!n || !walkable(idx, n, areaKey, start)) continue;
      seen.add(next);
      prev.set(next, cur);
      if (next === target) {
        const path: number[] = [];
        let p: number | undefined = next;
        while (p !== undefined && !seenSource(p)) {
          path.unshift(p);
          p = prev.get(p);
        }
        // The start counts as taken even when the build doesn't list it yet.
        if (p === start && !allocated.has(start)) path.unshift(start);
        return path;
      }
      queue.push(next);
    }
  }
  return [];
}

/** Nodes still linked to their area's start once `removed` is taken out. */
export function connected(idx: TreeIndex, cls: PlannerClass, allocated: Iterable<number>, removed: ReadonlySet<number> = new Set()): Set<number> {
  const keep = new Set<number>();
  const remaining = new Set([...allocated].filter((id) => !removed.has(id)));
  const areas = new Set<string>();
  for (const id of remaining) {
    const n = idx.get(id);
    if (n) areas.add(area(n));
  }
  for (const a of areas) {
    const start = startFor(idx, cls, a);
    if (start === undefined || removed.has(start)) continue;
    const queue = [start];
    const seen = new Set([start]);
    if (remaining.has(start)) keep.add(start);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of idx.get(cur)?.links ?? []) {
        if (seen.has(next) || !remaining.has(next)) continue;
        seen.add(next);
        keep.add(next);
        queue.push(next);
      }
    }
  }
  return keep;
}

/** What goes away if `id` is removed: itself and anything orphaned by it. */
export function removalSet(idx: TreeIndex, cls: PlannerClass, allocated: ReadonlySet<number>, id: number): number[] {
  if (!allocated.has(id)) return [];
  const keep = connected(idx, cls, allocated, new Set([id]));
  return [...allocated].filter((n) => !keep.has(n));
}

/** Allocated nodes that don't link back to the start (from imports or class changes). */
export function orphans(idx: TreeIndex, cls: PlannerClass, allocated: ReadonlySet<number>): number[] {
  const keep = connected(idx, cls, allocated);
  return [...allocated].filter((id) => !keep.has(id) && idx.has(id) && !isStart(idx, id));
}

function isStart(idx: TreeIndex, id: number): boolean {
  const n = idx.get(id);
  return n?.kind === "classStart" || n?.kind === "ascendancyStart";
}

export interface PointCount {
  main: number;
  ascendancy: number;
  weaponSet1: number;
  weaponSet2: number;
}

/** Points spent: start nodes are free. */
export function countPoints(idx: TreeIndex, nodes: Iterable<number>, weaponSet1: number[] = [], weaponSet2: number[] = []): PointCount {
  let main = 0;
  let ascendancy = 0;
  for (const id of nodes) {
    const n = idx.get(id);
    if (!n || n.kind === "classStart" || n.kind === "ascendancyStart") continue;
    if (n.ascendancy) {
      // Unnamed ascendancy nodes are path connectors and cost nothing.
      if (n.name) ascendancy++;
    } else main++;
  }
  return { main, ascendancy, weaponSet1: weaponSet1.length, weaponSet2: weaponSet2.length };
}

/** Passive points available at a level: one per level after 1, plus quest rewards. */
export const QUEST_PASSIVE_POINTS = 24;
export const MAX_ASCENDANCY_POINTS = 8;
export function availablePoints(level: number): number {
  return Math.max(0, level - 1) + QUEST_PASSIVE_POINTS;
}
