// Build our game data from a dump (scripts/dump.ts), in the RePoE file layout GameData reads.
// Usage: pnpm --filter @poe2/gamedata build-data --dump <dir> --out <dir> [--previous <RePoE or older build dir>]
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { buildFromDump, type Dump, enumsFromSchema } from "../src/index.ts";

const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const dumpDir = resolve(flag("--dump") ?? "");
const outDir = resolve(flag("--out") ?? "");
const previousDir = flag("--previous") ? resolve(flag("--previous")!) : undefined;
if (!flag("--dump") || !flag("--out")) throw new Error("Usage: build-data --dump <dir> --out <dir> [--previous <dir>]");

export function loadDump(dir: string): Dump {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const tables: Dump["tables"] = {};
  for (const f of readdirSync(join(dir, "tables"))) tables[f.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(dir, "tables", f), "utf8"));
  const files = new Map<string, Uint8Array>();
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.set(relative(join(dir, "files"), p).replace(/\\/g, "/"), readFileSync(p));
    }
  };
  walk(join(dir, "files"));
  const schema = JSON.parse(readFileSync(join(dir, "schema.json"), "utf8"));
  return { patch: manifest.patch, tables, files, enums: enumsFromSchema(schema) };
}

const started = Date.now();
const dump = loadDump(dumpDir);
const readPrev = (f: string) => (previousDir && existsSync(join(previousDir, f)) ? JSON.parse(readFileSync(join(previousDir, f), "utf8")) : undefined);
const minionLinks = JSON.parse(readFileSync(join(import.meta.dirname, "../seed/minion-links.json"), "utf8"));
const result = buildFromDump(dump, readPrev, { minionLinks });
for (const [file, data] of result.files) {
  const target = join(outDir, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(data));
}
writeFileSync(join(outDir, "VERSION"), dump.patch + "\n");
writeFileSync(join(outDir, "build-report.json"), JSON.stringify(result.report, null, 1));
console.log(`Built ${result.files.size} files for ${dump.patch} in ${outDir} (${Math.round((Date.now() - started) / 1000)}s)`);
for (const line of result.report.notes) console.log(`  ${line}`);
