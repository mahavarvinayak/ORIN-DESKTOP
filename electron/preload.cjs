// Clean ORIN preload bridge: contextIsolation stays enabled, zero Node exposure.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const FIXED_SETTINGS_ACTIONS = new Set([
  "general",
  "engines",
  "email",
  "crm",
  "layers",
  "license",
  "appearance",
]);

let pendingSettingsAction = null;
const appSettingsListeners = new Set();
ipcRenderer.on("app:open-settings", (_event, section) => {
  const fixedSection = FIXED_SETTINGS_ACTIONS.has(section) ? section : "general";
  if (!appSettingsListeners.size) {
    pendingSettingsAction = fixedSection;
    return;
  }
  pendingSettingsAction = null;
  for (const listener of appSettingsListeners) listener(fixedSection);
});

const bridge = {
  desktop: true,
  appVersion: () => ipcRenderer.invoke("desktop:version"),
  confirm: (message) => ipcRenderer.invoke("dialog:confirm", message),
  chooseFolder: () => ipcRenderer.invoke("folder:pick"),
  openFolder: (p) => ipcRenderer.invoke("shell:open-folder", p),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  getPathForFile: (file) => (webUtils?.getPathForFile ? webUtils.getPathForFile(file) : ""),
  desktopProfile: {
    systemName: () => ipcRenderer.invoke("desktop-profile:system-name"),
  },
  windowControls: {
    minimize: () => ipcRenderer.invoke("window:minimize"),
    maximize: () => ipcRenderer.invoke("window:maximize"),
    close: () => ipcRenderer.invoke("window:close"),
  },
  license: {
    activate: (key) => ipcRenderer.invoke("license:activate", key),
  },
  crm: {
    approve: (payload) => ipcRenderer.invoke("crm:action", { type: "approve", payload }),
    deny: (payload) => ipcRenderer.invoke("crm:action", { type: "deny", payload }),
    send: (payload) => ipcRenderer.invoke("crm:action", { type: "send", payload }),
    retry: (payload) => ipcRenderer.invoke("crm:action", { type: "retry", payload }),
  },
  onOpenSettings: (cb) => {
    appSettingsListeners.add(cb);
    if (pendingSettingsAction) {
      const s = pendingSettingsAction;
      pendingSettingsAction = null;
      cb(s);
    }
    return () => appSettingsListeners.delete(cb);
  },
  desktopLanguage: {
    choice: () => "en",
    set: async () => "en",
    onChange: () => () => {},
    shown: () => {},
  },
};

contextBridge.exposeInMainWorld("ogb", bridge);
