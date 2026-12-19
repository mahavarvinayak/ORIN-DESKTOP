// Desktop OTA updater backed by electron-updater (generic Cloudflare R2 feed).
// Stays cleanly disabled with zero placeholder URLs unless ORIN_UPDATE_URL or app-update.yml is present.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

export const UPDATES_DISABLED_MESSAGE = "Automatic updates aren't enabled in this build";

function isLoopbackHost(hostname) {
  const host = String(hostname ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

export function normalizeFeedUrl(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const allowed = parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname));
    if (!allowed) return null;
    if (parsed.username || parsed.password) return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function classifyUpdateError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown update error");
  const firstLine = raw.split(/\r?\n/)[0]?.trim() || "Could not check for updates.";
  const lower = raw.toLowerCase();
  if (/cert|ssl|tls|unable_to_verify/.test(lower)) return { messageCode: "tls", message: firstLine };
  if (/sha512|checksum|integrity|digest/.test(lower)) return { messageCode: "integrity", message: firstLine };
  if (/enospc|no space|disk full/.test(lower)) return { messageCode: "disk", message: firstLine };
  if (/eacces|eperm|permission/.test(lower)) return { messageCode: "permission", message: firstLine };
  if (/enotfound|econnrefused|econnreset|etimedout|err_internet|network|fetch failed/.test(lower)) {
    return { messageCode: "network", message: "Could not reach the update server. Check your internet connection." };
  }
  if (/404|latest\.yml|yaml|cannot parse|feed/.test(lower)) {
    return { messageCode: "feed", message: "The update feed could not be read right now." };
  }
  return { messageCode: undefined, message: firstLine.slice(0, 200) };
}

function normalizeReleaseNotes(notes) {
  if (typeof notes === "string") return notes;
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => (entry && typeof entry.note === "string" ? entry.note : ""))
      .filter(Boolean)
      .join("\n\n");
  }
  return undefined;
}

function loadUpdaterModule(overridePath) {
  const candidates = [
    overridePath,
    path.join(__dirname, "..", "dist-electron", "updater-lib.cjs"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  }
  try {
    return require("electron-updater");
  } catch {
    return null;
  }
}

export function createDesktopUpdater({
  app,
  getWindow,
  orinHomeDir,
  stopServer,
  onQuitting,
  onInstallFailed = undefined,
  log = () => {},
  env = process.env,
  updaterModulePath,
}) {
  const prefsFile = () => path.join(orinHomeDir(), "updater-prefs.json");
  const readAutomatic = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(prefsFile(), "utf8"));
      return typeof parsed?.automatic === "boolean" ? parsed.automatic : true;
    } catch {
      return true;
    }
  };
  const writeAutomatic = (automatic) => {
    try {
      fs.mkdirSync(orinHomeDir(), { recursive: true });
      fs.writeFileSync(prefsFile(), JSON.stringify({ automatic }, null, 2), "utf8");
    } catch {}
  };

  const hasConfiguredFeed = () => {
    if (normalizeFeedUrl(env.ORIN_UPDATE_URL)) return true;
    const appUpdateYml = path.join(process.resourcesPath ?? "", "app-update.yml");
    return Boolean(app?.isPackaged && fs.existsSync(appUpdateYml));
  };

  let automatic = readAutomatic();
  let configured = hasConfiguredFeed();
  let state = configured
    ? { status: "idle", automatic, configured: true, installMode: "restart" }
    : { status: "idle", automatic, configured: false, message: UPDATES_DISABLED_MESSAGE, installMode: "restart" };
  let autoUpdater = null;
  let silentCheck = false;
  let initDone = false;
  let bgTimer = null;

  const emit = (next) => {
    state = { ...next, automatic, configured, installMode: "restart" };
    try {
      const win = getWindow?.();
      if (win && !win.isDestroyed()) {
        win.webContents.send("updater:state", state);
      }
    } catch {}
  };

  const ensureInit = () => {
    if (initDone) return configured;
    initDone = true;
    const explicitUrl = normalizeFeedUrl(env.ORIN_UPDATE_URL);
    const appUpdateYml = path.join(process.resourcesPath ?? "", "app-update.yml");
    const hasPackagedFeed = Boolean(app?.isPackaged && fs.existsSync(appUpdateYml));
    if (!explicitUrl && !hasPackagedFeed) {
      configured = false;
      state = { status: "idle", automatic, configured: false, message: UPDATES_DISABLED_MESSAGE, installMode: "restart" };
      log("updater: disabled (no ORIN_UPDATE_URL or app-update.yml configured)");
      return false;
    }
    const mod = loadUpdaterModule(updaterModulePath);
    if (!mod?.autoUpdater) {
      configured = false;
      state = { status: "idle", automatic, configured: false, message: UPDATES_DISABLED_MESSAGE, installMode: "restart" };
      log("updater: electron-updater module not available in this build");
      return false;
    }
    autoUpdater = mod.autoUpdater;
    autoUpdater.autoDownload = automatic;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = {
      info: (m) => log(`updater: ${String(m)}`),
      warn: (m) => log(`updater warn: ${String(m)}`),
      error: (m) => log(`updater error: ${String(m)}`),
      debug: () => {},
    };
    if (explicitUrl) {
      if (!app?.isPackaged) autoUpdater.forceDevUpdateConfig = true;
      autoUpdater.setFeedURL({ provider: "generic", url: explicitUrl, channel: "latest" });
    }
    autoUpdater.on("checking-for-update", () => {
      emit({ status: "checking" });
    });
    autoUpdater.on("update-available", (info) => {
      const version = typeof info?.version === "string" ? info.version : undefined;
      const releaseNotes = normalizeReleaseNotes(info?.releaseNotes);
      if (!autoUpdater.autoDownload && !silentCheck && typeof autoUpdater.downloadUpdate === "function") {
        void autoUpdater.downloadUpdate().catch((err) => {
          const classified = classifyUpdateError(err);
          log(`updater download failed: ${classified.message}`);
          emit({
            status: "error",
            version,
            ...(classified.messageCode ? { messageCode: classified.messageCode } : {}),
            message: classified.message,
            retryable: true,
          });
        });
        emit({ status: "downloading", version, releaseNotes, percent: 0 });
        return;
      }
      if (autoUpdater.autoDownload) {
        emit({ status: "downloading", version, releaseNotes, percent: 0 });
        return;
      }
      // Silent check with autoDownload disabled: do not claim downloading when nothing started.
      emit({ status: "idle", version, releaseNotes });
    });
    autoUpdater.on("download-progress", (progress) => {
      emit({
        status: "downloading",
        version: state.version,
        releaseNotes: state.releaseNotes,
        percent: typeof progress?.percent === "number" ? progress.percent : undefined,
      });
    });
    autoUpdater.on("update-not-available", () => {
      silentCheck = false;
      emit({ status: "idle" });
    });
    autoUpdater.on("update-downloaded", (info) => {
      silentCheck = false;
      emit({
        status: "downloaded",
        version: typeof info?.version === "string" ? info.version : state.version,
        releaseNotes: normalizeReleaseNotes(info?.releaseNotes) ?? state.releaseNotes,
        percent: 100,
      });
    });
    autoUpdater.on("error", (err) => {
      const classified = classifyUpdateError(err);
      log(`updater failed: ${classified.message}`);
      if (silentCheck) {
        silentCheck = false;
        emit({ status: "idle" });
        return;
      }
      emit({
        status: "error",
        version: state.version,
        ...(classified.messageCode ? { messageCode: classified.messageCode } : {}),
        message: classified.message,
        retryable: true,
      });
    });
    configured = true;
    log(`updater: initialized (${explicitUrl ? "ORIN_UPDATE_URL" : "app-update.yml"})`);
    return true;
  };

  const check = async ({ background = false } = {}) => {
    if (!ensureInit() || !autoUpdater) {
      if (!background) {
        emit({
          status: "idle",
          message: UPDATES_DISABLED_MESSAGE,
        });
      }
      return;
    }
    if (state.status === "checking" || state.status === "downloading" || state.status === "installing") return;
    silentCheck = Boolean(background);
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      if (silentCheck) {
        silentCheck = false;
        emit({ status: "idle" });
      } else {
        const classified = classifyUpdateError(err);
        emit({
          status: "error",
          ...(classified.messageCode ? { messageCode: classified.messageCode } : {}),
          message: classified.message,
          retryable: true,
        });
      }
    }
  };

  const install = async () => {
    if (state.status !== "downloaded" || !autoUpdater) return;
    emit({ status: "installing", version: state.version, releaseNotes: state.releaseNotes });
    try {
      onQuitting?.();
      await Promise.resolve(stopServer?.());
      await new Promise((r) => setTimeout(r, 300));
      autoUpdater.quitAndInstall(false, true);
    } catch (err) {
      try {
        onInstallFailed?.();
      } catch {}
      const classified = classifyUpdateError(err);
      emit({
        status: "error",
        version: state.version,
        message: classified.message,
        retryable: false,
      });
    }
  };

  const setAutomatic = async (on) => {
    automatic = Boolean(on);
    writeAutomatic(automatic);
    if (autoUpdater) autoUpdater.autoDownload = automatic;
    emit({ ...state });
    return state;
  };

  const seen = async () => {
    if (state.status === "idle") return;
    emit({ ...state });
  };

  const startBackgroundCheck = (delayMs = 45_000) => {
    if (!automatic) return;
    if (!ensureInit()) return;
    if (bgTimer) clearTimeout(bgTimer);
    bgTimer = setTimeout(() => {
      bgTimer = null;
      void check({ background: true });
    }, delayMs);
    if (typeof bgTimer.unref === "function") bgTimer.unref();
  };

  const stop = () => {
    if (bgTimer) {
      clearTimeout(bgTimer);
      bgTimer = null;
    }
  };

  return {
    getState: () => state,
    isConfigured: () => ensureInit(),
    check,
    install,
    setAutomatic,
    seen,
    startBackgroundCheck,
    stop,
  };
}
