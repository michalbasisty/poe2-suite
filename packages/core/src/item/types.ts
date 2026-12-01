/** Where a modifier line came from, as tagged in the in-game Ctrl+C text. */
export type ModSource =
  | "explicit"
  | "implicit"
  | "enchant"
  | "rune"
  | "fractured"
  | "desecrated"
  | "crafted"
  | "unknown";

export type Rarity = "Normal" | "Magic" | "Rare" | "Unique" | "Currency" | "Gem" | "Unknown";

export interface ParsedMod {
  /** The line as it appeared, minus the trailing "(implicit)"-style tag. */
  text: string;
  source: ModSource;
  /** Numbers found in the line, in order. "Adds 5 to 10" -> [5, 10]. Signed. */
  values: number[];
}

export interface ParsedProperty {
  name: string;
  value: string;
  augmented: boolean;
}

export interface ParsedItem {
  itemClass: string;
  rarity: Rarity;
  /** Unique/rare name. Empty for normal/magic/currency. */
  name: string;
  /** Base type, e.g. "Expert Hexer's Robe". For magic items this is the full magic name. */
  baseType: string;
  itemLevel?: number;
  quality?: number;
  stackSize?: { current: number; max: number };
  gemLevel?: number;
  sockets?: number;
  corrupted: boolean;
  unidentified: boolean;
  mirrored: boolean;
  properties: ParsedProperty[];
  requirements: Record<string, number>;
  mods: ParsedMod[];
  /** Raw "Note:" line, e.g. "~price 5 exalted". */
  note?: string;
  /** Sections we did not understand, kept for debugging. */
  unparsed: string[];
}
