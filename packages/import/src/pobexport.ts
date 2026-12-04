/**
 * Path of Building (PoE 2 fork) export: our Build -> PoB build code (XML, zlib, base64url).
 *
 * PoB is the format builds are traded in and every other tool accepts, so a build made here can be
 * opened there and shared as a code. Only what we store is written: game ids for the tree and gems,
 * item text built from the base name and each mod's own text at its rolled value. Anything PoB knows
 * that we do not (jewellery variants, catalysts, PoB-only config) is simply absent.
 */
import type { Build, BuildGem, BuildItem } from "@poe2/engine/build";
import { deflate, toBase64Url, utf8 } from "./codec.ts";

/** Everything the export needs from game data, so it runs in the browser on the planner bundle. */
export interface PobExportData {
  base(id: string): { name: string; itemClass: string } | undefined;
  mod(id: string): { text: string; stats: { min: number; max: number }[] } | undefined;
  rune?(id: string): { name: string } | undefined;
  ascendancyName?(id: string): string | undefined;
}

const POB_SLOT: Record<string, string> = {
  "Weapon 1": "Weapon 1",
  "Offhand 1": "Weapon 2",
  "Weapon 2": "Weapon 1 Swap",
  "Offhand 2": "Weapon 2 Swap",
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

const POB_RARITY: Record<BuildItem["rarity"], string> = { Normal: "NORMAL", Magic: "MAGIC", Rare: "RARE", Unique: "UNIQUE" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The mod's own text with its "(min-max)" ranges filled at the rolled value (default: the top). */
export function pobModText(mod: { text: string }, values: number[] = []): string {
  let i = 0;
  return mod.text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_m, a: string, b: string) => {
    const v = values[i] ?? Number(b);
    i++;
    const dp = Math.max((a.split(".")[1] ?? "").length, (b.split(".")[1] ?? "").length);
    return dp ? v.toFixed(dp) : String(Math.round(v));
  });
}

/** One item as PoB's text block: header, `Implicits: n`, then a line per mod (implicits first). */
export function pobItemText(item: BuildItem, data: PobExportData): string {
  const base = data.base(item.baseId);
  const baseName = base?.name ?? item.name ?? item.baseId;
  const name = item.rarity === "Rare" || item.rarity === "Unique" ? (item.uniqueName ?? item.name ?? baseName) : baseName;
  const named = item.rarity === "Rare" || item.rarity === "Unique";
  const lines = [`Rarity: ${POB_RARITY[item.rarity]}`, name];
  // A rare or unique block is always "name" then "base", even when the name is the base's: the reader
  // takes two header lines for them, so writing one swallowed the item (and its Item Level line was
  // then read as the base).
  if (named || name !== baseName) lines.push(baseName);
  if (item.itemLevel !== undefined) lines.push(`Item Level: ${item.itemLevel}`);
  if (item.quality) lines.push(`Quality: ${item.quality}`);
  // Socketed runes / soul cores travel by name, which is how the importer finds their base.
  for (const id of item.socketed ?? []) {
    const rune = data.rune?.(id);
    if (rune) lines.push(`Rune: ${rune.name}`);
  }
  const mods = item.mods.flatMap((m) => {
    const mod = data.mod(m.id);
    return mod ? [{ kind: m.kind, text: pobModText(mod, m.values) }] : [];
  });
  const implicits = mods.filter((m) => m.kind === "implicit");
  // PoB only reads lines after "Implicits:", so the count is always written, even at 0.
  lines.push(`Implicits: ${implicits.length}`, ...implicits.map((m) => m.text));
  for (const m of mods) if (m.kind !== "implicit") lines.push(m.text);
  if (item.corrupted) lines.push("Corrupted");
  return lines.join("\n");
}

export function buildPobXml(build: Build, data: PobExportData): string {
  const ids = new Map(Object.keys(build.items).map((slot, i) => [slot, i + 1]));
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', "<PathOfBuilding2>"];
  const asc = build.ascendancy ? (data.ascendancyName?.(build.ascendancy) ?? build.ascendancy) : "None";
  out.push(`  <Build level="${build.level}" className="${esc(build.className)}" ascendClassName="${esc(asc)}" mainSocketGroup="${build.mainSkill + 1}"/>`);

  // Tree: allocated nodes, the weapon sets, attribute choices and jewel sockets.
  out.push(`  <Tree activeSpec="1">`, `    <Spec treeVersion="${esc(build.gameVersion)}" nodes="${build.tree.nodes.join(",")}">`);
  if (build.tree.weaponSet1?.length) out.push(`      <WeaponSet1 nodes="${build.tree.weaponSet1.join(",")}"/>`);
  if (build.tree.weaponSet2?.length) out.push(`      <WeaponSet2 nodes="${build.tree.weaponSet2.join(",")}"/>`);
  const choices = build.tree.choices ?? {};
  const byChoice = (v: number) => Object.entries(choices).filter(([, c]) => c === v).map(([n]) => n);
  const [str, dex, int] = [byChoice(1), byChoice(2), byChoice(3)];
  if (str.length || dex.length || int.length) {
    out.push(`      <Overrides>`, `        <AttributeOverride strNodes="${str.join(",")}" dexNodes="${dex.join(",")}" intNodes="${int.join(",")}"/>`, `      </Overrides>`);
  }
  const jewels = Object.keys(build.items).filter((s) => s.startsWith("Jewel "));
  if (jewels.length) {
    out.push(`      <Sockets>`);
    for (const slot of jewels) {
      const node = Number(slot.slice(6));
      if (Number.isFinite(node)) out.push(`        <Socket nodeId="${node}" itemId="${ids.get(slot)}"/>`);
    }
    out.push(`      </Sockets>`);
  }
  out.push(`    </Spec>`, `  </Tree>`);

  // Items, then the set that maps PoB's slot names to them.
  out.push(`  <Items activeItemSet="1">`);
  for (const [slot, item] of Object.entries(build.items)) {
    if (item) out.push(`    <Item id="${ids.get(slot)}">${esc(pobItemText(item, data))}</Item>`);
  }
  out.push(`    <ItemSet id="1">`);
  for (const [slot, item] of Object.entries(build.items)) {
    const pob = POB_SLOT[slot];
    if (pob && item) out.push(`      <Slot name="${pob}" itemId="${ids.get(slot)}"/>`);
  }
  out.push(`    </ItemSet>`, `  </Items>`);

  // Skills: one <Skill> per group, the active gem first, supports after it.
  out.push(`  <Skills activeSkillSet="1">`, `    <SkillSet id="1">`);
  for (const group of build.skills) {
    const attrs = [
      group.label ? ` label="${esc(group.label)}"` : "",
      group.includeInTotal ? ` includeInFullDPS="true"` : "",
      group.active.enabled === false ? ` enabled="false"` : "",
    ].join("");
    out.push(`      <Skill${attrs}>`, `        ${gemXml(group.active)}`);
    for (const s of group.supports) out.push(`        ${gemXml(s)}`);
    out.push(`      </Skill>`);
  }
  out.push(`    </SkillSet>`, `  </Skills>`);

  // Config: what the engine takes from the enemy settings.
  out.push(`  <Config>`, `    <Input name="enemyLevel" number="${build.config.enemy.level}"/>`);
  for (const [k, v] of Object.entries(build.config.enemy.resists ?? {})) {
    if (v !== undefined) out.push(`    <Input name="enemy${k}Resist" number="${v}"/>`);
  }
  if (build.config.enemy.evasion) out.push(`    <Input name="enemyEvasion" number="${build.config.enemy.evasion}"/>`);
  if (build.config.enemy.armour) out.push(`    <Input name="enemyArmour" number="${build.config.enemy.armour}"/>`);
  out.push(`  </Config>`, `</PathOfBuilding2>`);
  return out.join("\n");
}

/** A build as a PoB code: the string people paste into PoB, Discord and the forums. */
export async function exportPob(build: Build, data: PobExportData): Promise<string> {
  return toBase64Url(await deflate(utf8.encode(buildPobXml(build, data))));
}

/** PoB finds the gem by its granted skill id (`skillId`), which is what we store. */
function gemXml(gem: BuildGem): string {
  const attrs = [
    `skillId="${esc(gem.skillId)}"`,
    `level="${gem.level}"`,
    gem.quality ? `quality="${gem.quality}"` : "",
    gem.enabled === false ? `enabled="false"` : "",
  ].filter(Boolean).join(" ");
  return `<Gem ${attrs}/>`;
}
