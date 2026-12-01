/**
 * The patch layer: our own corrections on top of Path of Building's data, so the planner can
 * follow a game patch the day it lands instead of waiting for a PoB release.
 *
 * A patch is plain JSON (see patches/README.md). The engine bridge applies it in memory after
 * PoB loads its data, and reports for every change whether PoB already has it upstream.
 */

/** Overwrite one value in PoB's data tables. */
export interface SetChange {
  op: "set";
  /** Which PoB table: data.minions, data.spectres, data.skills (granted effects) or data.gems. */
  root: "minions" | "spectres" | "skills" | "gems";
  /** Key in that table, e.g. "RaisedZombie" or "SummonRagingSpiritPlayer". */
  id: string;
  /** Path inside the entry, e.g. ["damage"] or ["levels", 20, "critChance"]. */
  path: (string | number)[];
  value: unknown;
  /**
   * The value PoB had when the patch was written. If PoB now has something else, the change is
   * reported as a conflict and skipped, because PoB (or GGG) moved on and ours may be stale.
   */
  expect?: unknown;
}

/** Add a modifier line to every calculation, parsed by PoB's own mod parser. */
export interface ModChange {
  op: "mod";
  /** e.g. "Minions deal 15% increased Damage". */
  line: string;
}

export type PatchChange = SetChange | ModChange;

export interface Patch {
  /** Stable id, e.g. "0.4.1-zombie-damage". */
  id: string;
  /** Game version this patch reflects, e.g. "0.4.1". */
  gameVersion: string;
  title: string;
  /** Patch notes link or forum post the numbers come from. */
  source?: string;
  /** PoB PoE2 commit or version the patch was checked against. */
  pobBase?: string;
  /** Leave false to keep the patch on file but not apply it. */
  enabled?: boolean;
  changes: PatchChange[];
}

/** What the bridge did with one change. */
export interface PatchChangeReport {
  patch: string;
  op: PatchChange["op"];
  status: "applied" | "upstream" | "conflict" | "missing" | "error";
  before?: unknown;
  message?: string;
}
