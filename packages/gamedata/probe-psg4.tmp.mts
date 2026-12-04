// Are the four passives this character allocates anywhere in the client's graph?
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decompressedBundleSize, decompressSliceInBundle, FileLoader, readIndexBundle } from "pathofexile-dat/bundles.js";
import { parsePsg } from "./src/psg.ts";

const gameDir = "E:\\steam\\steamapps\\common\\Path of Exile 2";
const bundleLoader = { async fetchFile(name: string) { return new Uint8Array(readFileSync(join(gameDir, "Bundles2", name))); } };
const indexBin = await bundleLoader.fetchFile("_.index.bin");
const indexBytes = new Uint8Array(decompressedBundleSize(indexBin));
decompressSliceInBundle(indexBin, 0, indexBytes);
const index = readIndexBundle(indexBytes);
const pathReps = new Uint8Array(decompressedBundleSize(index.pathRepsBundle));
decompressSliceInBundle(index.pathRepsBundle, 0, pathReps);
const loader = new FileLoader(bundleLoader as never, { bundlesInfo: index.bundlesInfo, filesInfo: index.filesInfo });

const bin = await loader.tryGetFileContents("Metadata/PassiveSkillGraph.psg");
if (!bin) throw new Error("psg not found");
const psg = parsePsg(bin);
const wanted = new Set([21935, 33914, 57776, 60013]);
const inGroup = new Set<number>();
const asConnection = new Set<number>();
for (const g of psg.groups) {
  for (const n of g.nodes) {
    inGroup.add(n.hash);
    for (const c of n.connections) if (wanted.has(c)) asConnection.add(c);
  }
}
console.log("psg groups:", psg.groups.length, "| nodes in groups:", inGroup.size);
for (const h of [...wanted]) console.log(h, "| in a group:", inGroup.has(h), "| only a connection:", asConnection.has(h));
