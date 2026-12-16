// Bundles electron-updater into dist-electron/updater-lib.cjs so electron-builder
// can keep "!**/node_modules/**" and ship a lean ASAR without hundreds of MB of deps.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "dist-electron");
const outFile = path.join(outDir, "updater-lib.cjs");
const require = createRequire(import.meta.url);
const esbuild = require(path.join(root, "node_modules", "esbuild"));

const searchPaths = [
  process.env.ORIN_UPDATER_NODE_MODULES?.trim(),
  path.join(root, "node_modules"),
].filter(Boolean);

let entry = null;
for (const dir of searchPaths) {
  const pkg = path.join(dir, "electron-updater");
  if (fs.existsSync(pkg)) {
    entry = require.resolve("electron-updater", { paths: [dir] });
    break;
  }
}

if (!entry) {
  console.error("[bundle-updater] electron-updater not installed. Run pnpm install first.");
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  outfile: outFile,
  logLevel: "warning",
});
const bytes = fs.statSync(outFile).size;
console.log(`[bundle-updater] wrote dist-electron/updater-lib.cjs (${(bytes / 1024).toFixed(1)} KB)`);
