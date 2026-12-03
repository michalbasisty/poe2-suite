/** The build being edited, with undo/redo and local saving. All edits go through `reduce`. */
import { emptyBuild, type Build, type BuildConfig, type BuildItem, type BuildSkillGroup, type ItemSlot } from "@poe2/engine/build";

export type BuildAction =
  | { type: "replace"; build: Build }
  | { type: "meta"; name?: string; level?: number }
  | { type: "class"; className: string; start: number }
  | { type: "ascendancy"; ascendancy?: string; drop?: number[]; start?: number }
  | { type: "allocate"; nodes: number[]; choices?: Record<number, number> }
  | { type: "deallocate"; nodes: number[] }
  | { type: "choice"; node: number; value?: number }
  | { type: "resetTree"; keep?: number[] }
  | { type: "weaponSet"; set: 1 | 2 }
  | { type: "weaponSetNode"; set: 1 | 2; nodes: number[]; on: boolean }
  | { type: "item"; slot: ItemSlot; item?: BuildItem }
  | { type: "addGroup"; group: BuildSkillGroup }
  | { type: "group"; index: number; group: BuildSkillGroup }
  | { type: "removeGroup"; index: number }
  | { type: "moveGroup"; index: number; to: number }
  | { type: "mainSkill"; index: number }
  | { type: "config"; config: BuildConfig };

export function reduce(b: Build, a: BuildAction): Build {
  switch (a.type) {
    case "replace":
      return a.build;
    case "meta":
      return { ...b, name: a.name ?? b.name, level: a.level !== undefined ? Math.max(1, Math.min(100, Math.round(a.level))) : b.level };
    case "class":
      if (a.className === b.className) return b;
      // A new class starts on its own root: the tree and ascendancy go.
      return { ...b, className: a.className, ascendancy: undefined, tree: { nodes: [a.start] } };
    case "ascendancy": {
      // Nodes of the old ascendancy go with it; the new one's start is taken for free.
      const drop = new Set(a.drop ?? []);
      const nodes = b.tree.nodes.filter((n) => !drop.has(n));
      if (a.start !== undefined && !nodes.includes(a.start)) nodes.push(a.start);
      return { ...b, ascendancy: a.ascendancy, tree: { ...b.tree, nodes } };
    }
    case "allocate": {
      const nodes = [...new Set([...b.tree.nodes, ...a.nodes])];
      const choices = a.choices && Object.keys(a.choices).length ? { ...(b.tree.choices ?? {}), ...a.choices } : b.tree.choices;
      return { ...b, tree: { ...b.tree, nodes, ...(choices ? { choices } : {}) } };
    }
    case "deallocate": {
      const drop = new Set(a.nodes);
      const choices = Object.fromEntries(Object.entries(b.tree.choices ?? {}).filter(([k]) => !drop.has(Number(k))));
      // A removed node must not linger in a weapon set either, or the engine keeps activating it.
      const strip = (ids?: number[]) => {
        if (!ids) return ids;
        const left = ids.filter((n) => !drop.has(n));
        return left.length ? left : undefined;
      };
      const tree = {
        ...b.tree,
        nodes: b.tree.nodes.filter((n) => !drop.has(n)),
        choices,
        weaponSet1: strip(b.tree.weaponSet1),
        weaponSet2: strip(b.tree.weaponSet2),
      };
      if (!tree.weaponSet1) delete tree.weaponSet1;
      if (!tree.weaponSet2) delete tree.weaponSet2;
      return { ...b, tree };
    }
    case "choice": {
      const choices = { ...(b.tree.choices ?? {}) };
      if (a.value === undefined) delete choices[a.node];
      else choices[a.node] = a.value;
      return { ...b, tree: { ...b.tree, choices } };
    }
    case "resetTree":
      return { ...b, tree: { nodes: a.keep ?? [] } };
    case "weaponSet":
      return { ...b, config: { ...b.config, counters: { ...b.config.counters, weaponSet: a.set } } };
    case "weaponSetNode": {
      const key = a.set === 1 ? "weaponSet1" : "weaponSet2";
      const cur = new Set(b.tree[key] ?? []);
      for (const id of a.nodes) {
        if (a.on) cur.add(id);
        else cur.delete(id);
      }
      const list = [...cur].sort((x, y) => x - y);
      const tree = { ...b.tree, [key]: list };
      if (!list.length) delete tree[key];
      return { ...b, tree };
    }
    case "item": {
      const items = { ...b.items };
      if (a.item) items[a.slot] = a.item;
      else delete items[a.slot];
      return { ...b, items };
    }
    case "addGroup":
      return { ...b, skills: [...b.skills, a.group] };
    case "group":
      return { ...b, skills: b.skills.map((g, i) => (i === a.index ? a.group : g)) };
    case "removeGroup": {
      const skills = b.skills.filter((_, i) => i !== a.index);
      const mainSkill = b.mainSkill > a.index ? b.mainSkill - 1 : b.mainSkill === a.index ? 0 : b.mainSkill;
      return { ...b, skills, mainSkill: Math.min(mainSkill, Math.max(0, skills.length - 1)) };
    }
    case "moveGroup": {
      if (a.to < 0 || a.to >= b.skills.length) return b;
      const skills = [...b.skills];
      const [g] = skills.splice(a.index, 1);
      skills.splice(a.to, 0, g!);
      const mainSkill = b.mainSkill === a.index ? a.to : b.mainSkill === a.to ? a.index : b.mainSkill;
      return { ...b, skills, mainSkill };
    }
    case "mainSkill":
      return { ...b, mainSkill: a.index };
    case "config":
      return { ...b, config: a.config };
  }
}

export interface History {
  past: Build[];
  present: Build;
  future: Build[];
}

export type HistoryAction = BuildAction | { type: "undo" } | { type: "redo" };

const LIMIT = 200;

export function historyReducer(h: History, a: HistoryAction): History {
  if (a.type === "undo") {
    const prev = h.past[h.past.length - 1];
    return prev ? { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] } : h;
  }
  if (a.type === "redo") {
    const next = h.future[0];
    return next ? { past: [...h.past, h.present], present: next, future: h.future.slice(1) } : h;
  }
  const present = reduce(h.present, a);
  if (present === h.present) return h;
  return { past: [...h.past, h.present].slice(-LIMIT), present, future: [] };
}

const KEY = "poe2-planner:build";

export function loadSaved(): Build | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Build) : undefined;
  } catch {
    return undefined;
  }
}

/** Named builds the user saved explicitly, on top of the one auto-saved working build. */
export interface SavedBuild {
  id: string;
  name: string;
  updated: string;
  build: Build;
}

const LIBRARY = "poe2-planner:library";

export function loadLibrary(): SavedBuild[] {
  try {
    const list = JSON.parse(localStorage.getItem(LIBRARY) ?? "[]") as SavedBuild[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveLibrary(list: SavedBuild[]): void {
  try {
    localStorage.setItem(LIBRARY, JSON.stringify(list.slice(0, 50)));
  } catch {
    /* storage full or blocked */
  }
}

export function save(build: Build): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(build));
  } catch {
    /* storage full or blocked: the build stays in memory */
  }
}

export function newBuild(version: string, className: string, start: number): Build {
  const b = emptyBuild(version, className);
  return { ...b, level: 90, tree: { nodes: [start] } };
}

/** Share codes use @poe2/import's canonical `p2s1_` format (compressed build JSON). */
export { encodeShareCode as toShareCode, decodeShareCode as fromShareCode } from "@poe2/import/buildfile";
