import type { ParsedItem } from "../item/types.ts";

export interface StashItem {
  /** Stable id: GGG item id when known, otherwise a hash of the item text + position. */
  id: string;
  tabId: string;
  item: ParsedItem;
  /** Units in the stack (1 for non-stackables). */
  quantity: number;
  x?: number;
  y?: number;
  icon?: string;
}

export interface StashTab {
  id: string;
  name: string;
  index: number;
  type?: string;
  colour?: string;
  items: StashItem[];
}

export interface Stash {
  league: string;
  tabs: StashTab[];
  importedAt: string;
  source: "item-text" | "api-json" | "session";
}

/** Price for one unit of an item, in a named currency. */
export interface UnitPrice {
  amount: number;
  currency: string;
  source: string;
  confidence: "low" | "medium" | "high";
  /** When the price was looked up (ISO). */
  at: string;
  detail?: string;
}

export interface PricedItem extends StashItem {
  price?: UnitPrice;
  /** quantity * unit price, in the valuation's base currency. */
  value?: number;
}

export interface TabValue {
  tabId: string;
  name: string;
  value: number;
  items: number;
  priced: number;
}

export interface StashValuation {
  league: string;
  baseCurrency: string;
  total: number;
  tabs: TabValue[];
  byRarity: Record<string, number>;
  items: PricedItem[];
  /** Items with no price from any source. */
  unpriced: number;
  at: string;
}

export interface Snapshot {
  at: string;
  league: string;
  baseCurrency: string;
  total: number;
  tabs: { tabId: string; name: string; value: number }[];
}
