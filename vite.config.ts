import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const { version } = JSON.parse(
  readFileSync(fileURLToPath(new URL("./package.json", import.meta.url)), "utf8"),
) as { version: string };

const page = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": page("./src"),
    },
  },
  build: {
    rollupOptions: {
      input: {
        index: page("./index.html"),
        landing: page("./landing.html"),
      },
      output: {
        experimentalMinChunkSize: 10_000,
        manualChunks(id) {
          if (/[\\/]src[\\/]locales[\\/]en\.json$/.test(id)) return "locale-en";
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "vendor-react";
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) return "vendor-icons";
          if (/[\\/]node_modules[\\/](katex|rehype-katex)[\\/]/.test(id)) return undefined;
          if (/[\\/]node_modules[\\/](react-markdown|remark-|rehype-|micromark|mdast-|hast-|unist-|unified|vfile)[\\/]/.test(id)) return "vendor-markdown";
          if (/[\\/]node_modules[\\/]ag-grid-(community|react)[\\/]/.test(id)) return "vendor-ag-grid";
          if (/[\\/]node_modules[\\/](codemirror|@codemirror|@lezer)[\\/]/.test(id)) return "vendor-codemirror";
          return undefined;
        },
      },
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  test: {
    environment: "node",
    execArgv: ["--no-experimental-webstorage"],
    include: [
      "server/**/*.test.ts",
      "electron/**/*.test.mjs",
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "shared/**/*.test.ts",
    ],
    exclude: [...configDefaults.exclude],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": { target: "http://127.0.0.1:9799", ws: true },
      "/connectors": { target: "http://127.0.0.1:9799", ws: true },
      "/events": { target: "http://127.0.0.1:9799" },
      "/.well-known": { target: "http://127.0.0.1:9799" },
    },
  },
});
