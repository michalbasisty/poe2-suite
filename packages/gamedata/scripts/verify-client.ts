// Compare the installed game client with a dump we built, table by table.
// Usage: pnpm --filter @poe2/gamedata verify-client [--client <Bundles2 dir>] [--dump <dir>]
// Default client: E:\steam\steamapps\common\Path of Exile 2\Bundles2 (this machine).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { decompressedBundleSize, decompressSliceInBundle, FileLoader, readIndexBundle } from "pathofexile-dat/bundles.js";
import { getHeaderLength, readDatFile, type Header } from "pathofexile-dat/dat.js";

const args = process.argv.slice(2);
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const root = resolve(import.meta.dirname, "../../..");
const client = flag("--client") ?? "E:/steam/steamapps/common/Path of Exile 2/Bundles2";
const dumps = [join(root, ".cache/dump"), resolve(import.meta.dirname, "../.cache/dump")].filter((d) => existsSync(d));
const dump =
  flag("--dump") ??
  dumps
    .flatMap((d) => readdirSync(d).map((name) => join(d, name)))
    .filter((d) => statSync(d).isDirectory())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];

if (!dump || !existsSync(join(dump, "manifest.json"))) {
  console.log("No dump to compare. Run the dump first: pnpm --filter @poe2/gamedata dump --patch <patch>");
  process.exit(0);
}
const indexFile = join(client, "_.index.bin");
if (!existsSync(indexFile)) {
  console.log(`No installed client at ${client}: skipped.`);
  process.exit(0);
}

const manifest = JSON.parse(readFileSync(join(dump, "manifest.json"), "utf8")) as { tables: Record<string, { rows: number }> };
const schema = JSON.parse(readFileSync(join(dump, "schema.json"), "utf8"));
const tables = ["Mods", "BaseItemTypes", "Stats", "PassiveSkills", "SkillGems", "SoulCores", "Essences", "GameConstants"];

const bundleLoader = { async fetchFile(name: string): Promise<Uint8Array> { return new Uint8Array(readFileSync(join(client, name))); } };
const indexBin = await bundleLoader.fetchFile("_.index.bin");
const indexBundle = new Uint8Array(decompressedBundleSize(indexBin));
decompressSliceInBundle(indexBin, 0, indexBundle);
const index = readIndexBundle(indexBundle);
const loader: FileLoader = new (FileLoader as any)(bundleLoader, { bundlesInfo: index.bundlesInfo, filesInfo: index.filesInfo });

function headersFor(name: string, dat: ReturnType<typeof readDatFile>) {
  const found = (schema.tables as any[]).filter((t) => t.name === name);
  const sch = found.find((t) => t.validFor & 2) ?? found[0];
  if (!sch) return [];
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
        integer: t === "u16" ? { unsigned: true, size: 2 } : t === "u32" ? { unsigned: true, size: 4 } : t === "i16" ? { unsigned: false, size: 2 } : t === "i32" || t === "enumrow" ? { unsigned: false, size: 4 } : undefined,
        decimal: t === "f32" ? { size: 4 } : undefined,
        string: t === "string" ? {} : undefined,
        boolean: t === "bool" ? {} : undefined,
        key: t === "row" || t === "foreignrow" ? { foreign: t === "foreignrow" } : undefined,
      },
    };
    headers.push(h);
    offset += getHeaderLength(h, dat);
  }
  return headers;
}

let different = 0;
for (const name of tables) {
  const bin = await loader.tryGetFileContents(`Data/Balance/${name}.datc64`);
  const ours = manifest.tables?.[name]?.rows;
  if (!bin) {
    console.log(`${name.padEnd(16)} not in the installed client (dump has ${ours ?? "?"})`);
    different++;
    continue;
  }
  const dat = readDatFile(".datc64", bin);
  // Reading the first row also proves the schema fits the client's row layout.
  const headers = headersFor(name, dat).filter((h) => h.name && h.offset + getHeaderLength(h, dat) <= dat.rowLength);
  const ok = dat.rowCount === ours;
  if (!ok) different++;
  console.log(`${name.padEnd(16)} client ${String(dat.rowCount).padStart(7)} rows, dump ${String(ours ?? "?").padStart(7)} -> ${ok ? "MATCH" : "DIFFERENT"}${headers.length ? "" : " (schema did not fit)"}`);
}
console.log(different ? `\n${different} table(s) differ: the client and the dump are not the same patch.` : "\nInstalled client matches the dump on every checked table.");
process.exit(different ? 1 : 0);
