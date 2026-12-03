const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("overlay", {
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
