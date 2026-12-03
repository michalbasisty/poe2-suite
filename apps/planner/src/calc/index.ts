/**
 * Where numbers come from: the local server's calcBuild (POST /api/planner/calc), with the in-browser
 * mock as a fallback while it is unreachable.
 *
 * The engine is not pinned off after one failure: the planner page usually loads while the API is
 * still starting, and a failed first request used to leave the whole session on mock numbers. Each
 * calculation tries again, with a short backoff so a genuinely missing API is not hammered.
 */
import type { Build, BuildResult } from "@poe2/engine/build";
import type { PlannerData } from "../data/types.ts";
import { mockCalc } from "./mock.ts";

export type CalcMode = "engine" | "mock";

/** No more attempts until then; a failed request sets it, a good one clears it. */
let retryAfter = 0;

export async function calculate(data: PlannerData, build: Build): Promise<{ result: BuildResult; mode: CalcMode }> {
  if (Date.now() >= retryAfter) {
    try {
      const res = await fetch("/api/planner/calc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(build) });
      if (res.ok) {
        retryAfter = 0;
        return { result: (await res.json()) as BuildResult, mode: "engine" };
      }
      // 400/422: the engine is there but refused this build, so keep the engine badge honest and try
      // again on the next edit. Anything else means the proxy has nothing behind it.
      retryAfter = res.status === 400 || res.status === 422 ? 0 : Date.now() + 3000;
    } catch {
      retryAfter = Date.now() + 3000;
    }
  }
  return { result: mockCalc(data, build), mode: "mock" };
}

/** Try the engine again now (the "retry engine" badge). */
export function retryEngine(): void {
  retryAfter = 0;
}
