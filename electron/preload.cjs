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
  platform: process.platform,
  appVersion: () => ipcRenderer.invoke("desktop:version"),
  confirm: (message) => ipcRenderer.invoke("dialog:confirm", message),
  chooseFolder: () => ipcRenderer.invoke("folder:pick"),
  pickFolder: () => ipcRenderer.invoke("folder:pick"),
  openFolder: (p) => ipcRenderer.invoke("shell:open-folder", p),
  revealInFolder: (p) => ipcRenderer.invoke("shell:reveal-in-folder", p),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  openInstallTerminal: (command) => ipcRenderer.invoke("terminal:open-install", command),
  relaunch: () => ipcRenderer.invoke("app:relaunch"),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  getPathForFile: (file) => (webUtils?.getPathForFile ? webUtils.getPathForFile(file) : ""),
  getCapabilities: async () => ({ desktop: true, platform: process.platform }),
  onCapabilitiesChanged: () => () => {},
  onChatLink: () => () => {},
  applySkin: () => {},
  desktopNotifications: {
    show: async () => false,
    onOpen: () => () => {},
    status: async () => null,
    test: async () => null,
    openSettings: async () => false,
    supported: false,
  },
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
