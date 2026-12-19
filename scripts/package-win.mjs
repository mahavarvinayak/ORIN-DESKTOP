// Runs electron-builder for Windows NSIS, wiring Cloudflare R2 generic publish
// ONLY when ORIN_UPDATE_URL is explicitly set (zero placeholder URLs).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function validUpdateUrl(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ORIN_UPDATE_URL: "${trimmed}"`);
  }
  const host = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const loopback = host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
    throw new Error(`ORIN_UPDATE_URL must use https (http is allowed only on loopback; got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("ORIN_UPDATE_URL must not contain credentials.");
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

const args = ["--win", "--publish", "never"];
const updateUrl = validUpdateUrl(process.env.ORIN_UPDATE_URL);
if (updateUrl) {
  args.push("-c.publish.provider=generic", `-c.publish.url=${updateUrl}`);
  console.log(`[package-win] OTA generic feed enabled -> ${updateUrl}`);
} else {
  console.log("[package-win] ORIN_UPDATE_URL not set — building with OTA updates disabled (publish: null).");
}

const cliJs = path.join(root, "node_modules", "electron-builder", "out", "cli", "cli.js");
if (!fs.existsSync(cliJs)) {
  console.error("[package-win] electron-builder CLI not found. Run pnpm install first.");
  process.exit(1);
}

const result = spawnSync(process.execPath, [cliJs, ...args], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});

if ((result.status ?? 1) === 0 && updateUrl) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const ver = pkg.version || "0.1.0";
  console.log("");
  console.log("[package-win] Upload these files from release\\ to your update host (GitHub Releases / R2):");
  console.log("  - latest.yml");
  console.log(`  - ORIN-${ver}-setup.exe.blockmap`);
  console.log(`  - ORIN-${ver}-setup.exe`);
}

process.exit(result.status ?? 1);
