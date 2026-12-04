import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { GameData } from "@poe2/gamedata";
import { APPLIED_KEYSTONES } from "@poe2/engine";

/**
 * The suite's palette, read from the file the apps import, so the wiki cannot drift from them.
 */
const TOKENS = readFileSync(fileURLToPath(new URL("../../../packages/ui/tokens.css", import.meta.url)), "utf8");

/**
 * The wiki: everything the extraction carries, rendered as one searchable page. It is generated from
 * the same GameData the tools use, so it cannot drift from them, and it shows what the engine does with
 * each entry where that is known (keystones) instead of only what the game says.
 */

export interface WikiRow {
  /** Title. */
  t: string;
  /** Secondary line: the game's own numbers or text. */
  s?: string;
  /** Grouping key, e.g. the node hash. */
  k?: string;
}

export interface WikiSection {
  id: string;
  title: string;
  note: string;
  rows: WikiRow[];
}

const props = (b: { properties: Record<string, { min: number; max: number } | number> }) =>
  Object.entries(b.properties)
    .map(([k, v]) => `${k} ${typeof v === "number" ? v : v.min === v.max ? v.min : `${v.min}-${v.max}`}`)
    .join(", ");

export function wikiModel(gd: GameData): { patch: string; sections: WikiSection[] } {
  const text = (stats: Record<string, number>) => gd.translations.describe(stats).join("; ");
  const sections: WikiSection[] = [];

  const nodes = [...gd.tree.nodes.values()];
  sections.push({
    id: "keystones",
    title: "Keystones",
    note: "Main-tree keystones, and whether the engine acts on them.",
    rows: nodes
      .filter((n) => n.kind === "keystone" && !n.ascendancy)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((n) => ({
        t: n.name,
        s: `${Object.keys(n.stats).some((id) => APPLIED_KEYSTONES.has(id)) ? "applied by the engine" : "NOT calculated by the engine"} · ${text(n.stats) || Object.keys(n.stats).join(", ")}`,
        k: String(n.id),
      })),
  });

  sections.push({
    id: "passives",
    title: "Passive nodes",
    note: "Every node on the tree, with the class-specific versions where the game swaps them.",
    rows: nodes
      .filter((n) => !n.ascendancy)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
      .map((n) => {
        const variants = Object.entries(n.variants ?? {})
          .map(([cls, v]) => `${cls}: ${v.name} (${text(v.stats)})`)
          .join(" · ");
        return { t: `${n.name || `#${n.id}`}${n.kind !== "normal" ? ` (${n.kind})` : ""}`, s: [text(n.stats), variants].filter(Boolean).join(" · "), k: String(n.id) };
      }),
  });

  sections.push({
    id: "ascendancy",
    title: "Ascendancy nodes",
    note: "Their own trees, including the Abyssal Lich swap.",
    rows: nodes
      .filter((n) => n.ascendancy)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
      .map((n) => {
        const variants = Object.entries(n.ascendancyVariants ?? {})
          .map(([who, v]) => `${who}: ${v.name} (${text(v.stats)})`)
          .join(" · ");
        return { t: n.name || `#${n.id}`, s: [n.ascendancy, text(n.stats), variants].filter(Boolean).join(" · "), k: String(n.id) };
      }),
  });

  sections.push({
    id: "gems",
    title: "Gems",
    note: "Every skill and support gem, with its types and minions.",
    rows: [...gd.skills.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => {
        const minions = gd.minionsForSkill(s.id);
        return {
          t: s.name,
          s: [s.id, s.types.join(", "), minions.length ? `minions: ${minions.map((m) => m.name).join(", ")}` : ""].filter(Boolean).join(" · "),
        };
      }),
  });

  sections.push({
    id: "items",
    title: "Item bases",
    note: "Every base item type, with its class, requirements and defences.",
    rows: [...gd.baseItems.values()]
      .filter((b) => b.releaseState !== "unreleased")
      .sort((a, b) => a.itemClass.localeCompare(b.itemClass) || a.name.localeCompare(b.name))
      .map((b) => ({
        t: b.name,
        s: [b.itemClass, b.requirements.level ? `level ${b.requirements.level}` : "", props(b)].filter(Boolean).join(" · "),
        k: b.id,
      })),
  });

  sections.push({
    id: "uniques",
    title: "Unique items",
    note: "Uniques with the modifiers the extraction matched to them.",
    rows: gd.uniques
      .filter((u) => u.mods.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((u) => ({
        t: u.name,
        s: [u.base, ...u.mods.map((id) => gd.mods.get(id)?.text ?? id)].join(" · "),
      })),
  });

  sections.push({
    id: "runes",
    title: "Runes and soul cores",
    note: "What each one grants per item class; Bonded lines need the Shaman's Wisdom of the Maji.",
    rows: [...gd.runes.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => {
        const perClass = Object.entries(r.byClass).map(([cls, e]) => `${cls}: ${text(e.stats)}${Object.keys(e.bonded).length ? ` (bonded ${text(e.bonded)})` : ""}`);
        return { t: r.name, s: perClass.join(" · ") || (r.any ? text(r.any.stats) : ""), k: r.id };
      }),
  });

  sections.push({
    id: "mods",
    title: "Modifiers",
    note: "Every item modifier the extraction carries, in the game's own text.",
    rows: [...gd.mods.values()]
      .filter((m) => m.domain === "item" || m.domain === "flask" || m.domain === "desecrated" || m.generation === "unique")
      .sort((a, b) => a.text.localeCompare(b.text))
      .map((m) => ({ t: m.text, s: [m.generation, m.domain, m.requiredLevel ? `ilvl ${m.requiredLevel}` : ""].filter(Boolean).join(" · "), k: m.id })),
  });

  sections.push({
    id: "essences",
    title: "Essences",
    note: "Each essence's guaranteed modifier per item class.",
    rows: [...gd.essences.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        t: e.name,
        s: [e.description ?? "", Object.entries(e.byClass).map(([cls, eff]) => `${cls}: ${gd.mods.get(eff.modId)?.text ?? eff.modId}`).join(" · ")].filter(Boolean).join(" · "),
      })),
  });

  sections.push({
    id: "omens",
    title: "Omens",
    note: "The game's own text for each omen.",
    rows: [...gd.omens.values()].sort((a, b) => a.name.localeCompare(b.name)).map((o) => ({ t: o.name, s: o.description })),
  });

  sections.push({
    id: "constants",
    title: "Game constants",
    note: "The character constants the engine reads, with their values.",
    rows: [...gd.constants.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ t: k, s: String(v) })),
  });

  return { patch: gd.version, sections };
}

/** One self-contained page: the model as JSON plus a small search UI, no assets and no requests. */
export function wikiHtml(gd: GameData): string {
  const model = JSON.stringify(wikiModel(gd)).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PoE 2 data wiki ${gd.version}</title>
<style>
${TOKENS}
:root{--fg:var(--text);--card:var(--panel)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,sans-serif}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:14px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap;z-index:2}
h1{font-size:18px;margin:0;font-weight:600}small{color:var(--muted)}
input{flex:1;min-width:240px;background:var(--card);border:1px solid var(--line);color:var(--fg);border-radius:2px;padding:9px 12px;font:inherit}
nav{display:flex;gap:6px;flex-wrap:wrap;padding:12px 20px;border-bottom:1px solid var(--line)}
nav button{background:var(--card);border:1px solid var(--line);color:var(--fg);border-radius:2px;padding:4px 12px;font:inherit;cursor:pointer}
nav button.on{border-color:var(--accent);color:var(--accent)}
main{padding:8px 20px 60px}section{margin:26px 0}h2{font-size:16px;margin:0 0 2px}section p{color:var(--muted);margin:0 0 10px;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 10px;border-top:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
td:first-child{width:30%;font-weight:500}td small{display:block;color:var(--muted);font-weight:400}
.more{color:var(--accent);font-size:13px;cursor:pointer;background:none;border:0;padding:8px 1px;font:inherit}
</style></head><body>
<header><h1>PoE 2 data wiki</h1><small id="count"></small><input id="q" placeholder="Search anything: node, gem, base, mod, rune, unique…" autofocus></header>
<nav id="nav"></nav><main id="main"></main>
<script>
const MODEL = ${model};
const LIMIT = 200;
const main = document.getElementById("main");
const nav = document.getElementById("nav");
const q = document.getElementById("q");
const count = document.getElementById("count");
const total = MODEL.sections.reduce((a, s) => a + s.rows.length, 0);
const active = new Set(MODEL.sections.map((s) => s.id));
count.textContent = total.toLocaleString() + " entries · patch " + MODEL.patch;

function matches(row, needle) {
  return !needle || (row.t + " " + (row.s || "") + " " + (row.k || "")).toLowerCase().includes(needle);
}
function render() {
  const needle = q.value.trim().toLowerCase();
  let shown = 0;
  main.innerHTML = "";
  for (const s of MODEL.sections) {
    if (!active.has(s.id)) continue;
    const rows = s.rows.filter((r) => matches(r, needle));
    if (!rows.length) continue;
    shown += rows.length;
    const sec = document.createElement("section");
    sec.innerHTML = "<h2></h2><p></p><table><tbody></tbody></table>";
    sec.querySelector("h2").textContent = s.title + " (" + rows.length.toLocaleString() + ")";
    sec.querySelector("p").textContent = s.note;
    const body = sec.querySelector("tbody");
    const add = (list) => {
      for (const r of list) {
        const tr = document.createElement("tr");
        const a = document.createElement("td");
        a.textContent = r.t;
        if (r.k) { const k = document.createElement("small"); k.textContent = r.k; a.appendChild(k); }
        const b = document.createElement("td");
        b.textContent = r.s || "";
        tr.append(a, b);
        body.appendChild(tr);
      }
    };
    add(rows.slice(0, LIMIT));
    if (rows.length > LIMIT) {
      const more = document.createElement("button");
      more.className = "more";
      more.textContent = "Show the other " + (rows.length - LIMIT).toLocaleString() + "…";
      more.onclick = () => { add(rows.slice(LIMIT)); more.remove(); };
      sec.appendChild(more);
    }
    main.appendChild(sec);
  }
  count.textContent = (needle ? shown.toLocaleString() + " matches · " : total.toLocaleString() + " entries · ") + "patch " + MODEL.patch;
}
for (const s of MODEL.sections) {
  const b = document.createElement("button");
  b.className = "on";
  b.textContent = s.title;
  b.onclick = () => { active.has(s.id) ? active.delete(s.id) : active.add(s.id); b.classList.toggle("on"); render(); };
  nav.appendChild(b);
}
q.oninput = render;
render();
</script></body></html>`;
}
