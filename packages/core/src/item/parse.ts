import type { ModSource, ParsedItem, ParsedMod, Rarity } from "./types.ts";

const SEPARATOR = /^-{4,}$/;
const TAGS: Record<string, ModSource> = {
  implicit: "implicit",
  enchant: "enchant",
  enchanted: "enchant",
  rune: "rune",
  fractured: "fractured",
  desecrated: "desecrated",
  crafted: "crafted",
};
/** Property names that look like "Key: value" but are not modifiers. */
const PROPERTY_KEYS = new Set([
  "Quality",
  "Armour",
  "Evasion Rating",
  "Energy Shield",
  "Ward",
  "Block chance",
  "Chance to Block",
  "Physical Damage",
  "Elemental Damage",
  "Chaos Damage",
  "Fire Damage",
  "Cold Damage",
  "Lightning Damage",
  "Critical Hit Chance",
  "Attacks per Second",
  "Reload Time",
  "Weapon Range",
  "Spirit",
  "Limited to",
  "Radius",
  "Charges",
  "Lasts",
  "Recovers",
  "Consumes",
  "Currently has",
  "Cost",
  "Cast Time",
  "Cooldown Time",
  "Mana Cost",
  "Reservation",
  "Waystone Tier",
  "Area Level",
  "Item Quantity",
  "Item Rarity",
  "Monster Pack Size",
  "Experience",
]);

const NUMBER = /[+-]?\d+(?:\.\d+)?/g;

export function parseNumbers(line: string): number[] {
  return (line.match(NUMBER) ?? []).map(Number);
}

/**
 * Strip the advanced-copy (Ctrl+Alt+C) range annotations: "+87(80-89) to maximum Life"
 * becomes "+87 to maximum Life".
 */
function stripRanges(line: string): string {
  return line.replace(/\((?:[+-]?\d+(?:\.\d+)?)[–-](?:[+-]?\d+(?:\.\d+)?)\)/g, "");
}

function parseMod(raw: string): ParsedMod {
  let line = stripRanges(raw.trim());
  let source: ModSource = "explicit";
  const tag = line.match(/\s*\(([a-z]+)\)\s*$/i);
  if (tag && tag[1] && TAGS[tag[1].toLowerCase()]) {
    source = TAGS[tag[1].toLowerCase()]!;
    line = line.slice(0, tag.index).trim();
  }
  return { text: line, source, values: parseNumbers(line) };
}

function toRarity(raw: string): Rarity {
  // The game writes "Rarity: Rare", PoB writes "Rarity: RARE"; both mean the same thing.
  const names: Record<string, Rarity> = { normal: "Normal", magic: "Magic", rare: "Rare", unique: "Unique", currency: "Currency", gem: "Gem" };
  return names[raw.trim().toLowerCase()] ?? "Unknown";
}

/**
 * Parse the text PoE 2 puts on the clipboard when you press Ctrl+C (or Ctrl+Alt+C)
 * over an item. Tolerant: anything not recognised ends up as a mod line or in `unparsed`.
 */
export function parseItemText(text: string): ParsedItem {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  const sections: string[][] = [[]];
  for (const line of lines) {
    if (SEPARATOR.test(line)) sections.push([]);
    else if (line) sections[sections.length - 1]!.push(line);
  }
  const nonEmpty = sections.filter((s) => s.length > 0);
  const header = nonEmpty.shift() ?? [];

  const item: ParsedItem = {
    itemClass: "",
    rarity: "Unknown",
    name: "",
    baseType: "",
    corrupted: false,
    unidentified: false,
    mirrored: false,
    properties: [],
    requirements: {},
    mods: [],
    unparsed: [],
  };

  const names: string[] = [];
  for (const line of header) {
    const kv = line.match(/^([^:]+):\s*(.*)$/);
    if (kv && kv[1] === "Item Class") item.itemClass = kv[2]!;
    else if (kv && kv[1] === "Rarity") item.rarity = toRarity(kv[2]!);
    else names.push(line);
  }
  if (names.length >= 2) {
    item.name = names[0]!;
    item.baseType = names[1]!;
  } else if (names.length === 1) {
    item.baseType = names[0]!;
  }
  if (item.itemClass.includes("Gem")) item.rarity = "Gem";
  if (item.itemClass === "Stackable Currency" && item.rarity === "Unknown") item.rarity = "Currency";

  for (const section of nonEmpty) {
    let consumed = false;
    const modLines: string[] = [];
    for (const line of section) {
      if (/^\{.*\}$/.test(line)) continue; // advanced-copy affix headers
      if (line === "Corrupted") {
        item.corrupted = true;
        consumed = true;
        continue;
      }
      if (line === "Unidentified") {
        item.unidentified = true;
        consumed = true;
        continue;
      }
      if (line === "Mirrored") {
        item.mirrored = true;
        consumed = true;
        continue;
      }
      const kv = line.match(/^([A-Za-z][A-Za-z ]*?):\s*(.+)$/);
      if (kv) {
        const key = kv[1]!;
        const value = kv[2]!;
        if (key === "Item Level") {
          item.itemLevel = Number(value);
          consumed = true;
          continue;
        }
        if (key === "Note") {
          item.note = value;
          consumed = true;
          continue;
        }
        if (key === "Requires" || key === "Requirements") {
          for (const part of value.split(",")) {
            const m = part.trim().match(/^(?:(Level)\s+(\d+)|(\d+)\s+(\w+))/);
            if (m?.[1]) item.requirements.Level = Number(m[2]);
            else if (m?.[3]) item.requirements[m[4]!] = Number(m[3]);
          }
          consumed = true;
          continue;
        }
        if (key === "Stack Size") {
          const m = value.match(/([\d,]+)\s*\/\s*([\d,]+)/);
          if (m) item.stackSize = { current: Number(m[1]!.replace(/,/g, "")), max: Number(m[2]!.replace(/,/g, "")) };
          consumed = true;
          continue;
        }
        if (key === "Sockets") {
          item.sockets = value.split(/\s+/).filter(Boolean).length;
          consumed = true;
          continue;
        }
        if (key === "Level" && item.rarity === "Gem") {
          item.gemLevel = parseInt(value, 10);
          consumed = true;
          continue;
        }
        if (key === "Level" || key === "Str" || key === "Dex" || key === "Int") {
          // old-style multi-line "Requirements:" block
          item.requirements[key] = parseInt(value, 10);
          consumed = true;
          continue;
        }
        if (PROPERTY_KEYS.has(key) || item.rarity === "Gem") {
          const augmented = /\(augmented\)/.test(value);
          const clean = value.replace(/\s*\(augmented\)/, "").trim();
          if (key === "Quality") item.quality = parseNumbers(clean)[0];
          item.properties.push({ name: key, value: clean, augmented });
          consumed = true;
          continue;
        }
      }
      if (line === "Requirements:") {
        consumed = true;
        continue;
      }
      modLines.push(line);
    }
    // A section where nothing looked like a property is treated as a block of mods.
    // Unique flavour text also lands here; it simply won't match any trade stat.
    if (modLines.length) {
      if (item.rarity === "Gem" || item.rarity === "Currency") item.unparsed.push(...modLines);
      else item.mods.push(...modLines.map(parseMod));
    } else if (!consumed) {
      item.unparsed.push(...section);
    }
  }
  return item;
}
