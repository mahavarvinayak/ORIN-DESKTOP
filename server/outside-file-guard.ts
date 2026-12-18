// Security: what a self-hosted owner may open from outside a conversation's workspace when a bot links it. The bot picks
// the path and the server reads it with its own rights, so a boxed or prompt-injected bot must not be able to hand the
// owner a secret it cannot read itself. Every check runs on the resolved path (and on the link as written).
import { realpathSync } from "node:fs";
import { homedir } from "node:os";

export interface OutsideFilePlace {
  home: string;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
}

/** The home folder as resolved paths spell it (macOS's /var is /private/var). */
function resolvedHome(): string {
  try { return realpathSync(homedir()); } catch { return homedir(); }
}

const here = (): OutsideFilePlace => ({ home: resolvedHome(), platform: process.platform, env: process.env });

/** Names that hold keys or credentials wherever they sit. */
const SECRET_NAME = /^(?:id_(?:rsa|ed25519|ecdsa|dsa)|credentials|admin-token\.txt|auth\.json|application_default_credentials\.json|service-account\.json|secrets\.(?:json|ya?ml)|token\.json|cookies\.sqlite|logins\.json|key4\.db|terraform\.tfstate)$|^(?:id_(?:rsa|ed25519|ecdsa|dsa)|credentials)|\.(?:pem|key|p12|pfx|p8|kdbx|kdb|ppk|jks|keystore|asc|gpg|env)$/i;

function stripWinPrefix(raw: string): string {
  if (raw.startsWith("\\\\?\\UNC\\")) return "\\\\" + raw.slice(8);
  if (raw.startsWith("\\\\?\\") || raw.startsWith("\\\\.\\")) return raw.slice(4);
  return raw;
}

function isUncPath(raw: string): boolean {
  const stripped = raw.startsWith("\\\\?\\UNC\\") ? "\\\\" + raw.slice(8) : raw;
  return (stripped.startsWith("\\\\") || stripped.startsWith("//")) && !stripped.startsWith("\\\\?\\") && !stripped.startsWith("\\\\.\\");
}

function tryRealNative(p: string): string {
  try { return realpathSync.native(p); } catch { try { return realpathSync(p); } catch { return p; } }
}

function stripAdsAndTrailing(segment: string, isWin: boolean): string {
  if (!isWin) return segment;
  // Preserve drive letter like C: if somehow passed, strip NTFS ADS stream on filenames
  const ads = segment.indexOf(":");
  const base = ads > 1 ? segment.slice(0, ads) : segment;
  return base.replace(/[. ]+$/, "");
}

/** Browser profile folders under macOS's Application Support; each holds cookies, saved passwords and session tokens. */
const MAC_BROWSERS = [
  "Google/Chrome", "Google/Chrome Beta", "Google/Chrome Canary", "Chromium", "BraveSoftware", "Microsoft Edge", "Firefox",
  "Arc", "Vivaldi", "com.operasoftware.Opera", "Orion", "Zen",
];

const segments = (path: string): string[] => path.split(/[\\/]+/).filter(Boolean);
const lowered = (path: string, folds: boolean): string => {
  const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return folds ? slashed.toLowerCase() : slashed;
};

/** Secret stores whose folders start with no dot, for this computer's platform. */
function secretStores({ home, platform, env }: OutsideFilePlace): string[] {
  if (platform === "darwin") {
    return [
      `${home}/Library/Keychains`, "/Library/Keychains", `${home}/Library/Cookies`,
      ...MAC_BROWSERS.map((browser) => `${home}/Library/Application Support/${browser}`),
    ];
  }
  if (platform === "win32") {
    const rawRoaming = env.APPDATA || `${home}\\AppData\\Roaming`;
    const rawLocal = env.LOCALAPPDATA || `${home}\\AppData\\Local`;
    const resolveRoot = (p: string) => (process.platform === "win32" ? stripWinPrefix(tryRealNative(p)) : stripWinPrefix(p));
    const roaming = resolveRoot(rawRoaming);
    const local = resolveRoot(rawLocal);
    const stores = [
      `${roaming}\\Microsoft\\Credentials`, `${roaming}\\Microsoft\\Protect`, `${roaming}\\Microsoft\\Crypto`,
      `${roaming}\\Microsoft\\SystemCertificates`, `${local}\\Microsoft\\Credentials`,
      `${local}\\Microsoft\\Vault`, `${roaming}\\Microsoft\\Vault`, `${roaming}\\Mozilla\\Firefox\\Profiles`,
      `${roaming}\\Thunderbird\\Profiles`, `${roaming}\\Opera Software`, `${roaming}\\gh`,
      `${local}\\1Password`, `${roaming}\\1Password`, `${roaming}\\Bitwarden`, `${roaming}\\KeePass`,
    ];
    return stores;
  }
  return [];
}

/** True when this path must not be opened: a hidden file or folder anywhere on it, a known secret store, or a name that
 * looks like a key or credential. Folding case where the file system does. */
function checkOneOutsidePath(rawPath: string, place: OutsideFilePlace): boolean {
  const isWin = place.platform === "win32";
  if (isWin && isUncPath(rawPath)) return true;
  const cleaned = isWin ? stripWinPrefix(rawPath) : rawPath;
  const parts = segments(cleaned);
  if (parts.some((part) => stripAdsAndTrailing(part, isWin).startsWith("."))) return true;
  const rawName = parts.at(-1) ?? "";
  const name = stripAdsAndTrailing(rawName, isWin);
  if (SECRET_NAME.test(rawName) || SECRET_NAME.test(name)) return true;
  const folds = place.platform === "darwin" || isWin;
  if (isWin && parts.some((part) => stripAdsAndTrailing(part, true).toLowerCase() === "user data")) return true;
  const target = lowered(cleaned, folds);
  return secretStores(place).some((store) => {
    const root = lowered(store, folds);
    return target === root || target.startsWith(`${root}/`);
  });
}

export function outsideFileRefused(path: string, place: OutsideFilePlace = here()): boolean {
  if (checkOneOutsidePath(path, place)) return true;
  if (place.platform === process.platform) {
    const real = tryRealNative(path);
    if (real !== path && checkOneOutsidePath(real, place)) return true;
  }
  return false;
}
