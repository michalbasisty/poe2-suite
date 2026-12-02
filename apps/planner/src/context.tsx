import { createContext, useContext } from "react";
import type { Build, BuildResult } from "@poe2/engine/build";
import type { CalcMode } from "./calc/index.ts";
import type { PlannerClass, PlannerData } from "./data/types.ts";
import type { HistoryAction } from "./state/build.ts";
import type { TreeIndex } from "./tree/logic.ts";

export interface Planner {
  data: PlannerData;
  idx: TreeIndex;
  build: Build;
  cls: PlannerClass;
  dispatch: (a: HistoryAction) => void;
  result?: BuildResult;
  mode: CalcMode;
  /** Open the breakdown of a number by its path in BuildResult. */
  showBreakdown: (path: string) => void;
}

export const PlannerContext = createContext<Planner | null>(null);

export function usePlanner(): Planner {
  const p = useContext(PlannerContext);
  if (!p) throw new Error("usePlanner outside PlannerContext");
  return p;
}

export function fmt(n: number | undefined, digits = 0): string {
  if (n === undefined || !Number.isFinite(n)) return "-";
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}
