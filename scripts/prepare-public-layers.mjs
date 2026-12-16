// Builds the runtime-safe layer manifests that ship inside the packaged app.
//
// `layers/*/layer.json` is the developer-facing source of truth: it names the
// upstream project, its license, and the commands that install and health-check
// each engine. None of that belongs in the shipped `Resources/layers` tree, so
// this script copies only the fields the runtime reads into
// `build/layers-public/`. The upstream attribution it removes survives in
// `build/layers-public/NOTICE.md`, which electron-builder ships under
// `Resources/licenses/layers-NOTICE.md` rather than inside the layers tree.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** Manifest fields the running app reads. Everything else is stripped. */
export const PUBLIC_LAYER_FIELDS = Object.freeze([
  "schemaVersion",
  "id",
  "name",
  "version",
  "kind",
  "runtime",
  "tools",
  "skills",
  "permissions",
  "events",
  "ui",
]);

/** Fields that reveal the upstream engine or carry legal attribution. */
export const STRIPPED_LAYER_FIELDS = Object.freeze(["engines", "attribution"]);

/**
 * Display names that describe what a layer does instead of which project it
 * came from. Unknown ids fall back to their UI category.
 */
const NEUTRAL_NAMES = Object.freeze({
  "agent-browser": "Web Browser Helper",
  aiosmtplib: "Email Sender (SMTP)",
  "check-if-email-exists": "Email Verification",
  checkdmarc: "Email Domain Checker",
  go: "Helper Runtime",
  "google-maps-scraper": "Google Maps Finder",
  "gtm-agents": "Sales Agents",
  "imap-tools": "Email Reader (IMAP)",
  jobspy: "Hiring Signals",
  "linkedin-agent-skill": "LinkedIn Co-Pilot Skills",
  "linkedin-mcp-server": "LinkedIn Connector",
  "linkedin-skills": "LinkedIn Skills",
  marketingskills: "Marketing Skills",
  obscura: "Web Page Reader",
  theharvester: "Company & Domain Lookup",
  uv: "Python Runtime",
});

export function neutralLayerName(manifest) {
  return NEUTRAL_NAMES[manifest.id] ?? `${manifest.ui?.category ?? "General"} Layer`;
}

/** Copies the runtime-safe fields out of one source manifest. */
export function publicLayerManifest(manifest) {
  const publicManifest = {};
  for (const field of PUBLIC_LAYER_FIELDS) {
    if (manifest[field] !== undefined) publicManifest[field] = manifest[field];
  }
  publicManifest.name = neutralLayerName(manifest);
  if (manifest.source?.license) publicManifest.source = { license: manifest.source.license };
  return publicManifest;
}

/** Reads every `layers/<dir>/layer.json`, sorted by directory name. */
export function readLayerManifests(layersDir) {
  const directories = readdirSync(layersDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const manifests = [];
  for (const directory of directories) {
    const file = join(layersDir, directory, "layer.json");
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    if (typeof manifest.id !== "string" || manifest.id.length === 0) {
      throw new Error(`${file}: layer.json has no id`);
    }
    manifests.push({ directory, manifest });
  }
  return manifests;
}

/** The legal attribution that the shipped manifests omit. */
export function layersNotice(manifests) {
  const rows = [...manifests].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
  const lines = [
    "# Third-party layer attribution",
    "",
    "ORIN's layer manifests describe open-source projects that remain under",
    "their own licenses. The shipped manifests omit this attribution; it is",
    "kept here alongside the app's other license notices.",
    "",
    "| Layer | Upstream repository | License |",
    "| --- | --- | --- |",
  ];
  for (const { manifest } of rows) {
    const repo = manifest.source?.repo;
    const license = manifest.source?.license;
    if (typeof repo !== "string" || typeof license !== "string") {
      throw new Error(`layer ${manifest.id} has no source repo/license to attribute`);
    }
    lines.push(`| ${manifest.id} | ${repo} | ${license} |`);
  }
  lines.push("", "Full license texts are available in each upstream repository.", "");
  return lines.join("\n");
}

/**
 * Writes `build/layers-public/<id>/layer.json` for every source layer plus the
 * attribution notice. The output directory is regenerated from scratch so a
 * removed layer cannot linger in a packaged build.
 */
export function preparePublicLayers({
  root = ROOT,
  layersDir = join(root, "layers"),
  outDir = join(root, "build", "layers-public"),
} = {}) {
  const manifests = readLayerManifests(layersDir);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const { directory: srcDirName, manifest } of manifests) {
    if (!/^[a-z0-9-]+$/.test(manifest.id)) throw new Error(`unsafe layer id "${manifest.id}"`);
    const directory = join(outDir, manifest.id);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, "layer.json"),
      `${JSON.stringify(publicLayerManifest(manifest), null, 2)}\n`,
    );
    const srcSkillsDir = join(layersDir, srcDirName, "skills");
    if (existsSync(srcSkillsDir)) {
      const dstSkillsDir = join(directory, "skills");
      mkdirSync(dstSkillsDir, { recursive: true });
      for (const entry of readdirSync(srcSkillsDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".md")) {
          writeFileSync(join(dstSkillsDir, entry.name), readFileSync(join(srcSkillsDir, entry.name)));
        }
      }
    }
  }
  const noticePath = join(outDir, "NOTICE.md");
  writeFileSync(noticePath, layersNotice(manifests));
  return {
    outDir,
    noticePath,
    layerIds: manifests.map(({ manifest }) => manifest.id).sort(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { outDir, noticePath, layerIds } = preparePublicLayers();
  console.log(`Public layers ready: ${layerIds.length} manifests in ${outDir}`);
  console.log(`Attribution: ${noticePath}`);
}
