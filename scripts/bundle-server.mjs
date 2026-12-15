// Bundles ORIN server entry points and spawned MCP/worker processes into dist-server (ESM, no node_modules needed in packaged app).
import { build } from "esbuild";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { serverLocalePlugin } from "./server-locale-plugin.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = join(root, "server");
const outdir = join(root, "dist-server");

rmSync(outdir, { recursive: true, force: true });

const yamlEsmPlugin = {
  name: "yaml-esm",
  setup(b) {
    b.onResolve({ filter: /^yaml$/ }, () => ({
      path: join(root, "node_modules", "yaml", "browser", "index.js"),
    }));
  },
};

const NODE_REQUIRE = {
  js: 'import { createRequire as __orinCreateRequire } from "node:module";\nconst require = __orinCreateRequire(import.meta.url);',
};

const MINIFY_OPTIONS = {
  minifyWhitespace: true,
  minifySyntax: true,
  lineLimit: 500,
};

const CANDIDATE_ENTRIES = [
  "index.ts",
  "message-search.worker.ts",
  "text-changes.worker.ts",
  "stall-watch.worker.ts",
  "doctor-quick-check.worker.ts",
  "routine-script.worker.ts",
  "proxy-paths.ts",
  "connector-proxy.ts",
  "mcp-gate.ts",
  "mcp-remote-proxy.ts",
  "harness-mcp-proxy.ts",
  "drivers/agents-proxy.ts",
  "drivers/chatgpt-plan-token-command.ts",
  "hooks/omb-hook.ts",
];

const ENTRY_POINTS = CANDIDATE_ENTRIES
  .map((entry) => join(server, entry))
  .filter((full) => existsSync(full));

function resolveBuildPublicKey() {
  const fromEnv = process.env.ORIN_LICENSE_PUBLIC_KEY?.trim();
  if (fromEnv) return fromEnv;
  const externalKeyFile = join(root, "..", "orin-issuer-public.b64");
  if (existsSync(externalKeyFile)) {
    return readFileSync(externalKeyFile, "utf8").trim();
  }
  return "";
}

const buildPublicKey = resolveBuildPublicKey();
const buildCloudBrokerUrl = process.env.ORIN_CLOUD_BROKER_URL?.trim() ?? "";

await build({
  entryPoints: ENTRY_POINTS,
  bundle: true,
  splitting: true,
  chunkNames: "[name]-[hash]",
  platform: "node",
  target: "node20",
  format: "esm",
  outbase: server,
  outdir,
  ...MINIFY_OPTIONS,
  allowOverwrite: true,
  logLevel: "info",
  define: {
    __ORIN_BUILD_PUBLIC_KEY__: JSON.stringify(buildPublicKey),
    __ORIN_CLOUD_BROKER_URL__: JSON.stringify(buildCloudBrokerUrl),
  },
  plugins: [yamlEsmPlugin, serverLocalePlugin],
  banner: NODE_REQUIRE,
});

// Copy desktop bootstrap entry unchanged
copyFileSync(join(root, "scripts", "desktop-server-entry.mjs"), join(outdir, "desktop-entry.mjs"));

// Copy model catalog snapshot beside bundle
const catalogSrc = join(server, "model-catalog", "models-dev.snapshot.json");
if (existsSync(catalogSrc)) {
  const catalogDest = join(outdir, "model-catalog", "models-dev.snapshot.json");
  mkdirSync(dirname(catalogDest), { recursive: true });
  copyFileSync(catalogSrc, catalogDest);
}

// Copy CRM schema + migrations beside bundle
copyFileSync(join(server, "crm", "schema.sql"), join(outdir, "schema.sql"));
cpSync(join(server, "crm", "migrations"), join(outdir, "migrations"), { recursive: true });

// Bundle Pi MCP extension if present
const piMcpExtSrc = join(server, "drivers", "pi-mcp-extension.ts");
if (existsSync(piMcpExtSrc)) {
  const piMcpExtDest = join(outdir, "drivers", "pi-mcp-extension.ts");
  mkdirSync(dirname(piMcpExtDest), { recursive: true });
  await build({
    entryPoints: [piMcpExtSrc],
    outfile: piMcpExtDest,
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    external: ["typebox"],
  });
}

const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(join(outdir, "package.json"), `${JSON.stringify({ type: "module", version })}\n`);
