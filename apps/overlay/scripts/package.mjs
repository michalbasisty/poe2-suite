// Build a portable Windows folder: Electron runtime + the built panel + the craft data.
// Usage: pnpm --filter @poe2/overlay package   (builds the renderer first)
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const appDir = resolve(import.meta.dirname, "..");
const root = resolve(appDir, "../..");
const electronDist = join(appDir, "node_modules/electron/dist");
const out = join(root, "overlay-app/PoE2Crafter");

if (!existsSync(join(appDir, "dist/index.html"))) throw new Error("Build the panel first: pnpm --filter @poe2/overlay build");
if (!existsSync(join(electronDist, "electron.exe"))) throw new Error("Electron is not installed: pnpm install");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(electronDist, out, { recursive: true });
rmSync(join(out, "resources/default_app.asar"), { force: true });

const app = join(out, "resources/app");
mkdirSync(join(app, "electron"), { recursive: true });
cpSync(join(appDir, "electron"), join(app, "electron"), { recursive: true });
cpSync(join(appDir, "dist"), join(app, "dist"), { recursive: true });
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "poe2-crafter", version: "0.1.0", main: "electron/main.cjs" }, null, 2));

renameSync(join(out, "electron.exe"), join(out, "PoE2Crafter.exe"));
console.log(`Packaged: ${join(out, "PoE2Crafter.exe")}`);
