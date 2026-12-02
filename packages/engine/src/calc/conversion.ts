import { context, type ModContext, type ModStore } from "../mods.ts";
import { DAMAGE_TYPES, type DamageType } from "./hit.ts";

/**
 * Conversion and "gain as extra", applied to base + added damage before modifiers.
 *
 * Rule used: damage is scaled only by modifiers of the type it ends up as. That is our reading
 * of PoE 2 and still needs checking in game (milestone checklist), hence `verified: false`.
 * Order follows the game's damage type order: Physical -> Lightning -> Cold -> Fire -> Chaos.
 */
export const CONVERSION_RULE = { finalTypeOnly: true, verified: false };

const ORDER: DamageType[] = ["Physical", "Lightning", "Cold", "Fire", "Chaos"];
const ELEMENTS: DamageType[] = ["Lightning", "Cold", "Fire"];

export type Ranges = Record<DamageType, { min: number; max: number }>;

export interface ConversionLine {
  from: DamageType;
  to: DamageType;
  kind: "convert" | "gain";
  percent: number;
}

function sources(from: DamageType): string[] {
  return [from, ...(ELEMENTS.includes(from) ? ["Elemental"] : [])];
}

export function applyConversion(store: ModStore, ranges: Ranges, ctx: ModContext = context([])): { ranges: Ranges; lines: ConversionLine[] } {
  const out = Object.fromEntries(DAMAGE_TYPES.map((t) => [t, { ...ranges[t] }])) as Ranges;
  const lines: ConversionLine[] = [];

  // Gain as extra: based on the damage before conversion.
  const gained = Object.fromEntries(DAMAGE_TYPES.map((t) => [t, { min: 0, max: 0 }])) as Ranges;
  for (const from of DAMAGE_TYPES) {
    for (const to of DAMAGE_TYPES) {
      const pct =
        sources(from).reduce((s, f) => s + store.sum("BASE", [`Gain${f}As${to}`], ctx), 0) + store.sum("BASE", [`GainAllAs${to}`], ctx);
      if (pct <= 0 || from === to) continue;
      gained[to].min += (ranges[from].min * pct) / 100;
      gained[to].max += (ranges[from].max * pct) / 100;
      lines.push({ from, to, kind: "gain", percent: pct });
    }
  }

  // Conversion: each source type in order, capped at 100% (scaled down if over).
  for (const from of ORDER) {
    const targets = ORDER.slice(ORDER.indexOf(from) + 1);
    const wanted = targets.map((to) => ({ to, pct: sources(from).reduce((s, f) => s + store.sum("BASE", [`Convert${f}To${to}`], ctx), 0) }));
    const total = wanted.reduce((s, w) => s + w.pct, 0);
    if (total <= 0) continue;
    const scale = total > 100 ? 100 / total : 1;
    const src = { ...out[from] };
    for (const w of wanted) {
      if (w.pct <= 0) continue;
      const pct = w.pct * scale;
      out[w.to].min += (src.min * pct) / 100;
      out[w.to].max += (src.max * pct) / 100;
      lines.push({ from, to: w.to, kind: "convert", percent: pct });
    }
    const kept = 1 - Math.min(100, total) / 100;
    out[from] = { min: src.min * kept, max: src.max * kept };
  }

  for (const t of DAMAGE_TYPES) {
    out[t].min += gained[t].min;
    out[t].max += gained[t].max;
  }
  return { ranges: out, lines };
}
