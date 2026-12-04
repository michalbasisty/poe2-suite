// Electron shell for the crafting overlay: a frameless, always-on-top panel that reads the item you
// copy in game (Ctrl+C, or Ctrl+Alt+C for affix headers) — or copies it for you on the price hotkey.
const { app, BrowserWindow, Menu, clipboard, globalShortcut, ipcMain, screen, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

let win = null;
let hub = null;
let lastText = "";
let clickThrough = false;
// One exe, two jobs: the in-game overlay by default, plus a normal app window with --hub.
const hubMode = process.argv.includes("--hub");

// The only pages this app shows: the local suite (and the dev server), plus its own packaged files.
// Anything else is a link for the user's browser, not a navigation inside a window that can reach
// the API through the preload bridge.
const ALLOWED = [
  `http://127.0.0.1:${process.env.POE2_PORT || 8787}`,
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  ...(process.env.VITE_DEV_SERVER_URL ? [process.env.VITE_DEV_SERVER_URL.replace(/\/$/, "")] : []),
];
function isLocal(url) {
  return ALLOWED.some((a) => url === a || url.startsWith(`${a}/`)) || (url.startsWith("file://") && url.includes("/dist/"));
}

/** Keep a window on our own pages, and send outside links to the default browser. */
function harden(w) {
  w.webContents.on("will-navigate", (e, url) => {
    if (!isLocal(url)) e.preventDefault();
  });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

/** True when the call came from one of our own pages, not from something loaded into a window. */
function fromLocal(event) {
  return isLocal(String(event?.senderFrame?.url ?? ""));
}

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

// One instance: a second double-click focuses the tools window instead of starting another copy.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const w = hub || win;
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  });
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
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, additionalArguments: ["--poe2-mode=overlay"] },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setMenuBarVisibility(false);
  harden(win);
  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, "../dist/index.html"));
  win.webContents.on("did-finish-load", () => {
    // No clipboard read here: the policy allows one per manual key press (see Alt+X below). Only the
    // text already read at that press is handed over, once the page can receive it.
    deliverPending();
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
  win.on("close", () => {
    saveBounds();
  });
  win.on("closed", () => {
    win = null;
  });
}

const isItem = (t) => /Rarity:\s*(Normal|Magic|Rare|Unique)/i.test(t);

/**
 * The tools in a normal window instead of browser tabs: the price checker and stash live on the local
 * server, the planner on its preview port, and the menu switches between them.
 */
function createHub() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  hub = new BrowserWindow({
    width: Math.min(1400, Math.round(width * 0.92)),
    height: Math.min(960, Math.round(height * 0.92)),
    title: "PoE 2 tools",
    backgroundColor: "#0e0c0f",
    autoHideMenuBar: false,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, additionalArguments: ["--poe2-mode=hub"] },
  });
  const go = (url) => hub.loadURL(url);
  harden(hub);
  hub.webContents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || url.startsWith("data:")) return;
    const page = [
      "<!doctype html><meta charset=\"utf-8\"><title>PoE 2 tools</title>",
      "<style>body{background:#0e0c0f;color:#e9e3d7;font:15px/1.6 system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}",
      "div{max-width:440px;text-align:center}h2{font-weight:600;margin:0 0 8px}p{color:#9b9288;margin:0}</style>",
      `<div><h2>The local API is not running</h2><p>Start.cmd starts it with this window. If you opened PoE2Crafter itself, run Start.cmd instead.</p><p style="margin-top:12px;color:#6f6861">${description} (${code})</p></div>`,
    ].join("");
    hub.loadURL("data:text/html," + encodeURIComponent(page));
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Tools",
        submenu: [
          { label: "Price check / Stash", accelerator: "CmdOrCtrl+1", click: () => go("http://127.0.0.1:8787/") },
          { label: "Planner", accelerator: "CmdOrCtrl+2", click: () => go("http://127.0.0.1:8787/planner/") },
          { label: "Craft", accelerator: "CmdOrCtrl+3", click: () => go("http://127.0.0.1:8787/craft/") },
          { label: "Data wiki", accelerator: "CmdOrCtrl+4", click: () => go("http://127.0.0.1:8787/wiki") },
          { type: "separator" },
          { role: "reload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { label: "Overlay", submenu: [{ label: "Open or hide in-game overlay (Alt+X)", click: () => showOverlay() }] },
    ]),
  );
  hub.loadURL(process.env.HUB_URL || "http://127.0.0.1:8787/");
  if (process.env.HUB_SMOKE) {
    hub.webContents.once("did-finish-load", async () => {
      // A cold Electron can take a moment to paint; capture until the frame is real instead of
      // writing an empty PNG on the first try.
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((r) => setTimeout(r, 1200));
        const image = await hub.webContents.capturePage();
        if (!image.isEmpty()) {
          fs.writeFileSync(process.env.HUB_SMOKE, image.toPNG());
          break;
        }
      }
      app.quit();
    });
  }
  hub.on("closed", () => {
    hub = null;
    // The tools window is the app: closing it quits, taking the overlay panel with it.
    app.quit();
  });
}

function send(text) {
  lastText = text;
  win?.webContents.send("clipboard", text);
  // The Craft page in the tools window reads the same clipboard events.
  hub?.webContents.send("clipboard", text);
}

/**
 * The item read at the last Alt+X. In hub mode the panel does not exist before that press, so its
 * renderer is still loading when the read happens: keep the text and hand it over on did-finish-load
 * instead of dropping it (and instead of reading the clipboard a second time).
 */
let pendingClipboard = "";

function deliverPending() {
  if (!pendingClipboard || !win || win.webContents.isLoading()) return;
  send(pendingClipboard);
  pendingClipboard = "";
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
  if (hubMode) createHub();
  else createWindow();
  // GGG's overlay rules allow reading the clipboard only once per manual key press, so there is no
  // timer: Alt+X is the key press that reads it. A press that finds a new item reveals the panel with
  // it; with nothing new on the clipboard the same key just shows or hides the panel.
  globalShortcut.register("Alt+X", () => {
    if (readClipboardOnce()) revealOverlay();
    else showOverlay();
  });
  // Price the hovered item without pressing Ctrl+C first: copy it, then read once and show it.
  globalShortcut.register("Alt+D", () => {
    copyHoveredItem();
    setTimeout(() => {
      readClipboardOnce();
      revealOverlay();
    }, 260);
  });
  globalShortcut.register("Alt+Z", () => toggleClickThrough());
});

/** One clipboard read, only in answer to a manual key press. True when it found a new item. */
function readClipboardOnce() {
  const t = clipboard.readText();
  const fresh = Boolean(t) && t !== lastText && isItem(t);
  if (fresh) pendingClipboard = t;
  deliverPending();
  return fresh;
}

/** Show the panel with the item that was just read, without toggling a visible panel away. */
function revealOverlay() {
  if (!win) createWindow();
  else win.show();
}

/**
 * Awakened-PoE-Trade style: one hotkey, no manual Ctrl+C. Sends a single Ctrl+C to whatever window has
 * focus (the game), which the user asked for by pressing our hotkey — one action per press, the shape
 * GGG's macro rules allow. No other input is ever sent, and nothing polls.
 */
function copyHoveredItem() {
  spawn("powershell", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", "$w = New-Object -ComObject WScript.Shell; $w.SendKeys('^c')"], {
    windowsHide: true,
    stdio: "ignore",
  }).on("error", () => {
    /* no PowerShell: the panel still reads whatever is already on the clipboard */
  });
}

/** The overlay window is created when asked for, not at launch: the tools window opens alone. */
function showOverlay() {
  if (!win) {
    createWindow();
    return;
  }
  if (win.isVisible()) win.hide();
  else win.show();
}

ipcMain.on("show-overlay", () => {
  if (!win) createWindow();
  win?.show();
});

function toggleClickThrough() {
  clickThrough = !clickThrough;
  win?.setIgnoreMouseEvents(clickThrough, { forward: true });
  win?.webContents.send("click-through", clickThrough);
}

ipcMain.handle("read-clipboard", (event) => (fromLocal(event) ? clipboard.readText() : ""));

// poe.ninja economy prices (supported public surface), cached 10 minutes, fetched from the main
// process so there is no CORS problem and the User-Agent is ours.
const economyCache = new Map();
ipcMain.handle("economy", async (event, { league = "Standard", type = "Currency" } = {}) => {
  if (!fromLocal(event)) throw new Error("refused");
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
ipcMain.handle("price", async (event, { text = "", league = "Standard" } = {}) => {
  if (!fromLocal(event)) throw new Error("refused");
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
ipcMain.handle("leagues", async (event) => {
  if (!fromLocal(event)) throw new Error("refused");
  const res = await fetch("http://127.0.0.1:8787/api/leagues");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return (data.leagues ?? []).map((l) => l.id);
});
ipcMain.handle("stash", async (event) => {
  if (!fromLocal(event)) throw new Error("refused");
  const [summary, history] = await Promise.all([api("/api/stash"), api("/api/stash/snapshots")]);
  if (!summary.ok) throw new Error(`HTTP ${summary.status}`);
  return { ...(await summary.json()), snapshots: history.ok ? ((await history.json()).snapshots ?? []) : [] };
});
ipcMain.handle("value-stash", async (event, opts = {}) => {
  if (!fromLocal(event)) throw new Error("refused");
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
