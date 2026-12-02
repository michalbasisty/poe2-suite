import { join } from "node:path";
import { GameData } from "@poe2/gamedata";
import { ItemResolver } from "../src/index.ts";

/** A slice of the real 0.5.5.10 game data (mods, bases and stat descriptions used in these tests). */
export const gd = GameData.fromDir(join(import.meta.dirname, "fixtures", "gd-mini"));
export const resolver = new ItemResolver(gd);
