#!/usr/bin/env node
/**
 * ORIN Local License Manager — CLI + Local Web Admin Panel (Zero Dependencies)
 *
 * 100% offline, runs on your own laptop using Node.js built-ins only.
 * Generates & verifies Ed25519 keys compatible with `server/orin-license.ts`:
 *   ORIN1.<base64url(JSON claims)>.<base64url(Ed25519 signature)>
 *
 * Data directory (never commit to git):
 *   Default: ~/.orin-admin  (override with --dir <path> or ORIN_ADMIN_DIR)
 *   - issuer-private.pem  (Master Ed25519 private key — keep secret!)
 *   - issuer-public.b64   (SPKI Base64 public key for server/orin-license.ts)
 *   - clients.json        (Local client & license key registry)
 *
 * CLI Usage:
 *   node scripts/orin-license-admin.mjs init
 *   node scripts/orin-license-admin.mjs issue --holder "Acme Corp" --email "ops@acme.com" --plan "ORIN Pro" --seats 1 --hw "HW-..." --days 365 --notes "UPI ref 123"
 *   node scripts/orin-license-admin.mjs list [--status active|grace|expired|revoked] [--search "acme"]
 *   node scripts/orin-license-admin.mjs renew --id CL-0001 --days 365 [--hw "HW-..."]
 *   node scripts/orin-license-admin.mjs revoke --id CL-0001 [--reason "Refunded"]
 *   node scripts/orin-license-admin.mjs verify <ORIN1.token> [--hw "HW-..."]
 *   node scripts/orin-license-admin.mjs export-csv [--out clients.csv]
 *   node scripts/orin-license-admin.mjs serve [--port 4199]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const TOKEN_HEADER = "ORIN1";
const TOKEN_PREFIX = `${TOKEN_HEADER}.`;
const GRACE_SECONDS = 14 * 24 * 60 * 60;
const HW_REGEX = /^HW-[0-9A-F]{4}(-[0-9A-F]{4}){5}$/;

// ---------------------------------------------------------------------------
// CLI Arg Parser & Paths
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur.startsWith("--")) {
      const key = cur.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(cur);
    }
  }
  return args;
}

function getAdminDir(args) {
  return path.resolve(
    String(args?.dir || process.env.ORIN_ADMIN_DIR || path.join(os.homedir(), ".orin-admin"))
  );
}

function pathsFor(adminDir) {
  return {
    dir: adminDir,
    privKey: path.join(adminDir, "issuer-private.pem"),
    pubKey: path.join(adminDir, "issuer-public.b64"),
    db: path.join(adminDir, "clients.json"),
  };
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function atomicWrite(filePath, content, mode = 0o600) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { mode });
  fs.renameSync(tmp, filePath);
}

// ---------------------------------------------------------------------------
// Crypto & Token Engine (100% compatible with server/orin-license.ts)
// ---------------------------------------------------------------------------

function spkiDerToBase64(pubKeyObj) {
  return pubKeyObj.export({ type: "spki", format: "der" }).toString("base64");
}

function initKeypair(adminDir, force = false) {
  const p = pathsFor(adminDir);
  if (fs.existsSync(p.privKey) && !force) {
    const pubBase64 = fs.existsSync(p.pubKey)
      ? fs.readFileSync(p.pubKey, "utf8").trim()
      : spkiDerToBase64(crypto.createPublicKey(fs.readFileSync(p.privKey, "utf8")));
    return { created: false, privKeyPath: p.privKey, pubKeyPath: p.pubKey, pubBase64 };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" });
  const pubBase64 = spkiDerToBase64(publicKey);
  atomicWrite(p.privKey, privPem, 0o600);
  atomicWrite(p.pubKey, `${pubBase64}\n`, 0o644);
  if (!fs.existsSync(p.db)) {
    atomicWrite(p.db, JSON.stringify({ seq: 0, clients: [] }, null, 2) + "\n", 0o600);
  }
  return { created: true, privKeyPath: p.privKey, pubKeyPath: p.pubKey, pubBase64 };
}

function getKeyStatus(adminDir) {
  const p = pathsFor(adminDir);
  if (!fs.existsSync(p.privKey)) {
    return { initialized: false, adminDir, pubBase64: null };
  }
  const pubBase64 = fs.existsSync(p.pubKey)
    ? fs.readFileSync(p.pubKey, "utf8").trim()
    : spkiDerToBase64(crypto.createPublicKey(fs.readFileSync(p.privKey, "utf8")));
  return { initialized: true, adminDir, pubBase64 };
}

function normalizeHw(raw) {
  if (!raw) return undefined;
  const hw = String(raw).trim().toUpperCase();
  if (!hw) return undefined;
  if (!HW_REGEX.test(hw)) {
    throw new Error(`Invalid Hardware ID "${hw}". Expected format: HW-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`);
  }
  return hw;
}

function signClaims(adminDir, claims) {
  const p = pathsFor(adminDir);
  if (!fs.existsSync(p.privKey)) {
    throw new Error(`Issuer private key not found in ${adminDir}. Run "init" first.`);
  }
  const privKey = crypto.createPrivateKey(fs.readFileSync(p.privKey, "utf8"));
  const claimsB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const signingInput = Buffer.from(`${TOKEN_HEADER}.${claimsB64}`, "utf8");
  const sigB64 = crypto.sign(null, signingInput, privKey).toString("base64url");
  return `${TOKEN_PREFIX}${claimsB64}.${sigB64}`;
}

function verifyToken(adminDir, token, providedHw) {
  const trimmed = String(token || "").trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_HEADER || !parts[1] || !parts[2]) {
    return { ok: false, reason: "malformed", claims: null };
  }
  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed", claims: null };
  }
  if (!claims || claims.v !== 1) {
    return { ok: false, reason: "version", claims };
  }
  const keyInfo = getKeyStatus(adminDir);
  if (!keyInfo.initialized || !keyInfo.pubBase64) {
    return { ok: false, reason: "no_public_key", claims };
  }
  const pubKey = crypto.createPublicKey({
    key: Buffer.from(keyInfo.pubBase64, "base64"),
    format: "der",
    type: "spki",
  });
  let sigOk = false;
  try {
    sigOk = crypto.verify(
      null,
      Buffer.from(`${TOKEN_HEADER}.${parts[1]}`, "utf8"),
      pubKey,
      Buffer.from(parts[2], "base64url")
    );
  } catch {
    sigOk = false;
  }
  if (!sigOk) {
    return { ok: false, reason: "signature", claims };
  }
  if (claims.hardware_id) {
    if (!String(providedHw ?? "").trim()) {
      return { ok: false, reason: "hardware_required", claims };
    }
    if (String(providedHw).trim().toUpperCase() !== claims.hardware_id.toUpperCase()) {
      return { ok: false, reason: "hardware_mismatch", claims };
    }
  }
  const nowSec = Math.floor(Date.now() / 1000);
  let status = "active";
  if (claims.expires_at !== undefined && nowSec >= claims.expires_at) {
    status = nowSec < claims.expires_at + GRACE_SECONDS ? "grace" : "expired";
  }
  return {
    ok: status !== "expired",
    status,
    claims,
    expiresAt: claims.expires_at ? new Date(claims.expires_at * 1000).toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// Local Client Registry (clients.json)
// ---------------------------------------------------------------------------

function loadDb(adminDir) {
  const p = pathsFor(adminDir);
  if (!fs.existsSync(p.db)) return { seq: 0, clients: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(p.db, "utf8"));
    return {
      seq: Number(parsed.seq) || 0,
      clients: Array.isArray(parsed.clients) ? parsed.clients : [],
    };
  } catch {
    throw new Error(`Could not read ${p.db}. Check JSON syntax.`);
  }
}

function saveDb(adminDir, db) {
  const p = pathsFor(adminDir);
  atomicWrite(p.db, JSON.stringify(db, null, 2) + "\n", 0o600);
}

function computeStatus(record, nowSec = Math.floor(Date.now() / 1000)) {
  if (record.revoked) return "revoked";
  if (!record.expires_at) return "active";
  if (nowSec < record.expires_at) return "active";
  if (nowSec < record.expires_at + GRACE_SECONDS) return "grace";
  return "expired";
}

function daysLeftOf(record, nowSec = Math.floor(Date.now() / 1000)) {
  if (!record.expires_at) return null;
  return Math.ceil((record.expires_at - nowSec) / 86400);
}

function enrichRecord(record, nowSec = Math.floor(Date.now() / 1000)) {
  return {
    ...record,
    computed_status: computeStatus(record, nowSec),
    days_left: daysLeftOf(record, nowSec),
  };
}

function issueClientLicense(adminDir, input) {
  const holder = String(input.holder || "").trim();
  if (!holder) throw new Error("Holder name is required.");
  const plan = String(input.plan || "ORIN Pro").trim() || "ORIN Pro";
  const seats = Math.max(1, parseInt(String(input.seats ?? 1), 10) || 1);
  const hw = normalizeHw(input.hardware_id ?? input.hw);
  const perpetual = Boolean(input.perpetual);
  const days = perpetual ? null : parseInt(String(input.days ?? 365), 10);
  if (!perpetual && (!Number.isFinite(days) || days <= 0)) {
    throw new Error("Days must be a positive integer (or select perpetual).");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const claims = {
    v: 1,
    holder,
    plan,
    seats,
    issued_at: nowSec,
    ...(perpetual ? {} : { expires_at: nowSec + days * 86400 }),
    ...(hw ? { hardware_id: hw } : {}),
  };

  const token = signClaims(adminDir, claims);
  const db = loadDb(adminDir);
  db.seq += 1;
  const id = `CL-${String(db.seq).padStart(4, "0")}`;

  const record = {
    id,
    holder,
    email: String(input.email || "").trim(),
    phone: String(input.phone || "").trim(),
    plan,
    seats,
    hardware_id: hw || null,
    issued_at: nowSec,
    issued_at_iso: new Date(nowSec * 1000).toISOString(),
    expires_at: claims.expires_at ?? null,
    expires_at_iso: claims.expires_at ? new Date(claims.expires_at * 1000).toISOString() : null,
    notes: String(input.notes || "").trim(),
    revoked: false,
    revoked_reason: null,
    token,
    history: [],
  };

  db.clients.unshift(record);
  saveDb(adminDir, db);
  return enrichRecord(record, nowSec);
}

function renewClientLicense(adminDir, id, input) {
  const db = loadDb(adminDir);
  const rec = db.clients.find((c) => c.id.toUpperCase() === String(id).trim().toUpperCase());
  if (!rec) throw new Error(`Client "${id}" not found.`);

  const perpetual = Boolean(input.perpetual);
  const days = perpetual ? null : parseInt(String(input.days ?? 365), 10);
  if (!perpetual && (!Number.isFinite(days) || days <= 0)) {
    throw new Error("Days must be a positive integer (or select perpetual).");
  }

  const hw = input.hardware_id !== undefined || input.hw !== undefined
    ? normalizeHw(input.hardware_id ?? input.hw)
    : rec.hardware_id;
  const plan = input.plan ? String(input.plan).trim() : rec.plan;
  const seats = input.seats ? Math.max(1, parseInt(String(input.seats), 10) || rec.seats) : rec.seats;

  const nowSec = Math.floor(Date.now() / 1000);
  const baseSec = !perpetual && rec.expires_at && rec.expires_at > nowSec ? rec.expires_at : nowSec;
  const claims = {
    v: 1,
    holder: rec.holder,
    plan,
    seats,
    issued_at: nowSec,
    ...(perpetual ? {} : { expires_at: baseSec + days * 86400 }),
    ...(hw ? { hardware_id: hw } : {}),
  };

  const token = signClaims(adminDir, claims);
  rec.history = rec.history || [];
  rec.history.unshift({
    replaced_at: new Date(nowSec * 1000).toISOString(),
    plan: rec.plan,
    hardware_id: rec.hardware_id,
    expires_at_iso: rec.expires_at_iso,
    token: rec.token,
  });

  rec.plan = plan;
  rec.seats = seats;
  rec.hardware_id = hw || null;
  rec.issued_at = nowSec;
  rec.issued_at_iso = new Date(nowSec * 1000).toISOString();
  rec.expires_at = claims.expires_at ?? null;
  rec.expires_at_iso = claims.expires_at ? new Date(claims.expires_at * 1000).toISOString() : null;
  rec.revoked = false;
  rec.revoked_reason = null;
  if (input.notes !== undefined && String(input.notes).trim()) {
    rec.notes = String(input.notes).trim();
  }
  rec.token = token;

  saveDb(adminDir, db);
  return enrichRecord(rec, nowSec);
}

function revokeClientLicense(adminDir, id, reason = "") {
  const db = loadDb(adminDir);
  const rec = db.clients.find((c) => c.id.toUpperCase() === String(id).trim().toUpperCase());
  if (!rec) throw new Error(`Client "${id}" not found.`);
  rec.revoked = true;
  rec.revoked_reason = String(reason || "Marked revoked by admin").trim();
  saveDb(adminDir, db);
  return enrichRecord(rec);
}

function listClients(adminDir, filters = {}) {
  const db = loadDb(adminDir);
  const nowSec = Math.floor(Date.now() / 1000);
  let rows = db.clients.map((c) => enrichRecord(c, nowSec));
  if (filters.status && filters.status !== "all") {
    if (filters.status === "expiring") {
      rows = rows.filter((r) => r.computed_status === "active" && r.days_left !== null && r.days_left <= 14);
    } else {
      rows = rows.filter((r) => r.computed_status === filters.status);
    }
  }
  if (filters.search) {
    const q = String(filters.search).trim().toLowerCase();
    rows = rows.filter((r) =>
      [r.id, r.holder, r.email, r.phone, r.plan, r.hardware_id || "", r.notes || ""]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }
  return rows;
}

function toCsv(rows) {
  const headers = ["id", "holder", "email", "phone", "plan", "seats", "hardware_id", "status", "issued_at", "expires_at", "notes", "token"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [headers.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.id, r.holder, r.email, r.phone, r.plan, r.seats,
        r.hardware_id || "UNBOUND", r.computed_status,
        r.issued_at_iso, r.expires_at_iso || "PERPETUAL",
        r.notes, r.token,
      ].map(esc).join(",")
    );
  }
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Local Web Admin Panel HTML (Clean, Warm Light UI — Zero Dependencies)
// ---------------------------------------------------------------------------

function renderAdminHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>ORIN License Admin — Local Registry</title>
<style>
  :root {
    --bg: #f6f5f1;
    --surface: #ffffff;
    --surface-2: #efede6;
    --border: #dfdcd2;
    --text: #1c1b18;
    --muted: #66635b;
    --accent: #c25e00;
    --accent-hover: #a64f00;
    --ok-bg: #e7f4ea;
    --ok-text: #1c6b36;
    --warn-bg: #fef3dc;
    --warn-text: #945c00;
    --bad-bg: #fdeaea;
    --bad-text: #9e2424;
    --radius: 10px;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: var(--sans);
    background: var(--bg);
    color: var(--text);
    line-height: 1.45;
  }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 28px 20px 60px; }
  header {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 14px; margin-bottom: 22px;
  }
  h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
  .subtitle { color: var(--muted); font-size: 13px; margin-top: 2px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  button, .btn {
    font-family: var(--sans); font-size: 13px; font-weight: 600;
    border-radius: 8px; padding: 8px 14px; cursor: pointer;
    border: 1px solid var(--border); background: var(--surface); color: var(--text);
    transition: background .12s, border-color .12s;
  }
  button:hover { background: var(--surface-2); }
  button.primary {
    background: var(--accent); color: #fff; border-color: var(--accent);
  }
  button.primary:hover { background: var(--accent-hover); }
  button.small { padding: 5px 10px; font-size: 12px; }
  button.danger { color: var(--bad-text); border-color: #f1c6c6; }
  button.danger:hover { background: var(--bad-bg); }

  .banner {
    background: var(--warn-bg); border: 1px solid #f0d49b; color: #5c3a00;
    padding: 14px 16px; border-radius: var(--radius); margin-bottom: 18px;
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  }
  .pubkey-box {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 12px 14px; margin-bottom: 20px; display: flex; align-items: center;
    justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 12.5px;
  }
  .mono { font-family: var(--mono); word-break: break-all; }

  .kpis {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px; margin-bottom: 20px;
  }
  .kpi {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 14px 16px;
  }
  .kpi-label { font-size: 12px; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-val { font-size: 26px; font-weight: 700; margin-top: 4px; }

  .grid { display: grid; grid-template-columns: 340px 1fr; gap: 18px; align-items: start; }
  @media (max-width: 920px) { .grid { grid-template-columns: 1fr; } }

  .card {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 18px;
  }
  .card h2 { margin: 0 0 14px; font-size: 15px; font-weight: 700; }

  label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin: 10px 0 4px; }
  input, select, textarea {
    width: 100%; font-family: var(--sans); font-size: 13.5px;
    padding: 8px 10px; border: 1px solid var(--border); border-radius: 7px;
    background: #fff; color: var(--text);
  }
  input:focus, select:focus, textarea:focus { outline: 2px solid #e7b98c; border-color: var(--accent); }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .check { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: 13px; }
  .check input { width: auto; }

  .toolbar {
    display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px;
  }
  .toolbar input { max-width: 260px; }
  .toolbar select { max-width: 160px; }

  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    text-align: left; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em;
    color: var(--muted); padding: 8px 10px; border-bottom: 1px solid var(--border);
  }
  td { padding: 10px; border-bottom: 1px solid #eeece5; vertical-align: top; }
  tr:last-child td { border-bottom: none; }
  .badge {
    display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 8px;
    border-radius: 999px; text-transform: uppercase;
  }
  .b-active { background: var(--ok-bg); color: var(--ok-text); }
  .b-grace { background: var(--warn-bg); color: var(--warn-text); }
  .b-expired, .b-revoked { background: var(--bad-bg); color: var(--bad-text); }
  .muted { color: var(--muted); font-size: 12px; }
  .row-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }

  .toast {
    position: fixed; bottom: 20px; right: 20px; background: var(--text); color: #fff;
    padding: 10px 16px; border-radius: 8px; font-size: 13px; display: none; z-index: 99;
  }
  dialog {
    border: 1px solid var(--border); border-radius: var(--radius); padding: 20px;
    max-width: 520px; width: 92vw;
  }
  dialog::backdrop { background: rgba(20, 18, 14, 0.35); }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>ORIN License Admin</h1>
      <div class="subtitle" id="dirInfo">Local Offline Ed25519 Registry</div>
    </div>
    <div class="actions">
      <button onclick="openVerifyModal()">Verify Key</button>
      <button onclick="exportCsv()">Export CSV</button>
      <button onclick="refreshAll()">Refresh</button>
    </div>
  </header>

  <div id="setupBanner" class="banner" style="display:none;">
    <div><strong>Master Ed25519 keypair not generated yet.</strong> Generate it once on your PC to start issuing ORIN1 keys.</div>
    <button class="primary" onclick="initKeys()">Generate Master Keypair</button>
  </div>

  <div id="pubkeyBox" class="pubkey-box" style="display:none;">
    <div>
      <div class="muted">Master Public Key (paste into <code>server/orin-license.ts</code> → <code>DEFAULT_PUBLIC_KEY</code>):</div>
      <div class="mono" id="pubkeyText"></div>
    </div>
    <button class="small" onclick="copyText(document.getElementById('pubkeyText').textContent, 'Public key copied')">Copy Public Key</button>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="kpi-label">Total Clients</div><div class="kpi-val" id="kTotal">0</div></div>
    <div class="kpi"><div class="kpi-label">Active</div><div class="kpi-val" id="kActive">0</div></div>
    <div class="kpi"><div class="kpi-label">Expiring / Grace</div><div class="kpi-val" id="kWarn">0</div></div>
    <div class="kpi"><div class="kpi-label">Expired / Revoked</div><div class="kpi-val" id="kBad">0</div></div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Issue New Client Key</h2>
      <form id="issueForm" onsubmit="submitIssue(event)">
        <label>Client / Company Name *</label>
        <input name="holder" required placeholder="e.g. Acme Growth Labs" />
        <div class="row2">
          <div>
            <label>Email</label>
            <input name="email" type="email" placeholder="client@domain.com" />
          </div>
          <div>
            <label>Phone / WhatsApp</label>
            <input name="phone" placeholder="+91 98..." />
          </div>
        </div>
        <div class="row2">
          <div>
            <label>Plan</label>
            <input name="plan" value="ORIN Pro" />
          </div>
          <div>
            <label>Seats</label>
            <input name="seats" type="number" min="1" value="1" />
          </div>
        </div>
        <label>Hardware ID (optional — locks key to 1 PC)</label>
        <input name="hardware_id" class="mono" placeholder="HW-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" />
        <div class="row2">
          <div>
            <label>Duration (Days)</label>
            <input name="days" id="daysInput" type="number" min="1" value="30" />
          </div>
          <div style="display:flex;align-items:flex-end;">
            <label class="check"><input type="checkbox" name="perpetual" id="perpCheck" onchange="document.getElementById('daysInput').disabled=this.checked" /> Perpetual</label>
          </div>
        </div>
        <label>Payment / Notes</label>
        <input name="notes" placeholder="UPI / Razorpay ref, onboarding notes" />
        <button type="submit" class="primary" style="width:100%;margin-top:14px;">Generate & Save License Key</button>
      </form>
      <div id="issuedBox" style="display:none;margin-top:14px;padding:10px;background:var(--ok-bg);border-radius:8px;">
        <div style="font-size:12px;font-weight:700;color:var(--ok-text);margin-bottom:6px;">Key Issued & Saved!</div>
        <div class="mono" id="issuedToken" style="font-size:11.5px;margin-bottom:8px;"></div>
        <button class="small primary" onclick="copyText(document.getElementById('issuedToken').textContent, 'License key copied')">Copy ORIN1 Key</button>
      </div>
    </div>

    <div class="card">
      <h2>Clients & License Keys</h2>
      <div class="toolbar">
        <input id="searchInput" placeholder="Search name, email, HW ID, notes..." oninput="renderTable()" />
        <select id="statusFilter" onchange="renderTable()">
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="expiring">Expiring ≤ 14d</option>
          <option value="grace">Grace</option>
          <option value="expired">Expired</option>
          <option value="revoked">Revoked</option>
        </select>
      </div>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>Client</th>
              <th>Plan / HW</th>
              <th>Expiry</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="clientRows"></tbody>
        </table>
      </div>
    </div>
  </div>
</div>

<dialog id="verifyDialog">
  <h2 style="margin-top:0;">Verify an ORIN1 License Key</h2>
  <label>ORIN1 Key</label>
  <textarea id="vToken" rows="3" class="mono" placeholder="ORIN1...."></textarea>
  <label>Optional Hardware ID to Check Against</label>
  <input id="vHw" class="mono" placeholder="HW-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" />
  <div id="vOut" class="mono" style="margin-top:10px;font-size:12px;white-space:pre-wrap;background:var(--bg);padding:10px;border-radius:6px;display:none;"></div>
  <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
    <button onclick="document.getElementById('verifyDialog').close()">Close</button>
    <button class="primary" onclick="runVerify()">Verify</button>
  </div>
</dialog>

<dialog id="renewDialog">
  <h2 style="margin-top:0;" id="renewTitle">Renew License</h2>
  <input type="hidden" id="rId" />
  <label>Add Days</label>
  <input id="rDays" type="number" min="1" value="30" />
  <label>Hardware ID (leave same or update if client changed laptop)</label>
  <input id="rHw" class="mono" placeholder="HW-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" />
  <label>Payment / Renewal Note</label>
  <input id="rNotes" placeholder="e.g. Renewed UPI ref..." />
  <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
    <button onclick="document.getElementById('renewDialog').close()">Cancel</button>
    <button class="primary" onclick="runRenew()">Issue Renewed Key</button>
  </div>
</dialog>

<div class="toast" id="toast"></div>

<script>
let allClients = [];

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(window._t);
  window._t = setTimeout(() => { el.style.display = "none"; }, 2400);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(label || "Copied");
  } catch {
    prompt("Copy manually:", text);
  }
}

async function api(url, opts) {
  const headers = Object.assign({}, (opts && opts.headers) || {}, { authorization: "Bearer " + ADMIN_TOKEN });
  if (opts && opts.body !== undefined && !headers["content-type"] && !headers["Content-Type"]) {
    headers["content-type"] = "application/json";
  }
  const res = await fetch(url, Object.assign({}, opts, { headers }));
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function exportCsv() {
  try {
    const res = await fetch("/api/export.csv", { headers: { authorization: "Bearer " + ADMIN_TOKEN } });
    if (!res.ok) throw new Error("Export failed");
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "orin-clients.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (err) { alert(err.message); }
}

async function refreshAll() {
  const [status, list] = await Promise.all([api("/api/status"), api("/api/clients")]);
  document.getElementById("dirInfo").textContent = "Local Registry: " + status.adminDir;
  if (!status.initialized) {
    document.getElementById("setupBanner").style.display = "flex";
    document.getElementById("pubkeyBox").style.display = "none";
  } else {
    document.getElementById("setupBanner").style.display = "none";
    document.getElementById("pubkeyBox").style.display = "flex";
    document.getElementById("pubkeyText").textContent = status.pubBase64;
  }
  allClients = list.clients || [];
  updateKpis();
  renderTable();
}

function updateKpis() {
  const total = allClients.length;
  const active = allClients.filter(c => c.computed_status === "active").length;
  const warn = allClients.filter(c => c.computed_status === "grace" || (c.computed_status === "active" && c.days_left !== null && c.days_left <= 14)).length;
  const bad = allClients.filter(c => c.computed_status === "expired" || c.computed_status === "revoked").length;
  document.getElementById("kTotal").textContent = total;
  document.getElementById("kActive").textContent = active;
  document.getElementById("kWarn").textContent = warn;
  document.getElementById("kBad").textContent = bad;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, m => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
}

function renderTable() {
  const q = document.getElementById("searchInput").value.trim().toLowerCase();
  const st = document.getElementById("statusFilter").value;
  let rows = allClients;
  if (st === "expiring") rows = rows.filter(r => r.computed_status === "active" && r.days_left !== null && r.days_left <= 14);
  else if (st !== "all") rows = rows.filter(r => r.computed_status === st);
  if (q) {
    rows = rows.filter(r => [r.id, r.holder, r.email, r.phone, r.plan, r.hardware_id || "", r.notes || ""].join(" ").toLowerCase().includes(q));
  }
  const tbody = document.getElementById("clientRows");
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;padding:24px;">No clients yet. Issue your first license key on the left.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(r => {
    const exp = r.expires_at_iso ? r.expires_at_iso.slice(0, 10) + (r.days_left !== null ? " (" + r.days_left + "d)" : "") : "Perpetual";
    const hw = r.hardware_id ? '<div class="mono muted" style="font-size:11px;">' + esc(r.hardware_id) + '</div>' : '<div class="muted">Unbound (any PC)</div>';
    const contact = [r.email, r.phone].filter(Boolean).join(" · ");
    return '<tr>' +
      '<td><strong>' + esc(r.holder) + '</strong> <span class="muted">' + esc(r.id) + '</span>' +
      (contact ? '<div class="muted">' + esc(contact) + '</div>' : '') +
      (r.notes ? '<div class="muted">' + esc(r.notes) + '</div>' : '') + '</td>' +
      '<td>' + esc(r.plan) + ' (' + r.seats + ' seat' + (r.seats > 1 ? 's' : '') + ')' + hw + '</td>' +
      '<td>' + esc(exp) + '</td>' +
      '<td><span class="badge b-' + esc(r.computed_status) + '">' + esc(r.computed_status) + '</span></td>' +
      '<td><div class="row-actions">' +
        '<button class="small" onclick="copyClientKey(\\'' + esc(r.id) + '\\')">Copy Key</button>' +
        '<button class="small" onclick="openRenew(\\'' + esc(r.id) + '\\')">Renew</button>' +
        (r.revoked ? '' : '<button class="small danger" onclick="revokeClient(\\'' + esc(r.id) + '\\')">Revoke</button>') +
      '</div></td>' +
    '</tr>';
  }).join("");
}

function copyClientKey(id) {
  const c = allClients.find(x => x.id === id);
  if (c) copyText(c.token, "Copied key for " + c.holder);
}

async function initKeys() {
  try {
    await api("/api/init", { method: "POST" });
    toast("Master Ed25519 keypair generated");
    await refreshAll();
  } catch (e) { alert(e.message); }
}

async function submitIssue(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const payload = {
    holder: fd.get("holder"),
    email: fd.get("email"),
    phone: fd.get("phone"),
    plan: fd.get("plan"),
    seats: Number(fd.get("seats") || 1),
    hardware_id: fd.get("hardware_id"),
    days: Number(fd.get("days") || 30),
    perpetual: document.getElementById("perpCheck").checked,
    notes: fd.get("notes"),
  };
  try {
    const rec = await api("/api/clients", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    document.getElementById("issuedToken").textContent = rec.token;
    document.getElementById("issuedBox").style.display = "block";
    e.target.reset();
    document.getElementById("daysInput").disabled = false;
    toast("Issued key " + rec.id);
    await refreshAll();
  } catch (err) { alert(err.message); }
}

function openRenew(id) {
  const c = allClients.find(x => x.id === id);
  if (!c) return;
  document.getElementById("rId").value = c.id;
  document.getElementById("renewTitle").textContent = "Renew " + c.holder + " (" + c.id + ")";
  document.getElementById("rHw").value = c.hardware_id || "";
  document.getElementById("rNotes").value = c.notes || "";
  document.getElementById("renewDialog").showModal();
}

async function runRenew() {
  const id = document.getElementById("rId").value;
  try {
    const rec = await api("/api/clients/" + encodeURIComponent(id) + "/renew", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        days: Number(document.getElementById("rDays").value || 30),
        hardware_id: document.getElementById("rHw").value,
        notes: document.getElementById("rNotes").value,
      }),
    });
    document.getElementById("renewDialog").close();
    await copyText(rec.token, "Renewed & copied key for " + rec.holder);
    await refreshAll();
  } catch (err) { alert(err.message); }
}

async function revokeClient(id) {
  const reason = prompt("Reason for marking revoked (e.g. Refunded / Cancelled):");
  if (reason === null) return;
  try {
    await api("/api/clients/" + encodeURIComponent(id) + "/revoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    toast("Marked " + id + " as revoked");
    await refreshAll();
  } catch (err) { alert(err.message); }
}

function openVerifyModal() {
  document.getElementById("vOut").style.display = "none";
  document.getElementById("verifyDialog").showModal();
}

async function runVerify() {
  try {
    const res = await api("/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token: document.getElementById("vToken").value,
        hardware_id: document.getElementById("vHw").value,
      }),
    });
    const out = document.getElementById("vOut");
    out.textContent = JSON.stringify(res, null, 2);
    out.style.display = "block";
  } catch (err) { alert(err.message); }
}

refreshAll();
</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Local HTTP Server (`serve`)
// ---------------------------------------------------------------------------

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new Error("Body too large"));
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function startServer(adminDir, port) {
  const sessionToken = crypto.randomBytes(24).toString("hex");
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  const server = http.createServer(async (req, res) => {
    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (!allowedHosts.has(hostHeader)) {
      return sendJson(res, 403, { error: "Forbidden host" });
    }
    const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    const pathname = url.pathname;
    const method = req.method || "GET";

    try {
      if (method === "GET" && pathname === "/") {
        const html = renderAdminHtml().replace("let allClients = [];", `const ADMIN_TOKEN = ${JSON.stringify(sessionToken)};\nlet allClients = [];`);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(html);
        return;
      }
      if (pathname.startsWith("/api/")) {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins.has(String(origin).toLowerCase())) {
          return sendJson(res, 403, { error: "Forbidden origin" });
        }
        const sfs = String(req.headers["sec-fetch-site"] || "").toLowerCase();
        if (sfs && sfs !== "same-origin" && sfs !== "none") {
          return sendJson(res, 403, { error: "Cross-site request blocked" });
        }
        const auth = String(req.headers.authorization || "");
        const expected = `Bearer ${sessionToken}`;
        const aBuf = Buffer.from(auth, "utf8");
        const eBuf = Buffer.from(expected, "utf8");
        if (aBuf.length !== eBuf.length || !crypto.timingSafeEqual(aBuf, eBuf)) {
          return sendJson(res, 401, { error: "Unauthorized" });
        }
        if (method === "POST") {
          const ct = String(req.headers["content-type"] || "").toLowerCase();
          const len = Number(req.headers["content-length"] || 0);
          if (len > 0 && !ct.startsWith("application/json")) {
            return sendJson(res, 415, { error: "Content-Type must be application/json" });
          }
        }
      }
      if (method === "GET" && pathname === "/api/status") {
        return sendJson(res, 200, getKeyStatus(adminDir));
      }
      if (method === "POST" && pathname === "/api/init") {
        return sendJson(res, 200, initKeypair(adminDir, false));
      }
      if (method === "GET" && pathname === "/api/clients") {
        const status = url.searchParams.get("status") || "all";
        const search = url.searchParams.get("search") || "";
        return sendJson(res, 200, { clients: listClients(adminDir, { status, search }) });
      }
      if (method === "POST" && pathname === "/api/clients") {
        const body = await readJsonBody(req);
        return sendJson(res, 201, issueClientLicense(adminDir, body));
      }
      if (method === "POST" && pathname === "/api/verify") {
        const body = await readJsonBody(req);
        return sendJson(res, 200, verifyToken(adminDir, body.token, body.hardware_id));
      }
      if (method === "GET" && pathname === "/api/export.csv") {
        const csv = toCsv(listClients(adminDir));
        res.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="orin-clients.csv"',
        });
        res.end(csv);
        return;
      }
      const renewMatch = pathname.match(/^\/api\/clients\/([^/]+)\/renew$/);
      if (method === "POST" && renewMatch) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, renewClientLicense(adminDir, decodeURIComponent(renewMatch[1]), body));
      }
      const revokeMatch = pathname.match(/^\/api\/clients\/([^/]+)\/revoke$/);
      if (method === "POST" && revokeMatch) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, revokeClientLicense(adminDir, decodeURIComponent(revokeMatch[1]), body.reason));
      }
      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`ORIN License Admin running locally at http://127.0.0.1:${port}`);
    console.log(`Data directory: ${adminDir}`);
    console.log("Press Ctrl+C to stop.");
  });
}

// ---------------------------------------------------------------------------
// Main CLI Entrypoint
// ---------------------------------------------------------------------------

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const adminDir = getAdminDir(args);

try {
  if (cmd === "init") {
    const res = initKeypair(adminDir, Boolean(args.force));
    console.log(res.created ? "Master Ed25519 keypair created." : "Existing master keypair found.");
    console.log(`Private key (KEEP SECRET): ${res.privKeyPath}`);
    console.log(`Public key (paste into server/orin-license.ts DEFAULT_PUBLIC_KEY):\n${res.pubBase64}`);
  } else if (cmd === "issue") {
    const rec = issueClientLicense(adminDir, args);
    if (args.json) {
      console.log(JSON.stringify(rec, null, 2));
    } else {
      console.log(`Issued ${rec.id} for ${rec.holder} (${rec.plan}, ${rec.expires_at_iso ? rec.expires_at_iso.slice(0, 10) : "PERPETUAL"})`);
      console.log(rec.token);
    }
  } else if (cmd === "list") {
    const rows = listClients(adminDir, { status: args.status, search: args.search });
    if (args.json) {
      console.log(JSON.stringify(rows, null, 2));
    } else if (!rows.length) {
      console.log("No clients found.");
    } else {
      for (const r of rows) {
        const exp = r.expires_at_iso ? `${r.expires_at_iso.slice(0, 10)} (${r.days_left}d)` : "PERPETUAL";
        console.log(`${r.id} | ${r.computed_status.toUpperCase().padEnd(7)} | ${r.holder} | ${r.plan} | ${r.hardware_id || "UNBOUND"} | ${exp}`);
      }
    }
  } else if (cmd === "renew") {
    const rec = renewClientLicense(adminDir, args.id, args);
    console.log(`Renewed ${rec.id} (${rec.holder}) -> expires ${rec.expires_at_iso ? rec.expires_at_iso.slice(0, 10) : "PERPETUAL"}`);
    console.log(rec.token);
  } else if (cmd === "revoke") {
    const rec = revokeClientLicense(adminDir, args.id, args.reason);
    console.log(`Marked ${rec.id} (${rec.holder}) as REVOKED (${rec.revoked_reason})`);
  } else if (cmd === "verify") {
    const token = args._[1] || args.token;
    const res = verifyToken(adminDir, token, args.hw);
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exit(1);
  } else if (cmd === "export-csv") {
    const csv = toCsv(listClients(adminDir));
    if (args.out) {
      fs.writeFileSync(path.resolve(args.out), csv, "utf8");
      console.log(`Exported CSV to ${path.resolve(args.out)}`);
    } else {
      process.stdout.write(csv);
    }
  } else if (cmd === "serve") {
    const port = parseInt(String(args.port || "4199"), 10) || 4199;
    startServer(adminDir, port);
  } else {
    console.log("ORIN Local License Admin (CLI + Web Panel)");
    console.log("  node scripts/orin-license-admin.mjs init");
    console.log("  node scripts/orin-license-admin.mjs serve [--port 4199]");
    console.log('  node scripts/orin-license-admin.mjs issue --holder "Name" [--email "..."] [--plan "ORIN Pro"] [--seats 1] [--hw "HW-..."] [--days 30 | --perpetual] [--notes "..."]');
    console.log("  node scripts/orin-license-admin.mjs list [--status active|expiring|grace|expired|revoked] [--search <q>]");
    console.log("  node scripts/orin-license-admin.mjs renew --id CL-0001 --days 30 [--hw HW-...]");
    console.log('  node scripts/orin-license-admin.mjs revoke --id CL-0001 [--reason "Refunded"]');
    console.log("  node scripts/orin-license-admin.mjs verify <ORIN1.token> [--hw HW-...]");
    console.log("  node scripts/orin-license-admin.mjs export-csv [--out clients.csv]");
  }
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
