// Dump the game tables and files we build our data from, straight from GGG's patch CDN.
// Usage: pnpm --filter @poe2/gamedata dump --patch 0.5.5.10 [--out dir]
//
// Uses pathofexile-dat (MIT, github.com/SnosMe/poe-dat-viewer) as a library to read the bundles
// and the community dat schema (poe-tool-dev/dat-schema) for column layouts. Writes:
//   <out>/tables/<Table>.json   every named column, one object per row (foreign keys = row index)
//   <out>/files/<path>          raw game files (stat descriptions, passive skill graphs)
//   <out>/schema.json           the schema used (enum names, column types)
//   <out>/manifest.json         patch, row counts, columns the schema had but the file didn't fit
//
// This is the only step that runs third-party code; `build` turns the dump into our data.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { decompressedBundleSize, decompressSliceInBundle, FileLoader, getDirContent, readIndexBundle, toCdnUrl } from "pathofexile-dat/bundles.js";
import { getHeaderLength, readColumn, readDatFile, type Header } from "pathofexile-dat/dat.js";
import { SCHEMA_URL, SCHEMA_VERSION } from "pathofexile-dat-schema";
import { DUMP_FILE_DIRS, DUMP_TABLES } from "../src/dump-spec.ts";

const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const patch = flag("--patch");
if (!patch) throw new Error("Pass --patch <version>");
const out = resolve(flag("--out") ?? join(import.meta.dirname, "../../../.cache/dump", patch));
const started = Date.now();

// Bundles are cached in memory: a few hundred MB at most for the tables and files we read.
const bundles = new Map<string, Uint8Array>();
const bundleLoader = {
  async fetchFile(name: string): Promise<Uint8Array> {
    let bin = bundles.get(name);
    if (!bin) {
      for (let attempt = 1; ; attempt++) {
        const res = await fetch(toCdnUrl(patch, name));
        if (res.ok) {
          bin = new Uint8Array(await res.arrayBuffer());
          break;
        }
        if (attempt >= 4) throw new Error(`${name}: HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
      bundles.set(name, bin);
    }
    return bin;
  },
};

console.log(`Reading the bundle index of ${patch}...`);
const indexBin = await bundleLoader.fetchFile("_.index.bin");
const indexBundle = new Uint8Array(decompressedBundleSize(indexBin));
decompressSliceInBundle(indexBin, 0, indexBundle);
const index = readIndexBundle(indexBundle);
const pathReps = new Uint8Array(decompressedBundleSize(index.pathRepsBundle));
decompressSliceInBundle(index.pathRepsBundle, 0, pathReps);
// FileLoader.create would read the index again; its constructor is private only in the types.
const loader: FileLoader = new (FileLoader as any)(bundleLoader, { bundlesInfo: index.bundlesInfo, filesInfo: index.filesInfo });

const schema = await (await fetch(SCHEMA_URL)).json();
if (schema.version !== SCHEMA_VERSION) throw new Error(`Schema format ${schema.version}, pathofexile-dat expects ${SCHEMA_VERSION}`);
mkdirSync(join(out, "tables"), { recursive: true });
writeFileSync(join(out, "schema.json"), JSON.stringify(schema));

const POE2 = 2;
const manifest: {
  patch: string;
  tables: Record<string, { rows: number; columns: number; skippedColumns: string[]; error?: string }>;
  files: string[];
  seconds?: number;
} = { patch, tables: {}, files: [] };

function headersFor(name: string, dat: ReturnType<typeof readDatFile>) {
  const found = schema.tables.filter((s: any) => s.name === name);
  const sch = found.find((s: any) => s.validFor & POE2) ?? found[0];
  if (!sch) throw new Error(`no schema for ${name}`);
  const headers: (Header & { name: string })[] = [];
  let offset = 0;
  for (const c of sch.columns) {
    const t = c.type;
    const h = {
      name: c.name || "",
      offset,
      type: {
        array: c.array,
        interval: c.interval,
        integer:
          t === "u16" ? { unsigned: true, size: 2 }
          : t === "u32" ? { unsigned: true, size: 4 }
          : t === "i16" ? { unsigned: false, size: 2 }
          : t === "i32" || t === "enumrow" ? { unsigned: false, size: 4 }
          : undefined,
        decimal: t === "f32" ? { size: 4 } : undefined,
        string: t === "string" ? {} : undefined,
        boolean: t === "bool" ? {} : undefined,
        key: t === "row" || t === "foreignrow" ? { foreign: t === "foreignrow" } : undefined,
      },
    };
    headers.push(h);
    offset += getHeaderLength(h, dat);
  }
  return { headers, rowLength: offset };
}

for (const name of DUMP_TABLES) {
  try {
    const bin = await loader.tryGetFileContents(`Data/Balance/${name}.datc64`);
    if (!bin) {
      manifest.tables[name] = { rows: 0, columns: 0, skippedColumns: [], error: "not in this patch" };
      console.warn(`  ${name}: not in this patch`);
      continue;
    }
    const dat = readDatFile(".datc64", bin);
    const { headers, rowLength } = headersFor(name, dat);
    // If the schema is longer than the row (new patch, schema not updated), drop the columns
    // that don't fit instead of reading garbage.
    const usable = headers.filter((h) => h.name && h.offset + getHeaderLength(h, dat) <= dat.rowLength);
    const skipped = headers.filter((h) => h.name && !usable.includes(h)).map((h) => h.name);
    const columns = usable.map((h) => ({ name: h.name, data: readColumn(h, dat) }));
    const rows = Array.from({ length: dat.rowCount }, (_, i) => {
      const row: Record<string, unknown> = { _index: i };
      for (const c of columns) row[c.name] = c.data[i];
      return row;
    });
    writeFileSync(join(out, "tables", `${name}.json`), JSON.stringify(rows));
    manifest.tables[name] = { rows: dat.rowCount, columns: columns.length, skippedColumns: skipped };
    const note = rowLength !== dat.rowLength ? ` (schema row ${rowLength} bytes, file ${dat.rowLength})` : "";
    console.log(`  ${name}: ${dat.rowCount} rows${note}`);
  } catch (e) {
    manifest.tables[name] = { rows: 0, columns: 0, skippedColumns: [], error: String(e) };
    console.warn(`  ${name}: ${e}`);
  }
}

// Raw files: every stat description file, and the passive skill graphs the tree tables name.
const filePaths = new Set<string>();
const walk = (dir: string) => {
  const { files, dirs } = getDirContent(dir, pathReps, index.dirsInfo);
  files.forEach((f) => filePaths.add(f));
  dirs.forEach(walk);
};
for (const dir of DUMP_FILE_DIRS) {
  // The index hashes folder paths; PoE 2 stores them in lower case.
  let done = false;
  for (const candidate of [dir, dir.toLowerCase()]) {
    try {
      walk(candidate);
      done = true;
      break;
    } catch {}
  }
  if (!done) console.warn(`  ${dir}: folder not in the index`);
}
try {
  const trees = (await import(join(out, "tables/PassiveSkillTrees.json"), { with: { type: "json" } })).default as any[];
  for (const t of trees) if (t.PassiveSkillGraph) filePaths.add(`${t.PassiveSkillGraph}.psg`);
} catch (e) {
  console.warn(`  passive skill graphs: ${e}`);
}
for (const p of [...filePaths].sort()) {
  const bin = await loader.tryGetFileContents(p);
  if (!bin) continue;
  const target = join(out, "files", p);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bin);
  manifest.files.push(p);
}
console.log(`  ${manifest.files.length} files`);

manifest.seconds = Math.round((Date.now() - started) / 1000);
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 1));
console.log(`Dump of ${patch} in ${out} (${manifest.seconds}s)`);
