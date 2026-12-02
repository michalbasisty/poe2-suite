import type { PlannerBase, PlannerMod } from "./types.ts";

/** Can this mod roll on this base? The first spawn tag the base has decides, as in game. */
export function canRoll(mod: PlannerMod, base: PlannerBase): boolean {
  const tags = new Set(base.tags);
  for (const t of mod.spawn) {
    const zero = t.startsWith("!");
    const tag = zero ? t.slice(1) : t;
    if (tags.has(tag)) return !zero;
  }
  return false;
}

/** Item classes each slot takes. */
export function classesForSlot(slot: string): RegExp {
  if (slot.startsWith("Weapon")) return /^(One Hand .*|Two Hand .*|Bow|Crossbow|Spear|Flail|Warstaff|Staff|Wand|Sceptre|Dagger|Claw|Talisman)$/;
  if (slot.startsWith("Offhand")) return /^(Shield|Buckler|Focus|Quiver|One Hand .*|Dagger|Claw|Spear|Flail|Wand|Sceptre)$/;
  if (slot.startsWith("Ring")) return /^Ring$/;
  if (slot.startsWith("Flask")) return /Flask$/;
  if (slot.startsWith("Charm")) return /^(Charm|UtilityFlask)$/;
  if (slot.startsWith("Jewel")) return /Jewel/;
  return new RegExp(`^${slot}$`);
}

/** Replace each (a-b) range in a mod's text with the rolled value, in stat order. */
export function rolledText(mod: PlannerMod, values?: number[]): string {
  let i = 0;
  return mod.text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (whole) => {
    const v = values?.[i];
    const s = mod.stats[i];
    i++;
    if (v === undefined || !s) return whole;
    return String(v);
  });
}
