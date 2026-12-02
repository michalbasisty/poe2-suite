import { parseItemText, type ParsedItem } from "@poe2/core";
import type { BuildItem } from "@poe2/engine";
import type { ItemImport, ItemInput, ItemLine, ItemResolver, LineKind } from "./items.ts";

/** Item from the text the game copies with Ctrl+C (or Ctrl+Alt+C). Uses the shared core parser. */
export function itemFromText(resolver: ItemResolver, text: string): ItemImport {
  const parsed = parseItemText(text);
  const headers = advancedHeaders(text);
  if (!headers.length) return itemFromParsed(resolver, parsed);
  // Attach each advanced-copy header to its lines, in order.
  let at = 0;
  const extra = parsed.mods.map((m) => {
    const i = headers.findIndex((h, idx) => idx >= at && h.text === m.text);
    if (i < 0) return {};
    at = i + 1;
    const h = headers[i]!;
    return { modGroup: h.group, affixName: h.name, affixType: h.type };
  });
  return itemFromParsed(resolver, parsed, extra);
}

const HEADER = /^\{\s*(?:(\w+)\s+)?(?:(Prefix|Suffix|Implicit|Unique|Corrupted)\s+)?Modifier(?:\s+"([^"]+)")?.*\}$/;

/** Lines under the "{ Prefix Modifier "Healthy" (Tier: 4) }" headers of Ctrl+Alt+C, grouped per mod. */
export function advancedHeaders(text: string): { text: string; group: number; name?: string; type?: ItemLine["affixType"] }[] {
  const out: { text: string; group: number; name?: string; type?: ItemLine["affixType"] }[] = [];
  let group = -1;
  let next = 0;
  let name: string | undefined;
  let type: ItemLine["affixType"];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (/^-{4,}$/.test(line) || !line) {
      group = -1;
      continue;
    }
    const h = HEADER.exec(line);
    if (h) {
      group = next++;
      name = h[3];
      const t = (h[2] ?? h[1] ?? "").toLowerCase();
      type = (["prefix", "suffix", "implicit", "unique", "corrupted"] as const).find((x) => x === t);
      continue;
    }
    if (group < 0) continue;
    const clean = line
      .replace(/\((?:[+-]?\d+(?:\.\d+)?)[–-](?:[+-]?\d+(?:\.\d+)?)\)/g, "")
      .replace(/\s*\(([a-z]+)\)\s*$/i, "")
      .trim();
    out.push({ text: clean, group, name, type });
  }
  return out;
}

const KIND: Record<string, LineKind> = {
  explicit: "explicit",
  implicit: "implicit",
  enchant: "enchant",
  rune: "rune",
  fractured: "fractured",
  desecrated: "desecrated",
  crafted: "crafted",
};

export function itemFromParsed(resolver: ItemResolver, parsed: ParsedItem, extra: Partial<ItemLine>[] = []): ItemImport {
  if (!["Normal", "Magic", "Rare", "Unique"].includes(parsed.rarity)) {
    return { unreadLines: [], modlessLines: [], warnings: [`Not an equippable item (rarity ${parsed.rarity})`] };
  }
  const lines: ItemLine[] = parsed.mods.map((m, i) => ({ ...extra[i], text: m.text, kind: KIND[m.source] ?? "explicit" }));
  const input: ItemInput = {
    baseName: parsed.baseType,
    rarity: parsed.rarity as BuildItem["rarity"],
    name: parsed.name || undefined,
    itemLevel: parsed.itemLevel,
    quality: parsed.quality,
    corrupted: parsed.corrupted,
    lines,
  };
  const out = resolver.resolve(input);
  if (parsed.unidentified) out.warnings.push("Item is unidentified: no explicit mods");
  return out;
}
