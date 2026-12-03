const { contextBridge, ipcRenderer } = require("electron");

// The same panel runs in two places: its own always-on-top window, or the tools window as a tab.
const modeArg = process.argv.find((a) => a.startsWith("--poe2-mode="));
const mode = modeArg ? modeArg.split("=")[1] : "overlay";

contextBridge.exposeInMainWorld("overlay", {
  mode,
  showOverlay: () => ipcRenderer.send("show-overlay"),
  onClipboard: (cb) => ipcRenderer.on("clipboard", (_e, text) => cb(text)),
  onClickThrough: (cb) => ipcRenderer.on("click-through", (_e, on) => cb(on)),
  onSelectCurrency: (cb) => ipcRenderer.on("select-currency", (_e, id) => cb(id)),
  readClipboard: () => ipcRenderer.invoke("read-clipboard"),
  economy: (league, type) => ipcRenderer.invoke("economy", { league, type }),
  price: (text, league) => ipcRenderer.invoke("price", { text, league }),
  leagues: () => ipcRenderer.invoke("leagues"),
  stash: () => ipcRenderer.invoke("stash"),
  valueStash: (opts) => ipcRenderer.invoke("value-stash", opts),
  toggleClickThrough: () => ipcRenderer.send("toggle-click-through"),
  close: () => ipcRenderer.send("close"),
  hide: () => ipcRenderer.send("hide"),
});
