import { emptyBuild, type BuildGem, type BuildItem, type BuildSkillGroup, type ItemSlot } from "@poe2/engine";
import type { GameData } from "@poe2/gamedata";
import type { ItemInput, ItemLine, ItemResolver, LineKind } from "./items.ts";
import { ATTRIBUTE_CHOICE, type ImportResult } from "./result.ts";
import { normaliseLine } from "./statmatch.ts";

/**
 * GGG character import (poe2 realm). Reads the character JSON the way GGG's character API
 * returns it ({ character: { class, level, equipment, jewels, skills, passives } }), which is
 * also what PoB's PoE 2 importer reads. Item mods come as text and go through the same stat
 * description matcher as pasted items, so there is one way items become mod ids.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const SLOT_MAP: Record<string, ItemSlot> = {
  Weapon: "Weapon 1",
  Offhand: "Offhand 1",
  Weapon2: "Weapon 2",
  Offhand2: "Offhand 2",
  Helm: "Helmet",
  BodyArmour: "Body Armour",
  Gloves: "Gloves",
  Boots: "Boots",
  Amulet: "Amulet",
  Ring: "Ring 1",
  Ring2: "Ring 2",
  Belt: "Belt",
};

const FRAME_RARITY: Record<number, BuildItem["rarity"]> = { 0: "Normal", 1: "Magic", 2: "Rare", 3: "Unique", 9: "Unique", 10: "Unique", 11: "Normal", 12: "Magic", 13: "Rare", 14: "Unique" };

export interface GggImportOptions {
  /**
   * Jewel socket node hashes in GGG's order (the tree export's "jewelSlots"); a jewel's x is an
   * index into it. Defaults to the tree's jewelSlots when game data has them; otherwise we use
   * the sockets sorted by hash and say so.
   */
  jewelSlots?: number[];
}

/**
 * Class and ascendancy from GGG's class field, which is the ascendancy's name ("Infernalist"),
 * its internal id ("Witch1") or the base class.
 */
export function resolveClass(gd: GameData, cls: string): { className?: string; ascendancy?: string } {
  if (gd.classes.has(cls)) return { className: cls };
  for (const n of gd.tree.nodes.values()) {
    if (n.kind !== "ascendancyStart" || !n.ascendancy) continue;
    if (n.name === cls || n.ascendancy === cls) return { className: n.ascendancy.replace(/\d+$/, ""), ascendancy: n.name };
  }
  return {};
}

function sanitise(s: unknown): string {
  return normaliseLine(String(s ?? "").replace(/<[^>]*>\{([^}]*)\}/g, "$1"));
}

function modLines(list: unknown, kind: LineKind): ItemLine[] {
  const out: ItemLine[] = [];
  for (const m of (list as Json[]) ?? []) {
    const text = typeof m === "string" ? m : m?.description;
    const flags = typeof m === "object" && m ? (m.flags ?? m) : {};
    const k: LineKind = flags.fractured ? "fractured" : flags.desecrated ? "desecrated" : flags.crafted ? "crafted" : kind;
    for (const line of String(text ?? "").split("\n")) if (line.trim()) out.push({ text: sanitise(line), kind: k });
  }
  return out;
}

function propNumber(item: Json, name: string): number | undefined {
  const p = (item.properties ?? []).find((x: Json) => sanitise(x.name) === name);
  const v = p?.values?.[0]?.[0];
  const n = v !== undefined ? parseFloat(String(v).replace(/[^\d.-]/g, "")) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** One GGG item JSON -> item input for the resolver. */
export function gggItemInput(item: Json): ItemInput {
  const rarity: BuildItem["rarity"] =
    (typeof item.rarity === "string" && (["Normal", "Magic", "Rare", "Unique"] as const).find((r) => r === item.rarity)) ||
    FRAME_RARITY[item.frameType as number] ||
    "Normal";
  const name = sanitise(item.name);
  return {
    baseName: sanitise(item.baseType || item.typeLine),
    rarity,
    name: name || undefined,
    itemLevel: item.ilvl ?? item.itemLevel,
    quality: propNumber(item, "Quality"),
    corrupted: !!item.corrupted,
    lines: [
      ...modLines(item.enchantMods, "enchant"),
      ...modLines(item.runeMods, "rune"),
      ...modLines(item.implicitMods, "implicit"),
      ...modLines(item.fracturedMods, "fractured"),
      ...modLines(item.explicitMods, "explicit"),
      ...modLines(item.desecratedMods, "desecrated"),
      ...modLines(item.craftedMods, "crafted"),
    ],
    socketed: ((item.socketedItems ?? []) as Json[]).map((s) => sanitise(s.baseType || s.typeLine)).filter(Boolean),
  };
}

export function importGggCharacter(gd: GameData, resolver: ItemResolver, json: Json, opts: GggImportOptions = {}): ImportResult {
  const ch = json?.character ?? json;
  if (!ch || typeof ch !== "object" || !ch.class) throw new Error("Not a GGG character (no class)");
  const warnings: string[] = [];
  const items: ImportResult["items"] = [];
  const cls = sanitise(ch.class);
  const { className, ascendancy } = resolveClass(gd, cls);
  if (!className) warnings.push(`Unknown class "${cls}"`);
  const build = emptyBuild(gd.version, className ?? cls);
  if (ascendancy) build.ascendancy = ascendancy;
  build.name = ch.name ? `${ch.name}` : "Imported character";
  build.level = Number(ch.level ?? 1);

  // Tree
  const p = ch.passives ?? {};
  build.tree.nodes = [...((p.hashes as number[]) ?? [])];
  const specs: Record<string, number[]> = p.specialisations ?? {};
  for (const [set, nodes] of Object.entries(specs)) {
    const n = Number(/^set(\d)/.exec(set)?.[1]);
    if (n === 1) build.tree.weaponSet1 = [...nodes];
    else if (n === 2) build.tree.weaponSet2 = [...nodes];
    else if (nodes.length) warnings.push(`Weapon set "${set}" passives not supported; ${nodes.length} node(s) added to the main tree`);
    for (const id of nodes) if (!build.tree.nodes.includes(id)) build.tree.nodes.push(id);
  }
  // "+5 to any Attribute" nodes: GGG overrides the node with the chosen attribute's name.
  const choices: Record<number, number> = {};
  for (const [hash, o] of Object.entries((p.skill_overrides ?? {}) as Record<string, Json>)) {
    const a = ({ Strength: ATTRIBUTE_CHOICE.Str, Dexterity: ATTRIBUTE_CHOICE.Dex, Intelligence: ATTRIBUTE_CHOICE.Int } as const)[sanitise(o?.name) as "Strength"];
    if (a) choices[Number(hash)] = a;
  }
  if (Object.keys(choices).length) build.tree.choices = choices;
  const unknown = build.tree.nodes.filter((n) => !gd.tree.nodes.has(n));
  if (unknown.length) warnings.push(`${unknown.length} tree node(s) not in game data ${gd.version}: ${unknown.slice(0, 10).join(", ")}`);

  const put = (slot: ItemSlot, item: Json) => {
    const input = gggItemInput(item);
    const res = resolver.resolve(input);
    items.push({ slot, name: input.name ?? input.baseName, ...res });
    if (res.item) build.items[slot] = res.item;
    else warnings.push(`${slot}: "${input.name ?? input.baseName}" not imported (${res.warnings.join("; ")})`);
  };

  // Equipment
  for (const item of (ch.equipment ?? []) as Json[]) {
    const inv = String(item.inventoryId ?? "");
    let slot: ItemSlot | undefined = SLOT_MAP[inv];
    if (inv === "Flask") slot = (Number(item.x) > 1 ? `Charm ${Number(item.x) - 1}` : `Flask ${Number(item.x) + 1}`) as ItemSlot;
    if (!slot) continue; // inventory, stash tabs, rune slots without a planner place
    put(slot, item);
  }

  // Jewels in the tree
  const jewelSockets = [...gd.tree.nodes.values()].filter((n) => n.kind === "jewel" && !n.ascendancy).map((n) => n.id).sort((a, b) => a - b);
  // The game's jewel slot order comes with our own tree extraction (stream E), not with RePoE.
  const known = opts.jewelSlots ?? (gd.tree as { jewelSlots?: number[] }).jewelSlots;
  const slots = known?.length ? known : jewelSockets;
  if (!known?.length && (ch.jewels ?? []).length) warnings.push("Jewel sockets placed by guessed socket order (game's jewel slot list not loaded); check jewel positions");
  for (const jewel of (ch.jewels ?? []) as Json[]) {
    const node = slots[Number(jewel.x)];
    if (node === undefined) {
      warnings.push(`Jewel "${sanitise(jewel.name || jewel.typeLine)}" in unknown socket ${jewel.x}`);
      continue;
    }
    const slot = `Jewel ${node}` as ItemSlot;
    (build.tree.jewels ??= {})[node] = slot;
    put(slot, jewel);
  }

  // Skills: each skill gem with its supports socketed in it.
  for (const s of (ch.skills ?? []) as Json[]) {
    const active = gggGem(gd, s, warnings);
    if (!active || active.support) continue;
    const supports = ((s.socketedItems ?? []) as Json[]).map((x) => gggGem(gd, x, warnings)).filter((g): g is BuildGem & { support: boolean } => !!g);
    const group: BuildSkillGroup = {
      active: strip(active),
      supports: supports.map(strip),
      source: "gem",
    };
    build.skills.push(group);
  }
  if (!build.skills.length) warnings.push("No skills in the character data");
  return { build, warnings, items };
}

function strip(g: BuildGem & { support: boolean }): BuildGem {
  const { support: _, ...rest } = g;
  return rest;
}

function gggGem(gd: GameData, s: Json, warnings: string[]): (BuildGem & { support: boolean }) | undefined {
  const name = sanitise(s.baseType || s.typeLine).replace(/^(Spectre|Companion): .*/, (m) => m);
  const gem = gd.gemsByName.get(name) ?? gd.gemsByName.get(`${name} Support`) ?? (s.support ? gd.gemsByName.get(name.replace(/ Support$/, "")) : undefined);
  const skillId = gem?.skills[0];
  if (!skillId) {
    warnings.push(`Gem "${name}" not found in game data`);
    return undefined;
  }
  const out: BuildGem & { support: boolean } = {
    skillId,
    level: propNumber(s, "Level") ?? 1,
    support: !!s.support || (gd.skills.get(skillId)?.support ?? false),
  };
  const q = propNumber(s, "Quality");
  if (q) out.quality = q;
  return out;
}

/**
 * Fetch a public character from pathofexile.com (profile must be public). Uses the old
 * character-window endpoints with realm=poe2. Not verified against live poe2 profiles yet
 * (GGG blocks the cloud), so a failure here should fall back to pasting the JSON.
 */
export async function fetchGggCharacter(account: string, character: string, fetchImpl: typeof fetch = fetch): Promise<Json> {
  const q = new URLSearchParams({ accountName: account, character, realm: "poe2" });
  const get = async (path: string) => {
    const res = await fetchImpl(`https://www.pathofexile.com/character-window/${path}?${q}`);
    if (res.status === 403) throw new Error("Profile or characters tab is private");
    if (res.status === 429) throw new Error("GGG rate limit hit; try again in a minute");
    if (!res.ok) throw new Error(`pathofexile.com: HTTP ${res.status}`);
    return res.json() as Promise<Json>;
  };
  const items = await get("get-items");
  const passives = await get("get-passive-skills");
  const all: Json[] = items.items ?? [];
  const isGem = (i: Json) => i.frameType === 4 || i.inventoryId === "Skills" || i.inventoryId === "SkillGems";
  return {
    character: {
      ...items.character,
      equipment: all.filter((i) => !isGem(i)),
      skills: items.skills ?? all.filter(isGem),
      jewels: passives.items ?? [],
      passives,
    },
  };
}
