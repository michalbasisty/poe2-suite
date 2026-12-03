// Smoke test for the in-game overlay: runs the packaged panel (or Electron from the repo) with the
// smoke hooks in electron/main.cjs, captures the window, and checks the image is real.
//
//   node apps/overlay/scripts/smoke.mjs             # craft tab
//   node apps/overlay/scripts/smoke.mjs price       # price tab (needs the local API for a real answer)
//   node apps/overlay/scripts/smoke.mjs stash
//
// Exit code 0 means the panel rendered. The image path is printed for a look.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const appDir = resolve(import.meta.dirname, "..");
const root = resolve(appDir, "../..");
const view = (process.argv[2] ?? "craft").toLowerCase();
if (!["craft", "price", "stash"].includes(view)) {
  console.error(`Unknown view "${view}". Use craft, price or stash.`);
  process.exit(2);
}

const outDir = join(root, ".data", "smoke");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `overlay-${view}.png`);

const packaged = join(root, "overlay-app", "PoE2Crafter", "PoE2Crafter.exe");
const electron = join(appDir, "node_modules", "electron", "dist", "electron.exe");
const [file, args] = existsSync(packaged) ? [packaged, []] : existsSync(electron) ? [electron, ["electron/main.cjs"]] : [undefined, []];
if (!file) {
  console.error("Neither the packaged overlay (overlay-app/PoE2Crafter) nor Electron is installed. Run pnpm install or Setup.cmd.");
  process.exit(2);
}

// Price and Stash read the local API; say so instead of reporting a broken tab.
const api = process.env.POE2_API ?? "http://127.0.0.1:8787";
if (view !== "craft") {
  try {
    const r = await fetch(`${api}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) console.warn(`warning: ${api}/api/health answered ${r.status}; start the API (pnpm dev:mock) for a real answer.`);
  } catch {
    console.warn(`warning: the local API is not running at ${api}; the ${view} tab will show its offline message.`);
  }
}

console.log(`Smoke: ${view} tab -> ${out}`);
const child = spawn(file, args, {
  cwd: existsSync(packaged) ? dirname(packaged) : appDir,
  env: {
    ...process.env,
    CRAFT_SMOKE: out,
    CRAFT_SMOKE_VIEW: view === "craft" ? "" : view,
    CRAFT_SMOKE_TARGET: view === "craft" ? "1" : "",
  },
  stdio: "inherit",
});

const timer = setTimeout(() => {
  console.error("The overlay did not finish in 90 s.");
  child.kill();
  process.exit(1);
}, 90_000);

child.on("exit", (code) => {
  clearTimeout(timer);
  if (!existsSync(out)) {
    console.error("No screenshot was written: the panel did not start.");
    process.exit(1);
  }
  const size = statSync(out).size;
  if (size < 10_000) {
    console.error(`Screenshot is only ${size} bytes: the panel probably failed to render.`);
    process.exit(1);
  }
  console.log(`OK: ${size} bytes, ${out}`);
});
