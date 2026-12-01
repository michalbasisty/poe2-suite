import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Patch, PatchChangeReport } from "../patch/types.ts";
import type { RawMinionCalc } from "../minion/types.ts";

/**
 * Runs Path of Building PoE2's calc engine headless under LuaJIT and talks to it over
 * stdin/stdout (see lua/bridge.lua). The engine is a separate process so the desktop app and
 * a website backend can both use it, and so a PoB update is a folder swap, not a rebuild.
 */

const RPC_PREFIX = "@@RPC ";
export const BRIDGE_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "lua", "bridge.lua");

export interface PobEngineOptions {
  /** PathOfBuilding-PoE2 checkout (the folder holding src/ and runtime/). */
  pobPath: string;
  /** LuaJIT binary. Default "luajit". */
  luajit?: string;
  /** Per-request timeout. Loading the engine takes a while; default 120 s. */
  timeoutMs?: number;
  /** Script the interpreter runs. Default: our bridge.lua. Tests swap in a fake. */
  bridgeScript?: string;
  /** Receives PoB's own console output (stderr). */
  onLog?: (line: string) => void;
}

export interface EngineSummary {
  className?: string;
  ascendancy?: string;
  level?: number;
  mainSocketGroup?: number;
  player: Record<string, number | string | boolean>;
}

export interface MinionGem {
  gemId: string;
  name: string;
  minions: string[];
}

export class EngineError extends Error {}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class PobEngine {
  private proc?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private ready?: Promise<void>;
  private readonly opts: Required<Omit<PobEngineOptions, "onLog">> & Pick<PobEngineOptions, "onLog">;

  constructor(opts: PobEngineOptions) {
    this.opts = { luajit: "luajit", timeoutMs: 120_000, bridgeScript: BRIDGE_SCRIPT, ...opts, pobPath: resolve(opts.pobPath) };
  }

  /** Start LuaJIT and wait until PoB has loaded its data. Called by every request. */
  start(): Promise<void> {
    if (this.ready) return this.ready;
    const src = join(this.opts.pobPath, "src");
    if (!existsSync(join(src, "HeadlessWrapper.lua"))) {
      return Promise.reject(new EngineError(`No PoB checkout at ${this.opts.pobPath} (missing src/HeadlessWrapper.lua)`));
    }
    this.ready = new Promise<void>((resolveReady, rejectReady) => {
      const proc = spawn(this.opts.luajit, [this.opts.bridgeScript], {
        cwd: src,
        env: { ...process.env, POE2_BRIDGE_RUNTIME: join(this.opts.pobPath, "runtime", "lua") },
      });
      this.proc = proc;
      const startTimer = setTimeout(() => rejectReady(new EngineError("PoB engine did not start in time")), this.opts.timeoutMs);
      this.pending.set(0, {
        resolve: () => { clearTimeout(startTimer); resolveReady(); },
        reject: (e) => { clearTimeout(startTimer); rejectReady(e); },
        timer: startTimer,
      });

      createInterface({ input: proc.stdout }).on("line", (line) => this.onLine(line));
      createInterface({ input: proc.stderr }).on("line", (line) => this.opts.onLog?.(line));
      proc.on("error", (err) => this.failAll(new EngineError(`Could not run ${this.opts.luajit}: ${err.message}`)));
      proc.on("exit", (code) => this.failAll(new EngineError(`PoB engine exited (code ${code})`)));
    });
    return this.ready;
  }

  private onLine(line: string): void {
    if (!line.startsWith(RPC_PREFIX)) {
      this.opts.onLog?.(line);
      return;
    }
    let msg: { id?: number; result?: unknown; error?: string };
    try {
      msg = JSON.parse(line.slice(RPC_PREFIX.length));
    } catch {
      this.opts.onLog?.(`bad bridge line: ${line}`);
      return;
    }
    const p = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    this.pending.delete(msg.id!);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new EngineError(msg.error));
    else p.resolve(msg.result);
  }

  private failAll(err: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
    this.proc = undefined;
    this.ready = undefined;
  }

  /** Requests are handled one at a time by the engine, in order. */
  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.start();
    const proc = this.proc;
    if (!proc) throw new EngineError("PoB engine is not running");
    const id = this.nextId++;
    return new Promise<T>((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rej(new EngineError(`${method} timed out`));
      }, this.opts.timeoutMs);
      this.pending.set(id, { resolve: res as (v: unknown) => void, reject: rej, timer });
      proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }

  ping() {
    return this.call<{ ok: boolean; pobVersion?: string }>("ping");
  }

  loadBuildXml(xml: string, name?: string) {
    return this.call<EngineSummary>("loadBuildXml", { xml, name });
  }

  newBuild() {
    return this.call<EngineSummary>("newBuild");
  }

  addSocketGroup(gems: { gemId: string; level?: number; quality?: number; count?: number }[], label?: string) {
    return this.call<{ groupIndex: number }>("addSocketGroup", { gems, label });
  }

  /** Apply our patch layer. Replaces whatever was applied before. */
  async applyPatches(patches: Patch[]) {
    return this.call<{ reports: PatchChangeReport[]; applied: string[] }>("applyPatches", { patches });
  }

  summary() {
    return this.call<EngineSummary>("summary");
  }

  /** Every minion type and minion skill in the loaded build, each calculated as main skill. */
  async minions(): Promise<RawMinionCalc[]> {
    const r = await this.call<{ minions: RawMinionCalc[] | Record<string, never> }>("minions");
    // dkjson encodes an empty Lua table as {}.
    return Array.isArray(r.minions) ? r.minions : [];
  }

  minionGems() {
    return this.call<MinionGem[]>("minionGems");
  }

  minionData(id: string) {
    return this.call<Record<string, number | string | boolean> | null>("minionData", { id });
  }

  stop(): void {
    this.proc?.stdin.end();
    this.proc?.kill();
    this.failAll(new EngineError("PoB engine stopped"));
  }
}
