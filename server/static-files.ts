// The desktop bundle served from ORIN_STATIC_DIR: content types, cache rules and the SPA fallback.
import { readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, resolve } from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
};

const PAGE_HEADERS = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
} as const;

const PAGES: Record<string, string> = {
  "/": "/index.html",
  "/landing": "/landing.html",
};

interface CachedFile {
  readonly data: Buffer;
  readonly mtimeMs: number;
  readonly size: number;
  readonly etag: string;
}

const fileCache = new Map<string, CachedFile>();
let cachedBytes = 0;

function readCachedFile(file: string): { data: Buffer; etag: string } | null {
  let stat;
  try { stat = statSync(file); } catch { return null; }
  if (!stat.isFile()) return null;
  const mtimeMs = Math.trunc(stat.mtimeMs);
  const etag = `W/"${stat.size.toString(16)}-${mtimeMs.toString(16)}"`;
  const hit = fileCache.get(file);
  if (hit && hit.size === stat.size && hit.mtimeMs === mtimeMs) {
    fileCache.delete(file);
    fileCache.set(file, hit);
    return { data: hit.data, etag: hit.etag };
  }
  const data = readFileSync(file);
  if (data.length <= 512 * 1024) {
    while ((cachedBytes + data.length > 4 * 1024 * 1024 || fileCache.size >= 64) && fileCache.size > 0) {
      const oldest = fileCache.keys().next().value;
      if (oldest === undefined) break;
      cachedBytes -= fileCache.get(oldest)!.data.length;
      fileCache.delete(oldest);
    }
    fileCache.set(file, { data, mtimeMs, size: stat.size, etag });
    cachedBytes += data.length;
  }
  return { data, etag };
}

export function serveStaticUi(staticDir: string | null, req: IncomingMessage, res: ServerResponse, path: string): boolean {
  if (!staticDir || (req.method !== "GET" && req.method !== "HEAD")) return false;
  const page = PAGES[path] ?? (path.includes(".") ? path : "/index.html");
  const root = resolve(staticDir);
  const full = resolve(join(root, page.replace(/^\/+/, "")));
  const rel = relative(root, full);
  if (rel.startsWith("..") || isAbsolute(rel)) return false;
  const hit = readCachedFile(full) ?? (path.includes(".") ? null : readCachedFile(join(root, "index.html")));
  if (!hit) return false;
  const ext = page === "/index.html" || !path.includes(".") ? ".html" : extname(page);
  const mime = MIME[ext] ?? "application/octet-stream";
  if (req.headers["if-none-match"] === hit.etag) {
    res.writeHead(304, { etag: hit.etag, ...PAGE_HEADERS }).end();
    return true;
  }
  res.writeHead(200, {
    "content-type": mime,
    "content-length": String(hit.data.length),
    etag: hit.etag,
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    ...PAGE_HEADERS,
  });
  if (req.method === "HEAD") res.end();
  else res.end(hit.data);
  return true;
}
