import { parseItemText } from "../item/parse.ts";
import { parsedItemFromApi, type ApiItem } from "../item/from-api.ts";
import type { TradeClient } from "../trade/client.ts";
import type { Stash, StashItem, StashTab } from "./types.ts";

function hash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * Split several Ctrl+C item texts pasted one after another into single items.
 * Each copied item starts with an "Item Class:" line.
 */
export function splitItemTexts(text: string): string[] {
  const norm = text.replace(/\r\n?/g, "\n");
  return norm
    .split(/\n(?=Item Class:)/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("Item Class:"));
}

/** Build a one-tab stash from pasted item texts. Good for quick "what is this pile worth" checks. */
export function stashFromItemTexts(text: string, league: string, tabName = "Pasted items"): Stash {
  const tabId = `paste-${hash(tabName)}`;
  const items: StashItem[] = splitItemTexts(text).map((t, i) => {
    const item = parseItemText(t);
    return { id: `${tabId}-${i}-${hash(t)}`, tabId, item, quantity: item.stackSize?.current ?? 1 };
  });
  return { league, importedAt: new Date().toISOString(), source: "item-text", tabs: [{ id: tabId, name: tabName, index: 0, items }] };
}

function apiItemToStashItem(it: ApiItem, tabId: string, i: number): StashItem {
  const item = parsedItemFromApi(it);
  return {
    id: it.id ?? `${tabId}-${i}-${hash(JSON.stringify([it.typeLine, it.name, it.x, it.y]))}`,
    tabId,
    item,
    quantity: it.stackSize ?? 1,
    x: it.x,
    y: it.y,
    icon: it.icon,
  };
}

/** Shapes we accept as "stash JSON". */
type TabJson = { id?: string; name?: string; n?: string; i?: number; index?: number; type?: string; colour?: string; items?: ApiItem[] };
type StashJson = ApiItem[] | { items?: ApiItem[]; tabs?: TabJson[]; stashes?: TabJson[] };

/**
 * Import stash JSON. Accepts:
 *  - a plain array of GGG items (one tab),
 *  - a character-window get-stash-items response ({ tabs: [...meta], items: [...] } for one tab),
 *  - our own export / a list of tabs each with items ({ tabs: [{ id, name, items }] }).
 */
export function stashFromJson(json: StashJson, league: string, fallbackName = "Imported"): Stash {
  const tabs: StashTab[] = [];
  if (Array.isArray(json)) {
    tabs.push(tabFrom({ id: "import-0", name: fallbackName, items: json }, 0));
  } else {
    const tabList = json.tabs ?? json.stashes ?? [];
    const tabsHaveItems = tabList.some((t) => Array.isArray(t.items));
    if (tabsHaveItems) tabList.forEach((t, i) => tabs.push(tabFrom(t, i)));
    else if (json.items) {
      // character-window: tabs[] is metadata for every tab, items[] belongs to the requested one.
      const inv = json.items.find((it) => it.inventoryId)?.inventoryId;
      const idx = inv ? Number(inv.match(/\d+/)?.[0] ?? 0) - 1 : 0;
      const meta = tabList.find((t) => (t.i ?? t.index) === idx) ?? {};
      tabs.push(tabFrom({ ...meta, items: json.items }, idx));
    }
  }
  return { league, importedAt: new Date().toISOString(), source: "api-json", tabs };
}

function tabFrom(t: TabJson, i: number): StashTab {
  const id = t.id ?? `tab-${t.i ?? t.index ?? i}`;
  return {
    id,
    name: t.name ?? t.n ?? `Tab ${i + 1}`,
    index: t.i ?? t.index ?? i,
    type: t.type,
    colour: t.colour,
    items: (t.items ?? []).map((it, j) => apiItemToStashItem(it, id, j)),
  };
}

/**
 * EXPERIMENTAL: read stash tabs the way the website's old stash viewer does, with your
 * POESESSID cookie. This is the legacy character-window endpoint, not the OAuth stash API
 * (which is PoE 1 only). It may not serve PoE 2 at all; if it fails, use the JSON or
 * item-text import instead. Requests go through the "stash" rate limiter.
 */
export async function fetchStashWithSession(
  client: TradeClient,
  opts: { league: string; accountName: string; tabIndexes?: number[]; realm?: string },
): Promise<Stash> {
  const realm = opts.realm ?? "poe2";
  const base = `/character-window/get-stash-items?accountName=${encodeURIComponent(opts.accountName)}&realm=${realm}&league=${encodeURIComponent(opts.league)}`;
  const first = await client.getJson<{ numTabs?: number; tabs?: TabJson[]; items?: ApiItem[]; error?: { message: string } }>(
    "stash",
    `${base}&tabs=1&tabIndex=${opts.tabIndexes?.[0] ?? 0}`,
  );
  if (first.error) throw new Error(`Stash request refused: ${first.error.message}`);
  const meta = first.tabs ?? [];
  const wanted = opts.tabIndexes ?? meta.map((t, i) => t.i ?? i);
  const tabs: StashTab[] = [];
  for (const idx of wanted) {
    const r =
      idx === (opts.tabIndexes?.[0] ?? 0)
        ? first
        : await client.getJson<{ items?: ApiItem[]; error?: { message: string } }>("stash", `${base}&tabs=0&tabIndex=${idx}`);
    // A page can fail with an empty items list; importing that would silently replace a real tab.
    if (r.error) throw new Error(`Stash tab ${idx} refused: ${r.error.message}`);
    const m = meta.find((t) => (t.i ?? t.index) === idx) ?? {};
    tabs.push(tabFrom({ ...m, items: r.items ?? [] }, idx));
  }
  return { league: opts.league, importedAt: new Date().toISOString(), source: "session", tabs };
}
