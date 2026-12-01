import { parseNumbers } from "./parse.ts";
import type { ModSource, ParsedItem, ParsedMod, Rarity } from "./types.ts";

/**
 * Item as GGG's JSON APIs return it (trade fetch, character-window stash tabs).
 * Only the fields we read are typed.
 */
export interface ApiItem {
  id?: string;
  name?: string;
  typeLine?: string;
  baseType?: string;
  ilvl?: number;
  frameType?: number;
  rarity?: string;
  identified?: boolean;
  corrupted?: boolean;
  mirrored?: boolean;
  stackSize?: number;
  maxStackSize?: number;
  note?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  icon?: string;
  inventoryId?: string;
  sockets?: unknown[];
  properties?: { name: string; values: [string, number][]; displayMode?: number }[];
  requirements?: { name: string; values: [string, number][] }[];
  implicitMods?: string[];
  explicitMods?: string[];
  runeMods?: string[];
  enchantMods?: string[];
  fracturedMods?: string[];
  desecratedMods?: string[];
  craftedMods?: string[];
  extended?: { category?: string; subcategories?: string[] };
  [k: string]: unknown;
}

const FRAME_RARITY: Record<number, Rarity> = { 0: "Normal", 1: "Magic", 2: "Rare", 3: "Unique", 4: "Gem", 5: "Currency" };

/** Trade "extended.category" -> the Item Class text the clipboard uses. Partial; extend as needed. */
const CATEGORY_CLASS: Record<string, string> = {
  "armour.chest": "Body Armours",
  "armour.helmet": "Helmets",
  "armour.gloves": "Gloves",
  "armour.boots": "Boots",
  "armour.shield": "Shields",
  "accessory.ring": "Rings",
  "accessory.amulet": "Amulets",
  "accessory.belt": "Belts",
  jewel: "Jewels",
  currency: "Stackable Currency",
};

/** Strip GGG markup like "[Resistances|Resistance]" or "[Life]" to the display text. */
function clean(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1");
}

function mods(list: string[] | undefined, source: ModSource): ParsedMod[] {
  return (list ?? []).flatMap((raw) =>
    clean(raw)
      .split("\n")
      .map((text) => ({ text, source, values: parseNumbers(text) })),
  );
}

/** Convert GGG item JSON into the same ParsedItem shape the clipboard parser produces. */
export function parsedItemFromApi(it: ApiItem): ParsedItem {
  let rarity: Rarity = it.rarity && ["Normal", "Magic", "Rare", "Unique"].includes(it.rarity) ? (it.rarity as Rarity) : FRAME_RARITY[it.frameType ?? -1] ?? "Unknown";
  if (it.frameType === 4) rarity = "Gem";
  if (it.frameType === 5) rarity = "Currency";
  const props = (it.properties ?? []).map((p) => ({
    name: clean(p.name),
    value: p.values.map((v) => v[0]).join(", "),
    augmented: p.values.some((v) => v[1] === 1),
  }));
  const quality = props.find((p) => p.name === "Quality");
  const gemLevel = props.find((p) => p.name === "Level");
  const requirements: Record<string, number> = {};
  for (const r of it.requirements ?? []) {
    const n = Number.parseInt(r.values[0]?.[0] ?? "", 10);
    if (Number.isFinite(n)) requirements[clean(r.name).replace(/^Int(elligence)?$/, "Int").replace(/^Str(ength)?$/, "Str").replace(/^Dex(terity)?$/, "Dex")] = n;
  }
  const baseType = it.baseType ?? it.typeLine ?? "";
  return {
    itemClass: CATEGORY_CLASS[it.extended?.category ?? ""] ?? "",
    rarity,
    name: rarity === "Rare" || rarity === "Unique" ? (it.name ?? "") : "",
    baseType: rarity === "Magic" ? (it.typeLine ?? baseType) : baseType,
    itemLevel: it.ilvl,
    quality: quality ? parseNumbers(quality.value)[0] : undefined,
    stackSize: it.stackSize ? { current: it.stackSize, max: it.maxStackSize ?? it.stackSize } : undefined,
    gemLevel: rarity === "Gem" && gemLevel ? parseNumbers(gemLevel.value)[0] : undefined,
    sockets: it.sockets?.length,
    corrupted: !!it.corrupted,
    unidentified: it.identified === false,
    mirrored: !!it.mirrored,
    properties: props.filter((p) => p.value !== ""),
    requirements,
    mods: [
      ...mods(it.enchantMods, "enchant"),
      ...mods(it.runeMods, "rune"),
      ...mods(it.implicitMods, "implicit"),
      ...mods(it.fracturedMods, "fractured"),
      ...mods(it.explicitMods, "explicit"),
      ...mods(it.desecratedMods, "desecrated"),
      ...mods(it.craftedMods, "crafted"),
    ],
    note: it.note,
    unparsed: [],
  };
}
