// Clean ORIN preload bridge: contextIsolation + sandbox stay enabled, zero Node exposure.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

function readArg(prefix, fallback = "") {
  const hit = process.argv.find((arg) => typeof arg === "string" && arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const appVersionString = readArg("--orin-app-version=", "0.0.0");
const isPackaged = readArg("--orin-packaged=", "0") === "1";
const homeDir = readArg("--orin-home-dir=", "");
const platform = process.platform === "darwin" || process.platform === "linux" || process.platform === "win32"
  ? process.platform
  : "other";

const DEFAULT_CAPABILITIES = {
  host: {
    platform,
    ...(homeDir ? { homeDir } : {}),
    label: platform === "darwin" ? "macOS" : platform === "linux" ? "Linux" : platform === "win32" ? "Windows" : "Desktop",
    session: "unknown",
    packaged: isPackaged,
  },
  // ORIN uses the native OS window frame (no duplicate renderer title bar).
  windowChrome: "native",
  windowFrame: false,
  screenPreview: {
    available: false,
    interaction: "none",
    reasonCode: "not-enabled",
  },
  dictation: {
    available: false,
    engine: "none",
    onDevice: false,
    reasonCode: "not-enabled",
  },
  localComputer: {
    available: false,
    support: "unsupported",
    enabled: false,
    status: "unavailable",
    reasonCode: "not-enabled",
  },
};

const FIXED_SETTINGS_ACTIONS = new Set([
  "overview",
  "general",
  "engines",
  "models",
  "apps",
  "email",
  "crm",
  "layers",
  "license",
  "appearance",
  "diagnostics",
]);

let pendingSettingsAction = null;
const appSettingsListeners = new Set();
ipcRenderer.on("app:open-settings", (_event, section) => {
  const normalized = section === "general" ? "overview" : section;
  const fixedSection = FIXED_SETTINGS_ACTIONS.has(normalized) ? normalized : "overview";
  if (!appSettingsListeners.size) {
    pendingSettingsAction = fixedSection;
    return;
  }
  pendingSettingsAction = null;
  for (const listener of appSettingsListeners) listener(fixedSection);
});

function subscribeOpenSettings(cb) {
  if (typeof cb !== "function") return () => {};
  appSettingsListeners.add(cb);
  if (pendingSettingsAction) {
    const s = pendingSettingsAction;
    pendingSettingsAction = null;
    cb(s);
  }
  return () => appSettingsListeners.delete(cb);
}

const maximizedListeners = new Set();
ipcRenderer.on("window:maximized-changed", (_event, maximized) => {
  const value = Boolean(maximized);
  for (const listener of maximizedListeners) listener(value);
});

let lastUpdaterState = null;
const updaterListeners = new Set();
ipcRenderer.on("updater:state", (_event, next) => {
  if (!next || typeof next !== "object") return;
  lastUpdaterState = next;
  for (const listener of updaterListeners) listener(next);
});

function subscribeUpdater(cb) {
  if (typeof cb !== "function") return () => {};
  updaterListeners.add(cb);
  if (lastUpdaterState) cb(lastUpdaterState);
  else void ipcRenderer.invoke("updater:state").then((state) => {
    if (state && typeof state === "object") {
      lastUpdaterState = state;
      if (updaterListeners.has(cb)) cb(state);
    }
  }).catch(() => {});
  return () => updaterListeners.delete(cb);
}

const bridge = {
  desktop: true,
  platform: process.platform,
  app: {
    version: appVersionString,
    ownPage: true,
  },
  appVersion: () => ipcRenderer.invoke("desktop:version"),
  confirm: (message) => ipcRenderer.invoke("dialog:confirm", message),
  chooseFolder: (current) => ipcRenderer.invoke("folder:pick", current),
  pickFolder: (current) => ipcRenderer.invoke("folder:pick", current),
  openFolder: (p) => ipcRenderer.invoke("shell:open-folder", p),
  revealInFolder: (p) => ipcRenderer.invoke("shell:reveal-in-folder", p),
  openLogsFolder: () => ipcRenderer.invoke("desktop:open-logs-folder"),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  openInstallTerminal: (command) => ipcRenderer.invoke("terminal:open-install", command),
  relaunch: () => ipcRenderer.invoke("app:relaunch"),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  getPathForFile: (file) => (webUtils?.getPathForFile ? webUtils.getPathForFile(file) : ""),
  getCapabilities: async () => DEFAULT_CAPABILITIES,
  onCapabilitiesChanged: () => () => {},
  onChatLink: () => () => {},
  applySkin: async () => false,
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
    toggleMaximize: () => ipcRenderer.invoke("window:maximize"),
    close: () => ipcRenderer.invoke("window:close"),
    state: () => ipcRenderer.invoke("window:state"),
    onMaximizedChanged: (cb) => {
      if (typeof cb !== "function") return () => {};
      maximizedListeners.add(cb);
      return () => maximizedListeners.delete(cb);
    },
  },
  license: {
    activate: (key) => ipcRenderer.invoke("license:activate", key),
  },
  updater: {
    check: () => ipcRenderer.invoke("updater:check"),
    install: () => ipcRenderer.invoke("updater:install"),
    seen: () => ipcRenderer.invoke("updater:seen"),
    setAutomatic: (on) => ipcRenderer.invoke("updater:set-automatic", Boolean(on)),
    onState: subscribeUpdater,
  },
  onOpenSettings: subscribeOpenSettings,
  onOpenAppSettings: subscribeOpenSettings,
  desktopLanguage: {
    choice: () => "en",
    set: async () => "en",
    onChange: () => () => {},
    shown: () => {},
  },
};

contextBridge.exposeInMainWorld("ogb", bridge);
