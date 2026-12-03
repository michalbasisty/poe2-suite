// Electron shell for the crafting overlay: a frameless, always-on-top panel that watches the
// clipboard (copy an item in game with Ctrl+C, or Ctrl+Alt+C for affix headers).
const { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

let win = null;
let lastText = "";
let clickThrough = false;

const boundsFile = () => path.join(app.getPath("userData"), "window.json");
function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    if (b.width > 240 && b.height > 300) return b;
  } catch {}
  return undefined;
}
function saveBounds() {
  if (!win) return;
  try {
    fs.mkdirSync(path.dirname(boundsFile()), { recursive: true });
    fs.writeFileSync(boundsFile(), JSON.stringify(win.getBounds()));
  } catch {}
}

function createWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  const saved = savedBounds();
  win = new BrowserWindow({
    width: saved?.width ?? 430,
    height: saved?.height ?? 600,
    x: saved?.x ?? Math.max(0, width - 450),
    y: saved?.y ?? 40,
    minWidth: 340,
    minHeight: 360,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setMenuBarVisibility(false);
  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, "../dist/index.html"));
  win.webContents.on("did-finish-load", () => {
    const t = clipboard.readText();
    if (isItem(t)) send(t);
    if (process.env.CRAFT_SMOKE) smoke();
  });
  let saveTimer;
  const queueSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveBounds, 400);
  };
  win.on("resize", queueSave);
  win.on("move", queueSave);
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape") win?.hide();
  });
  win.on("closed", () => {
    saveBounds();
    win = null;
  });
}

const isItem = (t) => /Rarity:\s*(Normal|Magic|Rare|Unique)/i.test(t);

function send(text) {
  lastText = text;
  win?.webContents.send("clipboard", text);
}

async function smoke() {
  const item = process.env.CRAFT_SMOKE_TEXT || [
    "Item Class: Body Armours",
    "Rarity: Rare",
    "Doom Shell",
    "Warlord Cuirass",
    "--------",
    "Item Level: 79",
    "--------",
    "+98 to maximum Energy Shield",
    "+87 to maximum Life",
    "-10% to Cold Resistance",
    "32% increased Armour",
    "+35% to Lightning Resistance",
  ].join("\n");
  if (!process.env.CRAFT_SMOKE_EMPTY) send(item);
  if (process.env.CRAFT_SMOKE_VIEW) {
    await new Promise((r) => setTimeout(r, 700));
    await win.webContents.executeJavaScript(`document.querySelector('[data-view="${process.env.CRAFT_SMOKE_VIEW}"]')?.click(); true`);
    if (process.env.CRAFT_SMOKE_VIEW === "price") {
      await new Promise((r) => setTimeout(r, 500));
      await win.webContents.executeJavaScript("document.querySelector('.price-run')?.click(); true");
      await new Promise((r) => setTimeout(r, 16000));
    } else if (process.env.CRAFT_SMOKE_VIEW === "stash") {
      await new Promise((r) => setTimeout(r, 1200));
      await win.webContents.executeJavaScript("document.querySelector('.stash-run')?.click(); true");
      await new Promise((r) => setTimeout(r, 8000));
    } else {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  if (process.env.CRAFT_SMOKE_PRICE) {
    await new Promise((r) => setTimeout(r, 700));
    await win.webContents.executeJavaScript("document.querySelector('.price-btn')?.click(); true");
    await new Promise((r) => setTimeout(r, 16000));
  }
  if (process.env.CRAFT_SMOKE_TARGET) {
    await new Promise((r) => setTimeout(r, 700));
    await win.webContents.executeJavaScript("document.querySelector('.mod.pickable')?.click(); true");
  }
  if (process.env.CRAFT_SMOKE_CURRENCY) win.webContents.send("select-currency", process.env.CRAFT_SMOKE_CURRENCY);
  await new Promise((r) => setTimeout(r, process.env.CRAFT_SMOKE_TARGET ? 2600 : 1500));
  const image = await win.webContents.capturePage();
  require("node:fs").writeFileSync(process.env.CRAFT_SMOKE, image.toPNG());
  app.quit();
}

app.whenReady().then(() => {
  createWindow();
  setInterval(() => {
    const t = clipboard.readText();
    if (t && t !== lastText && isItem(t) && win) send(t);
  }, 700);
  globalShortcut.register("Alt+X", () => (win?.isVisible() ? win.hide() : win?.show()));
  globalShortcut.register("Alt+Z", () => toggleClickThrough());
});

function toggleClickThrough() {
  clickThrough = !clickThrough;
  win?.setIgnoreMouseEvents(clickThrough, { forward: true });
  win?.webContents.send("click-through", clickThrough);
}

ipcMain.handle("read-clipboard", () => clipboard.readText());

// poe.ninja economy prices (supported public surface), cached 10 minutes, fetched from the main
// process so there is no CORS problem and the User-Agent is ours.
const economyCache = new Map();
ipcMain.handle("economy", async (_event, { league = "Standard", type = "Currency" } = {}) => {
  const key = `${league}|${type}`;
  const hit = economyCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(type)}`;
  const res = await fetch(url, { headers: { "User-Agent": process.env.POE2_USER_AGENT || "poe2-suite/0.1 (local)", Accept: "application/json" } });
  if (!res.ok) throw new Error(`poe.ninja HTTP ${res.status}`);
  const data = await res.json();
  economyCache.set(key, { at: Date.now(), data });
  return data;
});
ipcMain.handle("price", async (_event, { text = "", league = "Standard" } = {}) => {
  const res = await fetch("http://127.0.0.1:8787/api/price-check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, league, fetchCount: 10 }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
});

// Stash: the same local API the browser page uses. Nothing is written here; the API owns the store.
const api = (path, init) => fetch(`http://127.0.0.1:8787${path}`, init);
ipcMain.handle("stash", async () => {
  const [summary, history] = await Promise.all([api("/api/stash"), api("/api/stash/snapshots")]);
  if (!summary.ok) throw new Error(`HTTP ${summary.status}`);
  return { ...(await summary.json()), snapshots: history.ok ? ((await history.json()).snapshots ?? []) : [] };
});
ipcMain.handle("value-stash", async (_event, opts = {}) => {
  const res = await api("/api/stash/value", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseCurrency: "exalted", tradeLookups: 10, minSell: 5, ...opts }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
});
ipcMain.on("toggle-click-through", () => toggleClickThrough());
ipcMain.on("close", () => win?.close());
ipcMain.on("hide", () => win?.hide());

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
