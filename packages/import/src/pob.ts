import { emptyBuild, type Build, type BuildGem, type BuildItem, type BuildSkillGroup, type ItemSlot } from "@poe2/engine";
import type { GameData } from "@poe2/gamedata";
import { fromBase64Url, inflate, utf8 } from "./codec.ts";
import type { ItemImport, ItemInput, ItemLine, ItemResolver, LineKind } from "./items.ts";
import { ATTRIBUTE_CHOICE, type ImportResult } from "./result.ts";
import { child, children, parseXml, type XmlElement } from "./xml.ts";

/**
 * Path of Building (PoE 2 fork) import: the build code is the build XML, zlib-compressed, as
 * base64url. We read the XML ourselves and turn it into our build model with game ids, so
 * nothing of PoB's own calculation is used. Format checked against PathOfBuilding-PoE2's
 * PassiveSpec / ItemsTab / SkillsTab / Item save code (dev branch, Dec 2026).
 */

/** PoB build code (or the raw XML) -> XML text. */
export async function decodePobCode(code: string): Promise<string> {
  const trimmed = code.trim();
  if (trimmed.startsWith("<")) return trimmed;
  return utf8.decode(await inflate(fromBase64Url(trimmed), "deflate"));
}

/** pobb.in links: fetch the raw code. Other links: pass the code itself. */
export async function fetchPobCode(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const m = /^https?:\/\/pobb\.in\/([\w-]+)\/?$/.exec(url.trim());
  if (!m) throw new Error("Only pobb.in links can be fetched; paste the build code instead");
  const res = await fetchImpl(`https://pobb.in/${m[1]}/raw`);
  if (!res.ok) throw new Error(`pobb.in: HTTP ${res.status}`);
  return (await res.text()).trim();
}

const SLOT_MAP: Record<string, ItemSlot> = {
  "Weapon 1": "Weapon 1",
  "Weapon 2": "Offhand 1",
  "Weapon 1 Swap": "Weapon 2",
  "Weapon 2 Swap": "Offhand 2",
  Helmet: "Helmet",
  "Body Armour": "Body Armour",
  Gloves: "Gloves",
  Boots: "Boots",
  Amulet: "Amulet",
  "Ring 1": "Ring 1",
  "Ring 2": "Ring 2",
  Belt: "Belt",
  "Flask 1": "Flask 1",
  "Flask 2": "Flask 2",
  "Charm 1": "Charm 1",
  "Charm 2": "Charm 2",
  "Charm 3": "Charm 3",
};

const RARITY: Record<string, BuildItem["rarity"]> = { NORMAL: "Normal", MAGIC: "Magic", RARE: "Rare", UNIQUE: "Unique", RELIC: "Unique" };

/** "Key: value" lines in PoB item text that are item properties, not mods. */
const ITEM_SPECS = new Set([
  "Unique ID", "Item Level", "Quality", "Sockets", "Rune", "LevelReq", "Implicits", "Radius", "Limited to", "League",
  "Variant", "Selected Variant", "Selected Variant Group", "Has Alt Variant", "Selected Alt Variant", "Has Alt Variant Two",
  "Selected Alt Variant Two", "Has Alt Variant Three", "Selected Alt Variant Three", "Has Alt Variant Four",
  "Selected Alt Variant Four", "Has Alt Variant Five", "Selected Alt Variant Five", "Has Variants", "Selected Variants",
  "Crafted", "Prefix", "Suffix", "Armour", "Evasion", "Energy Shield", "Runic Ward", "Ward", "Spirit", "Charm Slots",
  "Requires Class", "Catalyst", "CatalystQuality", "Talisman Tier", "Version", "Selected Version", "Base Variant",
  "Selected Base Variant", "Unreleased", "Allow Duplicate Variants", "Cluster Jewel Skill", "Cluster Jewel Node Count",
  "Evasion Rating",
]);

/** Apply PoB's "(min-max)" ranges at the stored roll (0..1, default 0.5). */
function applyRange(line: string, range: number): string {
  return line.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, a: string, b: string) => {
    const lo = Number(a);
    const hi = Number(b);
    const v = lo + (hi - lo) * range;
    const dp = Math.max((a.split(".")[1] ?? "").length, (b.split(".")[1] ?? "").length);
    return dp ? v.toFixed(dp) : String(Math.round(v));
  });
}

/** PoB's item text -> our item input (lines with kinds, variants applied). */
export function parsePobItem(raw: string, selected: { variant?: number; alt?: number[] } = {}): ItemInput {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let i = 0;
  const rarityLine = /^Rarity:\s*(\w+)/.exec(lines[0] ?? "");
  const rarity = RARITY[rarityLine?.[1]?.toUpperCase() ?? ""] ?? "Normal";
  if (rarityLine) i++;
  let name: string | undefined;
  let baseName = "";
  if (rarity === "Rare" || rarity === "Unique") {
    name = lines[i++];
    baseName = lines[i++] ?? "";
  } else baseName = lines[i++] ?? "";

  const input: ItemInput = { baseName, rarity, name, lines: [], socketed: [] };
  let variant = selected.variant;
  const alts = [...(selected.alt ?? [])];
  let implicits: number | undefined;
  const modLines: string[] = [];
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    const spec = /^([A-Za-z][A-Za-z ]*?):\s*(.*)$/.exec(line);
    if (implicits === undefined && spec && ITEM_SPECS.has(spec[1]!)) {
      const [, key, value] = spec as unknown as [string, string, string];
      if (key === "Item Level") input.itemLevel = Number(value);
      else if (key === "Quality") input.quality = Number(value);
      else if (key === "Rune" && value !== "None") input.socketed!.push(value);
      else if (key === "Selected Variant" && variant === undefined) variant = Number(value);
      else if (/^Selected Alt Variant/.test(key)) alts.push(Number(value));
      else if (key === "Implicits") implicits = Number(value);
      continue;
    }
    if (implicits === undefined) continue; // header lines before "Implicits:" we don't use
    modLines.push(line);
  }
  const chosen = [variant, ...alts].filter((v): v is number => v !== undefined);
  modLines.forEach((line, idx) => {
    if (line === "Corrupted" || line === "Twice Corrupted") {
      input.corrupted = true;
      return;
    }
    if (line === "Mirrored" || line === "Sanctified") return;
    const tags: Record<string, string> = {};
    let text = line;
    for (let m = /^\{([^}]*)\}/.exec(text); m; m = /^\{([^}]*)\}/.exec(text)) {
      const [k, v = ""] = m[1]!.split(/:(.*)/);
      tags[k!] = v;
      text = text.slice(m[0].length);
    }
    if ("variant" in tags && chosen.length && !tags.variant!.split(",").map(Number).some((v) => chosen.includes(v))) return;
    if ("disabled" in tags) return;
    text = applyRange(text, tags.range !== undefined ? Number(tags.range) : 0.5);
    let kind: LineKind = idx < (implicits ?? 0) ? "implicit" : "explicit";
    if ("rune" in tags) kind = "rune";
    else if ("enchant" in tags) kind = "enchant";
    else if ("fractured" in tags) kind = "fractured";
    else if ("desecrated" in tags) kind = "desecrated";
    else if ("crafted" in tags) kind = "crafted";
    input.lines.push({ text, kind } satisfies ItemLine);
  });
  return input;
}

const num = (s: string | undefined) => (s === undefined || s === "" ? undefined : Number(s));
const ids = (s: string | undefined) => (s ?? "").split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);

/** Pick the active set: the element whose id matches, else the first. */
function active(list: XmlElement[], id: string | undefined): XmlElement | undefined {
  return list.find((e) => e.attrs.id === id) ?? list[Number(id) - 1] ?? list[0];
}

export interface PobImportOptions {
  name?: string;
}

/** PoB build code or XML -> our Build, with everything we couldn't carry over reported. */
export async function importPob(gd: GameData, resolver: ItemResolver, code: string, opts: PobImportOptions = {}): Promise<ImportResult> {
  const xml = parseXml(await decodePobCode(code));
  if (xml.name !== "PathOfBuilding2") {
    throw new Error(xml.name === "PathOfBuilding" ? "This is a Path of Exile 1 build code" : `Not a PoB build (root <${xml.name}>)`);
  }
  const warnings: string[] = [];
  const itemReports: ImportResult["items"] = [];
  const b = child(xml, "Build");
  const className = b?.attrs.className ?? "";
  const build: Build = emptyBuild(gd.version, className);
  build.name = opts.name ?? "Imported from Path of Building";
  build.level = num(b?.attrs.level) ?? 1;
  const asc = b?.attrs.ascendClassName;
  if (asc && asc !== "None") build.ascendancy = asc;

  // Tree
  const treeEl = child(xml, "Tree");
  const spec = active(children(treeEl, "Spec"), treeEl?.attrs.activeSpec);
  const jewelItemIds = new Map<number, string>();
  if (spec) {
    build.tree.nodes = ids(spec.attrs.nodes);
    const ws1 = ids(child(spec, "WeaponSet1")?.attrs.nodes);
    const ws2 = ids(child(spec, "WeaponSet2")?.attrs.nodes);
    if (ws1.length) build.tree.weaponSet1 = ws1;
    if (ws2.length) build.tree.weaponSet2 = ws2;
    for (const n of [...ws1, ...ws2]) if (!build.tree.nodes.includes(n)) build.tree.nodes.push(n);
    const attr = child(child(spec, "Overrides"), "AttributeOverride");
    if (attr) {
      const choices: Record<number, number> = {};
      for (const n of ids(attr.attrs.strNodes)) choices[n] = ATTRIBUTE_CHOICE.Str;
      for (const n of ids(attr.attrs.dexNodes)) choices[n] = ATTRIBUTE_CHOICE.Dex;
      for (const n of ids(attr.attrs.intNodes)) choices[n] = ATTRIBUTE_CHOICE.Int;
      if (Object.keys(choices).length) build.tree.choices = { ...build.tree.choices, ...choices };
    }
    for (const s of children(child(spec, "Sockets"), "Socket")) {
      const node = Number(s.attrs.nodeId);
      if (s.attrs.itemId && s.attrs.itemId !== "0") jewelItemIds.set(node, s.attrs.itemId);
    }
    const unknown = build.tree.nodes.filter((n) => !gd.tree.nodes.has(n));
    if (unknown.length) warnings.push(`${unknown.length} tree node(s) not in game data ${gd.version} (tree changed?): ${unknown.slice(0, 10).join(", ")}`);
    if (spec.attrs.treeVersion) warnings.push(`PoB tree version ${spec.attrs.treeVersion}`);
  } else warnings.push("No passive tree in the build");

  // Items
  const itemsEl = child(xml, "Items");
  const itemEls = new Map(children(itemsEl, "Item").map((e) => [e.attrs.id ?? "", e]));
  const itemSet = active(children(itemsEl, "ItemSet"), itemsEl?.attrs.activeItemSet);
  const addItem = (slot: ItemSlot, itemId: string, pobSlot: string) => {
    const el = itemEls.get(itemId);
    if (!el) return;
    const alt = ["variantAlt", "variantAlt2", "variantAlt3", "variantAlt4", "variantAlt5"].map((k) => num(el.attrs[k])).filter((x): x is number => x !== undefined);
    const input = parsePobItem(el.text, { variant: num(el.attrs.variant), alt });
    const res: ItemImport = resolver.resolve(input);
    itemReports.push({ slot, name: input.name ?? input.baseName, ...res });
    if (res.item) build.items[slot] = res.item;
    else warnings.push(`${pobSlot}: item "${input.name ?? input.baseName}" not imported (${res.warnings.join("; ")})`);
  };
  for (const s of children(itemSet, "Slot")) {
    if (!s.attrs.itemId || s.attrs.itemId === "0") continue;
    const slot = SLOT_MAP[s.attrs.name ?? ""];
    if (!slot) {
      warnings.push(`PoB slot "${s.attrs.name}" has no place in the planner; item skipped`);
      continue;
    }
    addItem(slot, s.attrs.itemId, s.attrs.name!);
  }
  for (const [node, itemId] of jewelItemIds) {
    if (!build.tree.nodes.includes(node)) continue;
    const slot = `Jewel ${node}` as ItemSlot;
    (build.tree.jewels ??= {})[node] = slot;
    addItem(slot, itemId, `Jewel socket ${node}`);
  }

  // Skills
  const skillsEl = child(xml, "Skills");
  const sets = children(skillsEl, "SkillSet");
  const skillEls = sets.length ? children(active(sets, skillsEl?.attrs.activeSkillSet), "Skill") : children(skillsEl, "Skill");
  const mainGroup = (num(b?.attrs.mainSocketGroup) ?? 1) - 1;
  skillEls.forEach((s, idx) => {
    const gems = children(s, "Gem").map((g) => pobGem(gd, g, warnings)).filter((g): g is BuildGem & { support: boolean } => !!g);
    const actives = gems.filter((g) => !g.support);
    const supports = gems.filter((g) => g.support).map(({ support: _, ...g }) => g);
    if (!actives.length) return;
    const mainActive = Math.min(actives.length, Math.max(1, num(s.attrs.mainActiveSkill) ?? 1)) - 1;
    actives.forEach(({ support: _, ...a }, ai) => {
      const group: BuildSkillGroup = { active: a, supports: [...supports] };
      if (s.attrs.label) group.label = s.attrs.label;
      const source = s.attrs.source ?? "";
      group.source = /^Item/i.test(source) ? "item" : /^Tree/i.test(source) ? "tree" : "gem";
      if (s.attrs.includeInFullDPS === "true") group.includeInTotal = true;
      if (s.attrs.enabled === "false") group.active.enabled = false;
      if (idx === mainGroup && ai === mainActive) build.mainSkill = build.skills.length;
      build.skills.push(group);
    });
  });

  // Config: the enemy carries over; PoB's own switches don't map to game conditions.
  const configEl = child(xml, "Config");
  const cfgSets = children(configEl, "ConfigSet");
  const inputs = children(cfgSets.length ? active(cfgSets, configEl?.attrs.activeConfigSet) : configEl, "Input");
  const skipped: string[] = [];
  const resists: Record<string, "Fire" | "Cold" | "Lightning" | "Chaos"> = {
    enemyFireResist: "Fire", enemyColdResist: "Cold", enemyLightningResist: "Lightning", enemyChaosResist: "Chaos",
  };
  for (const inp of inputs) {
    const n = inp.attrs.name ?? "";
    const v = num(inp.attrs.number);
    if (n === "enemyLevel" && v !== undefined) build.config.enemy.level = v;
    else if (resists[n] && v !== undefined) build.config.enemy.resists[resists[n]!] = v;
    else if (n === "enemyEvasion" && v !== undefined) build.config.enemy.evasion = v;
    else if (n === "enemyArmour" && v !== undefined) build.config.enemy.armour = v;
    else if (n === "enemyIsBoss") build.config.enemy.isBoss = !!inp.attrs.string && inp.attrs.string !== "None";
    else if (inp.attrs.boolean === "true" || v !== undefined) skipped.push(n);
  }
  if (skipped.length) warnings.push(`PoB config options not carried over (set them in the planner): ${skipped.join(", ")}`);

  return { build, warnings, items: itemReports };
}

function pobGem(gd: GameData, g: XmlElement, warnings: string[]): (BuildGem & { support: boolean }) | undefined {
  const a = g.attrs;
  let skillId = a.skillId && gd.skills.has(a.skillId) ? a.skillId : undefined;
  skillId ??= a.gemId ? gd.gems.get(a.gemId)?.skills[0] : undefined;
  skillId ??= a.nameSpec ? (gd.gemsByName.get(a.nameSpec) ?? gd.gemsByName.get(`${a.nameSpec} Support`))?.skills[0] : undefined;
  if (!skillId) {
    warnings.push(`Gem "${a.nameSpec ?? a.skillId ?? a.gemId}" not found in game data`);
    return undefined;
  }
  const gem: BuildGem & { support: boolean } = {
    skillId,
    level: num(a.level) ?? 1,
    support: gd.skills.get(skillId)?.support ?? /Support/.test(a.gemId ?? ""),
  };
  const q = num(a.quality);
  if (q) gem.quality = q;
  if (a.enabled === "false") gem.enabled = false;
  return gem;
}
