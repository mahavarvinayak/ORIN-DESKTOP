// Obfuscates the renderer's built chunks in place. Vite still decides what
// ships; this only makes dist/assets/*.js hard to read. No source map is
// written, and no dead code is injected: the aim is unreadable, not slower.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import JavaScriptObfuscator from "javascript-obfuscator";

export const OBFUSCATOR_OPTIONS = {
  compact: true,
  stringArray: true,
  stringArrayThreshold: 0.75,
  deadCodeInjection: false,
  sourceMap: false,
  controlFlowFlattening: false,
  selfDefending: false,
};

// Vite names a worker chunk "<name>.worker-<hash>.js". A worker that the
// obfuscator cannot handle stays readable but working; every other chunk must
// succeed.
export const WORKER_CHUNK = /\.worker-[^/\\]+\.js$/;
// Third-party vendor bundles and locale tables are open-source and massive;
// obfuscating them inflates startup parse time without protecting app logic.
export const VENDOR_OR_LOCALE_CHUNK = /^(?:locale-en|vendor-(?:react|icons|markdown|ag-grid|codemirror))-[^/\\]+\.js$/;

export function obfuscateSource(source, options = OBFUSCATOR_OPTIONS) {
  return JavaScriptObfuscator.obfuscate(source, options).getObfuscatedCode();
}

export function hardenRenderer({ assetsDir, log = () => {} }) {
  const result = { obfuscated: [], skipped: [], failed: [] };
  const files = readdirSync(assetsDir).filter((name) => name.endsWith(".js")).sort();
  for (const name of files) {
    if (VENDOR_OR_LOCALE_CHUNK.test(name) || WORKER_CHUNK.test(name)) {
      result.skipped.push(name);
      continue;
    }
    const file = join(assetsDir, name);
    const source = readFileSync(file, "utf8");
    try {
      writeFileSync(file, obfuscateSource(source));
      result.obfuscated.push(name);
    } catch (error) {
      if (WORKER_CHUNK.test(name)) {
        result.skipped.push(name);
        log(`harden-renderer: skipping ${name}: ${error.message}`);
      } else {
        result.failed.push({ name, error });
      }
    }
  }
  if (result.failed.length > 0) {
    const names = result.failed.map(({ name }) => name).join(", ");
    throw new AggregateError(
      result.failed.map(({ error }) => error),
      `harden-renderer: ${result.failed.length} chunk(s) failed to obfuscate: ${names}`,
    );
  }
  log(`harden-renderer: obfuscated ${result.obfuscated.length} chunk(s), skipped ${result.skipped.length}`);
  return result;
}

const invokedDirectly = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;

if (invokedDirectly) {
  hardenRenderer({
    assetsDir: fileURLToPath(new URL("../dist/assets", import.meta.url)),
    log: (message) => console.log(message),
  });
}
