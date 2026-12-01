import { decodeBuildCode } from "./build/code.ts";
import { summarizeBuildXml, type BuildSummary } from "./build/summary.ts";
import { PobEngine, type EngineSummary, type PobEngineOptions } from "./engine/PobEngine.ts";
import { armyDps, buildMinionReports, type ReportOptions } from "./minion/report.ts";
import type { MinionReport } from "./minion/types.ts";
import { patchHealth, selectPatches, type PatchHealth } from "./patch/patchset.ts";

export interface PlannerOptions extends PobEngineOptions {
  /** Raw patch objects (validated here). */
  patches?: unknown[];
  /** Only apply patches up to this game version. */
  gameVersion?: string;
}

export interface PlannerResult {
  build: BuildSummary;
  engine: EngineSummary;
  minions: MinionReport[];
  armyDps: number;
  patches: PatchHealth;
}

/** One-call entry point: build code or XML in, full calc with minion detail out. */
export class Planner {
  readonly engine: PobEngine;
  private patchesApplied?: PatchHealth;

  constructor(private readonly opts: PlannerOptions) {
    this.engine = new PobEngine(opts);
  }

  private async ensurePatches(): Promise<PatchHealth> {
    if (this.patchesApplied) return this.patchesApplied;
    const patches = selectPatches(this.opts.patches ?? [], { gameVersion: this.opts.gameVersion });
    const { reports } = await this.engine.applyPatches(patches);
    this.patchesApplied = patchHealth(Array.isArray(reports) ? reports : []);
    return this.patchesApplied;
  }

  async analyse(codeOrXml: string, report: ReportOptions = {}): Promise<PlannerResult> {
    const xml = codeOrXml.trimStart().startsWith("<") ? codeOrXml : decodeBuildCode(codeOrXml);
    const build = summarizeBuildXml(xml);
    const patches = await this.ensurePatches();
    const engine = await this.engine.loadBuildXml(xml);
    const minions = buildMinionReports(await this.engine.minions(), report);
    return { build, engine, minions, armyDps: armyDps(minions), patches };
  }

  stop(): void {
    this.engine.stop();
  }
}
