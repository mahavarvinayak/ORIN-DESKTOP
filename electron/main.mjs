// Thin single-window ORIN Electron shell: zero Cloud/Truck subsystems.
import { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, shell, utilityProcess } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { releaseSingleInstanceLock, activateExistingWindow } from "./single-instance.mjs";
import { createSystemTray } from "./system-tray.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const iconPath = path.join(__dirname, "resources", "app-icon.png");

const PORT = Number(process.env.ORIN_PORT || 9799);
const SERVER_ORIGIN = `http://127.0.0.1:${PORT}`;
const UI_DEV_URL = process.env.ORIN_DEV_URL || "http://127.0.0.1:5173";

app.setName("ORIN");
if (process.platform === "win32") {
  app.setAppUserModelId("com.orin.desktop");
  // Prevent Electron 43 Windows integrated-GPU compositing black-frame glitches
  app.commandLine.appendSwitch("disable-gpu-sandbox");
  app.commandLine.appendSwitch("ignore-gpu-blocklist");
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let serverProc = null;
let serverUrl = SERVER_ORIGIN;
let quitting = false;

const orinHomeDir = () => {
  const override = process.env.ORIN_HOME?.trim();
  return override || path.join(os.homedir(), ".orin");
};

const iconDataUrl = () => {
  try {
    const b64 = fs.readFileSync(iconPath).toString("base64");
    return `data:image/png;base64,${b64}`;
  } catch {
    return "";
  }
};

const splashDataUrl = () => {
  const logo = iconDataUrl();
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>ORIN</title>
<style>
  html,body{margin:0;height:100%;background:#111114;color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;display:flex;align-items:center;justify-content:center;user-select:none}
  .wrap{display:flex;flex-direction:column;align-items:center;gap:14px}
  .logo{width:56px;height:56px;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.45)}
  .title{font-size:20px;font-weight:700;letter-spacing:.08em}
  .sub{font-size:13px;color:#9a9aa6;display:flex;align-items:center;gap:8px}
  .spin{width:13px;height:13px;border:2px solid #2b2b33;border-top-color:#e4e4e7;border-radius:50%;animation:r .8s linear infinite}
  @keyframes r{to{transform:rotate(360deg)}}
</style></head>
<body><div class="wrap">${logo ? `<img class="logo" src="${logo}" alt="ORIN"/>` : ""}<div class="title">ORIN</div><div class="sub"><span class="spin"></span><span>Opening your workspace...</span></div></div></body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
};

function spawnOrinServer() {
  if (serverProc) return;

  const packaged = app.isPackaged;
  const entry = packaged
    ? path.join(process.resourcesPath, "server", "desktop-entry.mjs")
    : path.join(rootDir, "server", "dev-server.ts");

  const staticDir = packaged
    ? path.join(process.resourcesPath, "ui")
    : path.join(rootDir, "dist");

  const layersDir = packaged
    ? path.join(process.resourcesPath, "layers")
    : path.join(rootDir, "build", "layers-public");

  const env = {
    ...process.env,
    ORIN_PORT: String(PORT),
    ORIN_DESKTOP_MANAGED: "1",
    ORIN_HOME: orinHomeDir(),
    ORIN_DATA_DIR: orinHomeDir(),
    ORIN_LAYERS_DIR: fs.existsSync(layersDir) ? layersDir : path.join(rootDir, "layers"),
    ...(packaged ? { ORIN_RESOURCES_PATH: process.resourcesPath } : {}),
    ...(fs.existsSync(staticDir) ? { ORIN_STATIC_DIR: staticDir } : {}),
    ...(packaged ? { ORIN_SERVER_COMPILE_CACHE: path.join(app.getPath("userData"), "server-compile-cache") } : {}),
  };

  const execArgv = packaged ? [] : ["--experimental-strip-types"];
  serverProc = utilityProcess.fork(entry, [], {
    env,
    execArgv,
    serviceName: "orin-server",
    stdio: "pipe",
  });

  serverProc.stdout?.on("data", (chunk) => process.stdout.write(`[server] ${chunk}`));
  serverProc.stderr?.on("data", (chunk) => process.stderr.write(`[server] ${chunk}`));
  serverProc.once("exit", (code) => {
    serverProc = null;
    if (!quitting) {
      console.error(`[orin] server exited unexpectedly (${code ?? "unknown"}); restarting...`);
      setTimeout(() => {
        if (!quitting && !serverProc) spawnOrinServer();
      }, 1000);
    }
  });
}

async function waitForServerHealth(timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${SERVER_ORIGIN}/api/health`, { signal: AbortSignal.timeout(1200) });
      if (res.ok) {
        const body = await res.json();
        if (body && body.app === "orin") {
          return true;
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function resolveUiUrl() {
  if (!app.isPackaged) {
    try {
      const devRes = await fetch(UI_DEV_URL, { signal: AbortSignal.timeout(600) });
      if (devRes.ok) return UI_DEV_URL;
    } catch {}
  }
  return `${serverUrl}/`;
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 920,
    minHeight: 620,
    show: false,
    title: "ORIN",
    icon: iconPath,
    backgroundColor: "#080A0F",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: [`--omb-local-origin=${SERVER_ORIGIN}`],
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.on("close", (event) => {
    if (!quitting && process.platform !== "darwin") {
      event.preventDefault();
      tray?.hide(mainWindow);
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(splashDataUrl());
  return mainWindow;
}

function registerIpc() {
  ipcMain.handle("desktop:version", () => app.getVersion());
  ipcMain.handle("desktop-profile:system-name", () => os.userInfo().username || "User");
  ipcMain.handle("dialog:confirm", async (_e, message) => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const result = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ["Cancel", "OK"],
      defaultId: 1,
      cancelId: 0,
      message: String(message ?? "Confirm?"),
    });
    return result.response === 1;
  });
  ipcMain.handle("folder:pick", async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const result = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle("shell:open-folder", (_e, folderPath) => {
    if (typeof folderPath === "string" && folderPath) {
      return shell.openPath(folderPath);
    }
    return "";
  });
  ipcMain.handle("shell:open-external", (_e, url) => {
    if (typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"))) {
      return shell.openExternal(url);
    }
    return undefined;
  });
  ipcMain.handle("clipboard:write", (_e, text) => {
    if (typeof text === "string") clipboard.writeText(text);
    return true;
  });
  ipcMain.handle("window:minimize", () => mainWindow?.minimize());
  ipcMain.handle("window:maximize", () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle("window:close", () => mainWindow?.close());
  ipcMain.handle("license:activate", async (_e, key) => {
    const res = await fetch(`${SERVER_ORIGIN}/api/license/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    return res.json();
  });
  ipcMain.handle("shell:reveal-in-folder", (_e, targetPath) => {
    if (typeof targetPath === "string" && targetPath.trim()) {
      shell.showItemInFolder(targetPath);
      return true;
    }
    return false;
  });
  ipcMain.handle("terminal:open-install", async (_e, command) => {
    if (typeof command !== "string" || !command.trim()) return { ok: false, error: "Empty command" };
    try {
      const { spawn } = await import("node:child_process");
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "powershell", "-NoExit", "-Command", command], {
          detached: true,
          stdio: "ignore",
          windowsHide: false,
        }).unref();
      } else {
        clipboard.writeText(command);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle("app:relaunch", () => {
    app.relaunch();
    quitting = true;
    app.exit(0);
  });
}

function installMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    {
      label: "Settings",
      submenu: [
        {
          label: "Open Settings",
          accelerator: "CmdOrCtrl+,",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.show();
              mainWindow.webContents.send("app:open-settings", "general");
            }
          },
        },
      ],
    },
    { role: "viewMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function stopServer() {
  if (!serverProc) return;
  try {
    serverProc.kill();
  } catch {}
  serverProc = null;
}

app.on("second-instance", () => {
  activateExistingWindow(mainWindow ? [mainWindow] : []);
});

app.on("before-quit", () => {
  quitting = true;
  stopServer();
  tray?.destroy();
  releaseSingleInstanceLock(app);
});

app.on("window-all-closed", () => {
  if (quitting || process.platform === "darwin") {
    if (quitting) app.quit();
  }
});

app.whenReady().then(async () => {
  installMenu();
  registerIpc();
  createMainWindow();

  tray = createSystemTray({
    Tray,
    Menu,
    nativeImage,
    iconPath,
    getWindow: () => mainWindow,
    onQuit: () => {
      quitting = true;
      app.quit();
    },
  });

  spawnOrinServer();
  const healthy = await waitForServerHealth(25_000);
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (!healthy) {
    await dialog.showErrorBox("ORIN failed to start", "The local ORIN server did not respond in time on port " + PORT);
    quitting = true;
    app.quit();
    return;
  }

  const targetUrl = await resolveUiUrl();
  await mainWindow.loadURL(targetUrl);
});
