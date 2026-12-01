// @poe2/planner: the build planner engine. No UI here, so a desktop app or a website can use it.
//
// - PobEngine runs Path of Building PoE2's own calc engine headless (LuaJIT, separate process).
// - The patch layer applies our corrections on top of PoB's data so we can follow a game patch
//   before PoB ships an update, and tells us when PoB catches up.
// - Minion reports cover every minion and every minion skill in a build, with damage by type,
//   crit, speed, DoTs, defences and whole-army totals.

export { decodeBuildCode, encodeBuildCode } from "./build/code.ts";
export { summarizeBuildXml, type BuildSummary, type BuildSocketGroup, type BuildGem } from "./build/summary.ts";

export * from "./patch/types.ts";
export { validatePatch, selectPatches, patchHealth, compareVersions, PatchError, type PatchHealth, type SelectOptions } from "./patch/patchset.ts";
export { loadPatchDir } from "./patch/load.ts";

export * from "./minion/types.ts";
export { buildMinionReports, minionOffence, minionDefence, armyDps, type ReportOptions } from "./minion/report.ts";

export { PobEngine, EngineError, BRIDGE_SCRIPT, type PobEngineOptions, type EngineSummary, type MinionGem } from "./engine/PobEngine.ts";
export { Planner, type PlannerOptions, type PlannerResult } from "./planner.ts";
