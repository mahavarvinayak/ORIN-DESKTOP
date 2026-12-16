const browserCapabilities: DesktopCapabilities = {
  host: {
    platform: "other",
    label: "Browser",
    session: "unknown",
    packaged: false,
  },
  windowChrome: "native",
  screenPreview: {
    available: false,
    interaction: "none",
    reasonCode: "desktop-app-required",
  },
  dictation: {
    available: false,
    engine: "none",
    onDevice: false,
    reasonCode: "desktop-app-required",
  },
  localComputer: {
    available: false,
    support: "unsupported",
    enabled: false,
    status: "unavailable",
    reasonCode: "desktop-app-required",
  },
};

let cached: DesktopCapabilities | null = null;
let cacheRevision = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Merges any partial/older preload payload onto safe defaults so nested reads never throw. */
export function normalizeDesktopCapabilities(
  raw: unknown,
  fallback: DesktopCapabilities = initialDesktopCapabilities(),
): DesktopCapabilities {
  if (!isRecord(raw)) return fallback;
  const host = isRecord(raw.host) ? raw.host : {};
  const screenPreview = isRecord(raw.screenPreview) ? raw.screenPreview : {};
  const dictation = isRecord(raw.dictation) ? raw.dictation : {};
  const localComputer = isRecord(raw.localComputer) ? raw.localComputer : {};
  const rawPlatform = host.platform ?? raw.platform;
  const platform: DesktopCapabilities["host"]["platform"] =
    rawPlatform === "darwin" || rawPlatform === "linux" || rawPlatform === "win32"
      ? rawPlatform
      : fallback.host.platform;
  const windowChrome: DesktopCapabilities["windowChrome"] =
    raw.windowChrome === "mac-inset" || raw.windowChrome === "win-caption" || raw.windowChrome === "native"
      ? raw.windowChrome
      : fallback.windowChrome;
  return {
    ...fallback,
    host: {
      ...fallback.host,
      ...(host as Partial<DesktopCapabilities["host"]>),
      platform,
      label: typeof host.label === "string" && host.label ? host.label : fallback.host.label,
      session:
        host.session === "x11" || host.session === "wayland" || host.session === "headless" || host.session === "unknown"
          ? host.session
          : fallback.host.session,
      packaged: typeof host.packaged === "boolean" ? host.packaged : fallback.host.packaged,
    },
    windowChrome,
    ...(typeof raw.windowFrame === "boolean" ? { windowFrame: raw.windowFrame } : {}),
    screenPreview: {
      ...fallback.screenPreview,
      ...(screenPreview as Partial<DesktopCapabilities["screenPreview"]>),
    },
    dictation: {
      ...fallback.dictation,
      ...(dictation as Partial<DesktopCapabilities["dictation"]>),
    },
    localComputer: {
      ...fallback.localComputer,
      ...(localComputer as Partial<DesktopCapabilities["localComputer"]>),
    },
  };
}

export function initialDesktopCapabilities(): DesktopCapabilities {
  const platform = typeof window === "undefined" ? undefined : window.ogb?.platform;
  if (!platform) return browserCapabilities;
  const isMac = platform === "darwin";
  const isWindows = platform === "win32";
  const fishListening = platform === "linux";
  const dictation: DesktopCapabilities["dictation"] = {
    available: isMac || isWindows || fishListening,
    engine: isMac ? "apple-speech" : isWindows ? "windows-speech" : fishListening ? "fish-audio" : "none",
    onDevice: isMac || isWindows,
  };
  if (!dictation.available) dictation.reasonCode = "unsupported-platform";
  return {
    ...browserCapabilities,
    host: {
      ...browserCapabilities.host,
      platform: platform === "darwin" || platform === "linux" || platform === "win32" ? platform : "other",
      label: platform === "darwin" ? "macOS" : platform === "linux" ? "Linux" : platform === "win32" ? "Windows" : "Desktop",
    },
    // Keep native chrome until the host explicitly reports a frameless inset/caption shell.
    windowChrome: "native",
    windowFrame: false,
    dictation,
  };
}

export async function loadDesktopCapabilities(): Promise<DesktopCapabilities> {
  if (cached) return cached;
  if (!window.ogb?.getCapabilities) return browserCapabilities;
  const revisionAtStart = cacheRevision;
  const fallback = initialDesktopCapabilities();
  let loaded: DesktopCapabilities;
  try {
    loaded = normalizeDesktopCapabilities(await window.ogb.getCapabilities(), fallback);
  } catch {
    loaded = fallback;
  }
  // An IPC push may have delivered newer readiness meanwhile; never let this older response replace it.
  if (cacheRevision !== revisionAtStart && cached) return cached;
  cached = loaded;
  return cached;
}

export function desktopCapabilitiesNow(): DesktopCapabilities {
  return cached ?? initialDesktopCapabilities();
}

export function cacheDesktopCapabilities(capabilities: DesktopCapabilities): DesktopCapabilities {
  cacheRevision += 1;
  cached = normalizeDesktopCapabilities(capabilities);
  return cached;
}

/** The desktop bridge that saves a switch with its approval reset to Ask. A paired desktop has none: its own app runs no
 * server behind that bridge, so the host takes the switch over HTTP. */
export function askResetBridge() {
  return typeof window === "undefined" || window.ogb?.remoteClient?.active ? undefined : window.ogb?.approvals;
}
