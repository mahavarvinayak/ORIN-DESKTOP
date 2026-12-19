// Thin single-window ORIN Electron shell: zero Cloud/Truck subsystems.
import { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, screen, shell, utilityProcess } from "electron";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { releaseSingleInstanceLock, activateExistingWindow } from "./single-instance.mjs";
import { createSystemTray } from "./system-tray.mjs";
import { createDesktopUpdater } from "./updater.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const iconPath = path.join(__dirname, "resources", "app-icon.png");

const DEFAULT_PORT = 9899;
const MAX_PORT_ATTEMPTS = 30;
const EXPLICIT_PORT = process.env.ORIN_PORT?.trim() ? Number(process.env.ORIN_PORT.trim()) : null;
const UI_DEV_URL = process.env.ORIN_DEV_URL || "http://127.0.0.1:5173";
const MAX_STARTUP_RESTARTS = 3;
const MAX_RUNTIME_RESTARTS = 5;
const MAX_LOG_LINES = 80;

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
let updater = null;
let serverProc = null;
let activePort = EXPLICIT_PORT && Number.isInteger(EXPLICIT_PORT) && EXPLICIT_PORT > 0 ? EXPLICIT_PORT : DEFAULT_PORT;
let serverUrl = `http://127.0.0.1:${activePort}`;
let quitting = false;
let serverReady = false;
let serverExitCount = 0;
let lastServerExitCode = null;
const startupLogs = [];

let cachedOrinHome = null;

function isDirWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.orin-write-test-${process.pid}`);
    fs.writeFileSync(probe, "");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

const orinHomeDir = () => {
  if (cachedOrinHome) return cachedOrinHome;
  const override = process.env.ORIN_HOME?.trim();
  if (override) {
    cachedOrinHome = override;
    return cachedOrinHome;
  }
  const defaultHome = path.join(os.homedir(), ".orin");
  // When installed on a separate drive (e.g. D:\Programs\ORIN), keep ORIN data in a sibling
  // ORIN-data folder on that same drive (never inside $INSTDIR, which NSIS wipes on update/uninstall).
  if (app.isPackaged && process.platform === "win32") {
    const installDir = path.dirname(process.execPath);
    const installRoot = path.parse(installDir).root.toLowerCase();
    const homeRoot = path.parse(os.homedir()).root.toLowerCase();
    if (installRoot && homeRoot && installRoot !== homeRoot) {
      const parent = path.dirname(installDir);
      const candidate = path.join(parent, "ORIN-data");
      if (isDirWritable(candidate)) {
        cachedOrinHome = candidate;
        return cachedOrinHome;
      }
    }
  }
  cachedOrinHome = defaultHome;
  return cachedOrinHome;
};

const onboardingMarkerPath = () => path.join(orinHomeDir(), ".onboarding-complete");

const startupLogDir = () => {
  const preferred = path.join(orinHomeDir(), "logs");
  try {
    fs.mkdirSync(preferred, { recursive: true });
    return preferred;
  } catch {
    const fallback = path.join(app.getPath("userData"), "logs");
    try {
      fs.mkdirSync(fallback, { recursive: true });
    } catch {}
    return fallback;
  }
};

const startupLogFile = () => path.join(startupLogDir(), "desktop-startup.log");

function appendLog(stream, chunk) {
  const text = String(chunk ?? "");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    const entry = `[${new Date().toISOString()}] [${stream}] ${line}`;
    startupLogs.push(entry);
    if (startupLogs.length > MAX_LOG_LINES) startupLogs.shift();
    try {
      fs.appendFileSync(startupLogFile(), `${entry}\n`, "utf8");
    } catch {}
  }
  if (stream === "stderr") process.stderr.write(`[server] ${text}`);
  else if (stream === "stdout") process.stdout.write(`[server] ${text}`);
}

function resetStartupLogSession() {
  startupLogs.length = 0;
  try {
    fs.writeFileSync(startupLogFile(), `--- ORIN ${app.getVersion()} start ${new Date().toISOString()} ---\n`, "utf8");
  } catch {}
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, "127.0.0.1");
  });
}

async function pickServerPort() {
  if (EXPLICIT_PORT && Number.isInteger(EXPLICIT_PORT) && EXPLICIT_PORT > 0 && EXPLICIT_PORT < 65536) {
    return EXPLICIT_PORT;
  }
  for (let offset = 0; offset < MAX_PORT_ATTEMPTS; offset += 1) {
    const candidate = DEFAULT_PORT + offset;
    if (await isPortAvailable(candidate)) return candidate;
  }
  return DEFAULT_PORT;
}

function splashSubtitle() {
  try {
    const home = orinHomeDir();
    if (fs.existsSync(onboardingMarkerPath())) return "Opening your workspace...";
    const hasCrmDb = fs.existsSync(path.join(home, "crm.sqlite"));
    const hasLicense = fs.existsSync(path.join(home, "license.key"));
    if (!hasCrmDb && !hasLicense) return "Preparing ORIN setup...";
  } catch {}
  return "Starting ORIN...";
}

const iconDataUrl = () => {
  try {
    const b64 = fs.readFileSync(iconPath).toString("base64");
    return `data:image/png;base64,${b64}`;
  } catch {
    return "";
  }
};

const splashDataUrl = (subtitle) => {
  const logo = iconDataUrl();
  const safeSub = String(subtitle).replace(/[<>&"]/g, "");
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>ORIN</title>
<style>
  html,body{margin:0;height:100%;background:#080A0F;color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;display:flex;align-items:center;justify-content:center;user-select:none}
  .wrap{display:flex;flex-direction:column;align-items:center;gap:14px}
  .logo{width:56px;height:56px;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.45)}
  .title{font-size:20px;font-weight:700;letter-spacing:.08em}
  .sub{font-size:13px;color:#9a9aa6;display:flex;align-items:center;gap:8px}
  .spin{width:13px;height:13px;border:2px solid #2b2b33;border-top-color:#e4e4e7;border-radius:50%;animation:r .8s linear infinite}
  @keyframes r{to{transform:rotate(360deg)}}
</style></head>
<body><div class="wrap">${logo ? `<img class="logo" src="${logo}" alt="ORIN"/>` : ""}<div class="title">ORIN</div><div class="sub"><span class="spin"></span><span>${safeSub}</span></div></div></body>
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

  serverUrl = `http://127.0.0.1:${activePort}`;
  const env = {
    ...process.env,
    ORIN_PORT: String(activePort),
    ORIN_HARNESS_URL: serverUrl,
    ORIN_DESKTOP_MANAGED: "1",
    ORIN_HOME: orinHomeDir(),
    ORIN_DATA_DIR: orinHomeDir(),
    ORIN_LAYERS_DIR: fs.existsSync(layersDir) ? layersDir : path.join(rootDir, "layers"),
    ...(packaged ? { ORIN_RESOURCES_PATH: process.resourcesPath } : {}),
    ...(fs.existsSync(staticDir) ? { ORIN_STATIC_DIR: staticDir } : {}),
    ...(packaged ? { ORIN_SERVER_COMPILE_CACHE: path.join(app.getPath("userData"), "server-compile-cache") } : {}),
  };

  const execArgv = packaged ? [] : ["--experimental-strip-types"];
  appendLog("main", `spawning ${entry} on port ${activePort} (packaged=${packaged})`);
  serverProc = utilityProcess.fork(entry, [], {
    env,
    execArgv,
    serviceName: "orin-server",
    stdio: "pipe",
  });

  serverProc.stdout?.on("data", (chunk) => appendLog("stdout", chunk));
  serverProc.stderr?.on("data", (chunk) => appendLog("stderr", chunk));
  serverProc.once("exit", (code) => {
    serverProc = null;
    lastServerExitCode = code ?? "unknown";
    if (quitting) return;
    serverExitCount += 1;
    appendLog("main", `server exited unexpectedly (code=${lastServerExitCode}, attempt=${serverExitCount})`);
    const limit = serverReady ? MAX_RUNTIME_RESTARTS : MAX_STARTUP_RESTARTS;
    if (serverExitCount < limit) {
      setTimeout(() => {
        if (!quitting && !serverProc) spawnOrinServer();
      }, serverReady ? 1500 : 800);
    } else {
      appendLog("main", `server restart limit (${limit}) reached; stopping retries`);
    }
  });
}

async function waitForServerHealth(timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${serverUrl}/api/health`, { signal: AbortSignal.timeout(1200) });
      if (res.ok) {
        const body = await res.json();
        if (body && body.app === "orin") {
          serverReady = true;
          serverExitCount = 0;
          return true;
        }
      }
    } catch {}
    if (!serverProc && serverExitCount >= MAX_STARTUP_RESTARTS) {
      return false;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function shouldOpenOnboarding() {
  try {
    const res = await fetch(`${serverUrl}/api/onboarding/status`, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) return !fs.existsSync(onboardingMarkerPath());
    const data = await res.json();
    if (data && data.onboardingCompleted) {
      try {
        fs.mkdirSync(orinHomeDir(), { recursive: true });
        fs.writeFileSync(onboardingMarkerPath(), `${new Date().toISOString()}\n`, "utf8");
      } catch {}
      return false;
    }
    return Boolean(data && data.onboardingCompleted === false);
  } catch {
    return !fs.existsSync(onboardingMarkerPath());
  }
}

async function resolveUiUrl() {
  let base = serverUrl;
  if (!app.isPackaged) {
    try {
      const devRes = await fetch(UI_DEV_URL, { signal: AbortSignal.timeout(600) });
      if (devRes.ok) base = UI_DEV_URL.replace(/\/+$/, "");
    } catch {}
  }
  const needsOnboarding = await shouldOpenOnboarding();
  return needsOnboarding ? `${base}/onboarding` : `${base}/`;
}

function isAllowedAppOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const target = new URL(raw);
    if (target.protocol !== "http:" && target.protocol !== "https:") return false;
    const allowed = [new URL(serverUrl).origin];
    if (!app.isPackaged) {
      try { allowed.push(new URL(UI_DEV_URL).origin); } catch {}
    }
    return allowed.includes(target.origin);
  } catch {
    return false;
  }
}

function isTrustedIpcEvent(event) {
  if (!event || !mainWindow || mainWindow.isDestroyed()) return false;
  if (event.sender !== mainWindow.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== mainWindow.webContents.mainFrame) return false;
  return isAllowedAppOrigin(frame.url);
}

function isAllowedExternalUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function emitMaximizedState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("window:maximized-changed", mainWindow.isMaximized());
}

function createMainWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1280, workArea.width);
  const height = Math.min(840, workArea.height);
  const minWidth = Math.min(920, workArea.width);
  const minHeight = Math.min(620, workArea.height);
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth,
    minHeight,
    show: false,
    title: "ORIN",
    icon: iconPath,
    backgroundColor: "#080A0F",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [
        `--orin-local-origin=${serverUrl}`,
        `--orin-app-version=${app.getVersion()}`,
        `--orin-packaged=${app.isPackaged ? "1" : "0"}`,
        `--orin-home-dir=${os.homedir()}`,
      ],
    },
  });

  const showFallback = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
  }, 1500);
  mainWindow.once("ready-to-show", () => {
    clearTimeout(showFallback);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.once("closed", () => clearTimeout(showFallback));

  mainWindow.on("maximize", emitMaximizedState);
  mainWindow.on("unmaximize", emitMaximizedState);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAllowedAppOrigin(url)) return;
    event.preventDefault();
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
  });

  mainWindow.webContents.on("will-redirect", (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame === false) return;
    if (isAllowedAppOrigin(url)) return;
    event.preventDefault();
  });

  mainWindow.on("close", (event) => {
    if (!quitting && process.platform !== "darwin" && tray) {
      event.preventDefault();
      tray.hide(mainWindow);
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(splashDataUrl(splashSubtitle()));
  return mainWindow;
}

function registerIpc() {
  const origHandle = ipcMain.handle.bind(ipcMain);
  const handle = (channel, listener) => origHandle(channel, (event, ...args) => {
    if (!isTrustedIpcEvent(event)) throw new Error("Forbidden IPC origin");
    return listener(event, ...args);
  });
  handle("desktop:version", () => app.getVersion());
  handle("desktop-profile:system-name", () => {
    try {
      return os.userInfo().username || "User";
    } catch {
      return "User";
    }
  });
  handle("dialog:confirm", async (_e, message) => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options = {
      type: "question",
      buttons: ["Cancel", "OK"],
      defaultId: 1,
      cancelId: 0,
      message: String(message ?? "Confirm?"),
    };
    const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return result.response === 1;
  });
  handle("folder:pick", async (_e, current) => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options = { properties: ["openDirectory"] };
    if (typeof current === "string" && current.trim()) {
      try {
        if (fs.statSync(current).isDirectory()) options.defaultPath = current;
      } catch {}
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  handle("shell:open-folder", async (_e, folderPath) => {
    if (typeof folderPath !== "string" || !folderPath.trim()) return "invalid";
    try {
      const stat = fs.statSync(folderPath);
      if (!stat.isDirectory()) return "not-folder";
    } catch (err) {
      return err && err.code === "ENOENT" ? "missing" : "invalid";
    }
    try {
      const errorMessage = await shell.openPath(folderPath);
      return errorMessage === "" ? "opened" : "failed";
    } catch {
      return "failed";
    }
  });
  handle("shell:reveal-in-folder", (_e, targetPath) => {
    if (typeof targetPath !== "string" || !targetPath.trim()) return "invalid";
    if (!fs.existsSync(targetPath)) return "missing";
    try {
      shell.showItemInFolder(targetPath);
      return "shown";
    } catch {
      return "invalid";
    }
  });
  handle("shell:open-external", async (_e, url) => {
    if (!isAllowedExternalUrl(url)) return false;
    try {
      await shell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });
  handle("desktop:open-logs-folder", async () => {
    const folder = startupLogDir();
    try {
      const error = await shell.openPath(folder);
      return error ? { folder, opened: false, error } : { folder, opened: true };
    } catch (err) {
      return { folder, opened: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  handle("clipboard:write", (_e, text) => {
    try {
      if (typeof text === "string") clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
  handle("window:minimize", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.minimize();
    return true;
  });
  handle("window:maximize", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return true;
  });
  handle("window:state", () => ({
    maximized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()),
  }));
  handle("window:close", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.close();
    return true;
  });
  handle("license:activate", async (_e, key) => {
    try {
      const res = await fetch(`${serverUrl}/api/license/activate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key }),
      });
      return await res.json();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not reach local ORIN server." };
    }
  });
  // Copies the install command to the clipboard and opens a blank terminal (never auto-executes arbitrary strings).
  handle("terminal:open-install", async (_e, command) => {
    if (typeof command !== "string" || !command.trim()) return false;
    try {
      clipboard.writeText(command.trim());
    } catch {
      return false;
    }
    try {
      const { spawn } = await import("node:child_process");
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", "powershell.exe", "-NoLogo"], {
          detached: true,
          stdio: "ignore",
          windowsHide: false,
        }).unref();
        return true;
      }
      if (process.platform === "darwin") {
        spawn("open", ["-a", "Terminal"], { detached: true, stdio: "ignore" }).unref();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  });
  handle("updater:state", () => updater?.getState() ?? { status: "idle", automatic: true, configured: false, installMode: "restart" });
  handle("updater:check", () => updater?.check({ background: false }));
  handle("updater:install", () => updater?.install());
  handle("updater:seen", () => updater?.seen());
  handle("updater:set-automatic", (_e, on) => updater?.setAutomatic(Boolean(on)));
  handle("app:relaunch", () => {
    quitting = true;
    stopServer();
    tray?.destroy();
    releaseSingleInstanceLock(app);
    app.relaunch();
    app.exit(0);
    return true;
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
              mainWindow.webContents.send("app:open-settings", "overview");
            }
          },
        },
        {
          label: "Check for Updates...",
          click: () => {
            void updater?.check({ background: false });
          },
        },
        {
          label: "Open Logs Folder",
          click: () => {
            void shell.openPath(startupLogDir());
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

function formatStartupFailure() {
  const relevant = startupLogs.filter((l) => l.includes("[stderr]") || l.includes("[main]"));
  const errorLine = [...relevant].reverse().find((l) => /\b([A-Za-z]*Error|Exception|ERR_[A-Z_]+):/.test(l));
  const tail = relevant.slice(-10);
  const snippet = errorLine && !tail.includes(errorLine) ? [errorLine, "...", ...tail] : tail;
  const lines = [
    `The local ORIN server did not respond on port ${activePort}.`,
    lastServerExitCode !== null ? `Last exit code: ${lastServerExitCode}` : "",
    snippet.length ? `\nDetails:\n${snippet.join("\n")}` : "",
    `\nLog file: ${startupLogFile()}`,
  ].filter(Boolean);
  return lines.join("\n");
}

app.on("second-instance", () => {
  if (!tray?.show()) activateExistingWindow(mainWindow ? [mainWindow] : []);
});

app.on("before-quit", () => {
  quitting = true;
  updater?.stop();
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
  resetStartupLogSession();
  activePort = await pickServerPort();
  serverUrl = `http://127.0.0.1:${activePort}`;

  updater = createDesktopUpdater({
    app,
    getWindow: () => mainWindow,
    orinHomeDir,
    stopServer,
    onQuitting: () => { quitting = true; },
    onInstallFailed: () => {
      quitting = false;
      if (!serverProc) spawnOrinServer();
    },
    log: (msg) => appendLog("main", msg),
  });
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
    dialog.showErrorBox("ORIN failed to start", formatStartupFailure());
    quitting = true;
    app.quit();
    return;
  }

  try {
    const targetUrl = await resolveUiUrl();
    await mainWindow.loadURL(targetUrl);
  } catch (err) {
    const detail = err instanceof Error ? err.stack || err.message : String(err);
    appendLog("main", `Failed to load UI: ${detail}`);
    dialog.showErrorBox("ORIN failed to load", `${err instanceof Error ? err.message : String(err)}\n\nLog file: ${startupLogFile()}`);
    quitting = true;
    app.quit();
    return;
  }
  if (app.isPackaged || process.env.ORIN_UPDATE_URL?.trim()) {
    updater?.startBackgroundCheck();
  }
});
