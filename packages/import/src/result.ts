import type { Build, ItemSlot } from "@poe2/engine";
import type { ItemImport } from "./items.ts";

/** What every build import returns: the build, and everything it couldn't carry over. */
export interface ImportResult {
  build: Build;
  /** Things the user should know: skipped slots, unknown gems, tree nodes not in game data. */
  warnings: string[];
  /** Per item: lines we couldn't read or match to a mod, for the item editor to show. */
  items: ({ slot: ItemSlot; name: string } & ItemImport)[];
}

/**
 * tree.choices value for "+5 to any Attribute" nodes, as calcBuild reads it (stream B,
 * engine/src/calc/build.ts). Kept here too until both branches meet on main.
 */
export const ATTRIBUTE_CHOICE = { Str: 1, Dex: 2, Int: 3 } as const;
