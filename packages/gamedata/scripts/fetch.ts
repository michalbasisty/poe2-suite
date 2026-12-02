// Download the RePoE PoE 2 export into .cache/gamedata/<version>/.
// Usage: pnpm --filter @poe2/gamedata fetch [--out dir]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { REPOE_FILES, REPOE_TRANSLATION_FILES } from "../src/gamedata.ts";

const BASE = process.env.POE2_REPOE_URL ?? "https://repoe-fork.github.io/poe2";
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");

const index = await fetch(`${BASE}/`).then((r) => r.text());
const version = /PoE2 version ([\d.]+)/.exec(index)?.[1] ?? "unknown";
const out = resolve(outIdx >= 0 ? args[outIdx + 1]! : join(import.meta.dirname, "../../../.cache/gamedata", version));

for (const file of [...Object.values(REPOE_FILES), ...REPOE_TRANSLATION_FILES]) {
  const res = await fetch(`${BASE}/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const target = join(out, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  console.log(`${file}`);
}
writeFileSync(join(out, "VERSION"), version + "\n");
console.log(`Game data ${version} in ${out}`);
