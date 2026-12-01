import type { Patch, PatchChange, PatchChangeReport } from "./types.ts";

export class PatchError extends Error {}

/** Compare dotted versions numerically: "0.4.10" > "0.4.2". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((p) => parseInt(p, 10) || 0);
  const pb = b.split(".").map((p) => parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const ROOTS = new Set(["minions", "spectres", "skills", "gems"]);

function validateChange(change: unknown, where: string): PatchChange {
  if (!change || typeof change !== "object") throw new PatchError(`${where}: change must be an object`);
  const c = change as Record<string, unknown>;
  if (c.op === "set") {
    if (typeof c.root !== "string" || !ROOTS.has(c.root)) throw new PatchError(`${where}: root must be one of ${[...ROOTS].join(", ")}`);
    if (typeof c.id !== "string" || !c.id) throw new PatchError(`${where}: id is required`);
    if (!Array.isArray(c.path) || c.path.length === 0 || !c.path.every((p) => typeof p === "string" || typeof p === "number")) {
      throw new PatchError(`${where}: path must be a non-empty array of keys`);
    }
    if (!("value" in c)) throw new PatchError(`${where}: value is required`);
    return c as unknown as PatchChange;
  }
  if (c.op === "mod") {
    if (typeof c.line !== "string" || !c.line.trim()) throw new PatchError(`${where}: line is required`);
    return c as unknown as PatchChange;
  }
  throw new PatchError(`${where}: op must be "set" or "mod"`);
}

export function validatePatch(input: unknown): Patch {
  if (!input || typeof input !== "object") throw new PatchError("patch must be an object");
  const p = input as Record<string, unknown>;
  const id = typeof p.id === "string" ? p.id : "";
  if (!id) throw new PatchError("patch.id is required");
  if (typeof p.gameVersion !== "string" || !/^\d+(\.\d+)*[a-z]?$/i.test(p.gameVersion)) {
    throw new PatchError(`${id}: gameVersion must look like 0.4.1`);
  }
  if (typeof p.title !== "string") throw new PatchError(`${id}: title is required`);
  if (!Array.isArray(p.changes)) throw new PatchError(`${id}: changes must be an array`);
  const changes = p.changes.map((c, i) => validateChange(c, `${id} change ${i + 1}`));
  return { ...(p as unknown as Patch), changes };
}

export interface SelectOptions {
  /** Only patches for this game version or older. Omit to take all. */
  gameVersion?: string;
}

/**
 * Validate, drop disabled ones, keep those at or below the target game version, and order
 * them oldest first so a later patch overrides an earlier one. Duplicate ids are an error.
 */
export function selectPatches(patches: unknown[], opts: SelectOptions = {}): Patch[] {
  const seen = new Set<string>();
  const out: Patch[] = [];
  for (const raw of patches) {
    const patch = validatePatch(raw);
    if (seen.has(patch.id)) throw new PatchError(`duplicate patch id ${patch.id}`);
    seen.add(patch.id);
    if (patch.enabled === false) continue;
    if (opts.gameVersion && compareVersions(patch.gameVersion, opts.gameVersion) > 0) continue;
    out.push(patch);
  }
  return out.sort((a, b) => compareVersions(a.gameVersion, b.gameVersion));
}

export interface PatchHealth {
  applied: number;
  /** PoB already ships these values: the changes can be deleted. */
  upstream: PatchChangeReport[];
  /** PoB changed the value since the patch was written: someone needs to look. */
  conflicts: PatchChangeReport[];
  /** Missing ids or mod lines PoB can't parse. */
  broken: PatchChangeReport[];
}

/** Sort the bridge's per-change reports into what needs attention after a PoB update. */
export function patchHealth(reports: PatchChangeReport[]): PatchHealth {
  return {
    applied: reports.filter((r) => r.status === "applied").length,
    upstream: reports.filter((r) => r.status === "upstream"),
    conflicts: reports.filter((r) => r.status === "conflict"),
    broken: reports.filter((r) => r.status === "missing" || r.status === "error"),
  };
}
