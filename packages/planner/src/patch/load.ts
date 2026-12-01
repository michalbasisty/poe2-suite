import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Read every *.json in a folder. Each file holds one patch or an array of patches. */
export function loadPatchDir(dir: string): unknown[] {
  const out: unknown[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const parsed = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
    if (Array.isArray(parsed)) out.push(...parsed);
    else out.push(parsed);
  }
  return out;
}
