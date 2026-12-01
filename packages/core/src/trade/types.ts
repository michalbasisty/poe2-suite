/** Shapes of the (undocumented but stable) www.pathofexile.com/api/trade2 endpoints. */

export interface StatFilter {
  id: string;
  value?: { min?: number; max?: number; option?: string | number };
  disabled?: boolean;
}

export interface StatGroup {
  type: "and" | "or" | "not" | "count" | "weight";
  filters: StatFilter[];
  value?: { min?: number; max?: number };
  disabled?: boolean;
}

export interface FilterValue {
  min?: number;
  max?: number;
  option?: string | number | null;
}

export interface FilterGroup {
  disabled?: boolean;
  filters: Record<string, FilterValue>;
}

export interface TradeQuery {
  query: {
    status: { option: "online" | "onlineleague" | "any" | "securable" };
    name?: string;
    type?: string;
    stats?: StatGroup[];
    filters?: Record<string, FilterGroup>;
  };
  sort: Record<string, "asc" | "desc">;
}

export interface SearchResponse {
  id: string;
  complexity?: number;
  result: string[];
  total: number;
  inexact?: boolean;
}

export interface Price {
  type: string; // "~price" | "~b/o"
  amount: number;
  currency: string;
}

export interface Listing {
  id: string;
  listing: {
    indexed: string;
    method?: string;
    account: { name: string; online?: { league?: string; status?: string } | null; lastCharacterName?: string };
    price?: Price;
    stash?: { name: string; x: number; y: number };
  };
  item: {
    name: string;
    typeLine: string;
    baseType: string;
    ilvl?: number;
    icon?: string;
    corrupted?: boolean;
    explicitMods?: string[];
    implicitMods?: string[];
    runeMods?: string[];
    enchantMods?: string[];
    stackSize?: number;
    [k: string]: unknown;
  };
}

export interface FetchResponse {
  result: (Listing | null)[];
}

export interface League {
  id: string;
  realm?: string;
  text?: string;
}

export interface StatEntry {
  id: string;
  text: string;
  type: string;
  option?: { options: { id: number | string; text: string }[] };
}

export interface StatsResponse {
  result: { id: string; label: string; entries: StatEntry[] }[];
}
