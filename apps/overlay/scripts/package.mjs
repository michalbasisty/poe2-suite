// Build a portable Windows folder: Electron runtime + the built panel + the craft data.
// Usage: pnpm --filter @poe2/overlay package   (builds the renderer first)
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const appDir = resolve(import.meta.dirname, "..");
const root = resolve(appDir, "../..");
const electronDist = join(appDir, "node_modules/electron/dist");
const out = join(root, "overlay-app/PoE2Crafter");

if (!existsSync(join(appDir, "dist/index.html"))) throw new Error("Build the panel first: pnpm --filter @poe2/overlay build");
if (!existsSync(join(electronDist, "electron.exe"))) throw new Error("Electron is not installed: pnpm install");

// A running panel holds its own files open, which Windows refuses to delete. It has to restart to pick
// up the new build, so close it here — but only this checkout's copy: another checkout's window is
// somebody else's app. (Windows occasionally keeps a handle for a moment after the kill, hence the
// retries on the operations below.)
if (process.platform === "win32") {
  try {
    const list = execFileSync(
      "powershell",
      ["-NoProfile", "-Command", `Get-Process PoE2Crafter -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith('${out.replace(/'/g, "''")}', 'OrdinalIgnoreCase') } | ForEach-Object { $_.Id }`],
      { encoding: "utf8" },
    );
    for (const id of list.split(/\s+/).filter(Boolean)) {
      try {
        execFileSync("taskkill", ["/PID", id, "/T", "/F"], { stdio: "ignore" });
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* no process list, none running */
  }
}

function retry(what, fn) {
  let last;
  for (let i = 0; i < 10; i++) {
    try {
      return fn();
    } catch (e) {
      last = e;
      if (e.code !== "EPERM" && e.code !== "EBUSY" && e.code !== "ENOTEMPTY") throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
  throw new Error(`${what} kept failing with ${last?.code ?? last}: ${last?.message ?? ""}`);
}

retry("Removing the previous build", () => rmSync(out, { recursive: true, force: true }));
mkdirSync(out, { recursive: true });
retry("Copying Electron", () => cpSync(electronDist, out, { recursive: true }));
retry("Removing default_app.asar", () => rmSync(join(out, "resources/default_app.asar"), { force: true }));

const app = join(out, "resources/app");
mkdirSync(join(app, "electron"), { recursive: true });
retry("Copying the shell", () => cpSync(join(appDir, "electron"), join(app, "electron"), { recursive: true }));
retry("Copying the panel", () => cpSync(join(appDir, "dist"), join(app, "dist"), { recursive: true }));
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "poe2-crafter", version: "0.1.0", main: "electron/main.cjs" }, null, 2));

retry("Renaming the exe", () => renameSync(join(out, "electron.exe"), join(out, "PoE2Crafter.exe")));
// cpSync keeps electron.exe's own timestamp, which is older than our sources: without this the
// launcher would think the package is stale on every start and rebuild it again.
const exe = join(out, "PoE2Crafter.exe");
const now = new Date();
utimesSync(exe, now, now);
console.log(`Packaged: ${exe}`);
