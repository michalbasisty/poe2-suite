/**
 * Where numbers come from. Once stream B's calcBuild is served by the local server
 * (POST /api/planner/calc with a Build, answering a BuildResult), the planner uses it. Until then,
 * or when the server is down, it falls back to the in-browser mock and says so.
 */
import type { Build, BuildResult } from "@poe2/engine/build";
import type { PlannerData } from "../data/types.ts";
import { mockCalc } from "./mock.ts";

export type CalcMode = "engine" | "mock";

let engineAvailable: boolean | undefined;

export async function calculate(data: PlannerData, build: Build): Promise<{ result: BuildResult; mode: CalcMode }> {
  if (engineAvailable !== false) {
    try {
      const res = await fetch("/api/planner/calc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(build) });
      if (res.ok) {
        engineAvailable = true;
        return { result: (await res.json()) as BuildResult, mode: "engine" };
      }
      // 400/422: the engine is there but refused this build. Anything else: no engine behind the proxy.
      if (res.status !== 400 && res.status !== 422) engineAvailable = false;
    } catch {
      engineAvailable = false;
    }
  }
  return { result: mockCalc(data, build), mode: "mock" };
}

/** Try the engine again (after starting the server). */
export function retryEngine(): void {
  engineAvailable = undefined;
}
