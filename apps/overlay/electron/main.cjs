// Electron shell for the crafting overlay: a frameless, always-on-top panel that watches the
// clipboard (copy an item in game with Ctrl+C, or Ctrl+Alt+C for affix headers).
const { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen } = require("electron");
const path = require("node:path");

let win = null;
let lastText = "";
let clickThrough = false;

function createWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: 430,
    height: 600,
    x: Math.max(0, width - 450),
    y: 40,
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
  win.on("closed", () => (win = null));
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
  await new Promise((r) => setTimeout(r, 1500));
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
ipcMain.on("toggle-click-through", () => toggleClickThrough());
ipcMain.on("close", () => win?.close());
ipcMain.on("hide", () => win?.hide());

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
