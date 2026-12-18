#!/usr/bin/env node
/**
 * ORIN Offline Hardware-Bound License Issuer & Verifier (Ed25519)
 *
 * Token format (100% compatible with server/orin-license.ts):
 *   ORIN1.<base64url(JSON claims)>.<base64url(Ed25519 signature over "ORIN1.<base64url claims>")>
 *
 * Usage:
 *   node scripts/orin-keygen.mjs keygen --out ./orin-issuer-private.pem
 *   node scripts/orin-keygen.mjs issue --key ./orin-issuer-private.pem --holder "Acme Corp" --plan "ORIN Pro" --seats 1 --hw "HW-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" --days 365
 *   node scripts/orin-keygen.mjs issue --key ./orin-issuer-private.pem --holder "Vinayak" --plan "ORIN Founder" --seats 5 --perpetual
 *   node scripts/orin-keygen.mjs verify <ORIN1.token> [--pub <base64_spki_or_pem_path>] [--hw <HW-...>]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TOKEN_HEADER = "ORIN1";
const TOKEN_PREFIX = `${TOKEN_HEADER}.`;
const GRACE_SECONDS = 14 * 24 * 60 * 60;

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

function spkiDerToBase64(pubKeyObj) {
  return pubKeyObj.export({ type: "spki", format: "der" }).toString("base64");
}

function loadPublicKey(pubArg) {
  if (!pubArg) {
    const envPub = process.env.ORIN_LICENSE_PUBLIC_KEY?.trim();
    if (envPub) {
      return envPub.includes("BEGIN PUBLIC KEY")
        ? crypto.createPublicKey(envPub)
        : crypto.createPublicKey({ key: Buffer.from(envPub, "base64"), format: "der", type: "spki" });
    }
    const externalPubFile = path.resolve(process.cwd(), "..", "orin-issuer-public.b64");
    if (fs.existsSync(externalPubFile)) {
      const b64 = fs.readFileSync(externalPubFile, "utf8").trim();
      if (b64) return crypto.createPublicKey({ key: Buffer.from(b64, "base64"), format: "der", type: "spki" });
    }
    throw new Error("Missing --pub <base64_spki_or_pem>, ORIN_LICENSE_PUBLIC_KEY, or ../orin-issuer-public.b64");
  }
  if (fs.existsSync(pubArg)) {
    const text = fs.readFileSync(pubArg, "utf8").trim();
    return text.includes("BEGIN PUBLIC KEY")
      ? crypto.createPublicKey(text)
      : crypto.createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" });
  }
  return crypto.createPublicKey({ key: Buffer.from(pubArg, "base64"), format: "der", type: "spki" });
}

function cmdKeygen(args) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" });
  const pubBase64 = spkiDerToBase64(publicKey);

  if (args.out) {
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    try {
      fs.writeFileSync(outPath, privPem, { mode: 0o600, flag: args.force ? "w" : "wx" });
    } catch (err) {
      if (err && err.code === "EEXIST") throw new Error(`Private key already exists at ${outPath}. Pass --force to overwrite.`);
      throw err;
    }
    console.log(`Private key saved to: ${outPath} (keep this secret, NEVER commit to git)`);
  } else {
    console.log("=== PRIVATE KEY (KEEP SECRET) ===");
    console.log(privPem.trim());
  }
  console.log("=== PUBLIC KEY (SPKI Base64 for server/orin-license.ts DEFAULT_PUBLIC_KEY) ===");
  console.log(pubBase64);
}

function cmdIssue(args) {
  const keyPath = args.key || process.env.ORIN_LICENSE_PRIVATE_KEY_PATH;
  if (!keyPath || !fs.existsSync(keyPath)) {
    throw new Error("Provide --key <path/to/orin-issuer-private.pem> (or set ORIN_LICENSE_PRIVATE_KEY_PATH).");
  }
  const holder = String(args.holder || "").trim();
  if (!holder) throw new Error("Provide --holder \"Customer Name\"");
  const plan = String(args.plan || "ORIN Pro").trim();
  const seats = Math.max(1, parseInt(String(args.seats || "1"), 10) || 1);
  const nowSec = Math.floor(Date.now() / 1000);

  const claims = {
    v: 1,
    holder,
    plan,
    seats,
    issued_at: nowSec,
  };

  if (!args.perpetual) {
    const days = parseInt(String(args.days || "365"), 10);
    if (!Number.isFinite(days) || days <= 0) throw new Error("--days must be a positive integer (or pass --perpetual)");
    claims.expires_at = nowSec + days * 24 * 60 * 60;
  }

  if (args.hw) {
    const hw = String(args.hw).trim().toUpperCase();
    if (!/^HW-[0-9A-F]{4}(-[0-9A-F]{4}){5}$/.test(hw)) {
      throw new Error(`Invalid hardware ID format: ${hw} (expected HW-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX)`);
    }
    claims.hardware_id = hw;
  }

  const privKey = crypto.createPrivateKey(fs.readFileSync(keyPath, "utf8"));
  const claimsB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const signingInput = Buffer.from(`${TOKEN_HEADER}.${claimsB64}`, "utf8");
  const sigB64 = crypto.sign(null, signingInput, privKey).toString("base64url");
  const token = `${TOKEN_PREFIX}${claimsB64}.${sigB64}`;

  if (args.json) {
    console.log(JSON.stringify({ token, claims }, null, 2));
  } else {
    console.log(token);
  }
}

function cmdVerify(args) {
  const token = String(args._[1] || "").trim();
  if (!token) throw new Error("Provide a license token: node scripts/orin-keygen.mjs verify <ORIN1.token>");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_HEADER || !parts[1] || !parts[2]) {
    console.error("INVALID: malformed token segments");
    process.exit(1);
  }
  const [, claimsB64, sigB64] = parts;
  const pubKey = loadPublicKey(args.pub);
  const sigOk = crypto.verify(null, Buffer.from(`${TOKEN_HEADER}.${claimsB64}`, "utf8"), pubKey, Buffer.from(sigB64, "base64url"));
  if (!sigOk) {
    console.error("INVALID: Ed25519 signature verification failed");
    process.exit(1);
  }
  const claims = JSON.parse(Buffer.from(claimsB64, "base64url").toString("utf8"));
  if (claims.v !== 1) {
    console.error(`INVALID: unsupported version ${claims.v}`);
    process.exit(1);
  }
  if (claims.hardware_id) {
    const providedHw = args.hw ? String(args.hw).trim().toUpperCase() : "";
    if (!providedHw || providedHw !== claims.hardware_id.toUpperCase()) {
      console.error(`INVALID: hardware mismatch (expected ${claims.hardware_id}, got ${providedHw || "none"})`);
      process.exit(1);
    }
  }
  const nowSec = Math.floor(Date.now() / 1000);
  let status = "active";
  if (claims.expires_at !== undefined && nowSec >= claims.expires_at) {
    status = nowSec < claims.expires_at + GRACE_SECONDS ? "grace" : "expired";
  }
  const expiresAt = claims.expires_at ? new Date(claims.expires_at * 1000).toISOString() : "perpetual";
  console.log(JSON.stringify({ ok: status !== "expired", status, claims, expiresAt }, null, 2));
  if (status === "expired") process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];

try {
  if (cmd === "keygen") cmdKeygen(args);
  else if (cmd === "issue") cmdIssue(args);
  else if (cmd === "verify") cmdVerify(args);
  else {
    console.log("ORIN License CLI (Ed25519 offline hardware-bound keys)");
    console.log("  node scripts/orin-keygen.mjs keygen --out <private.pem>");
    console.log("  node scripts/orin-keygen.mjs issue --key <private.pem> --holder <name> [--plan <plan>] [--seats <n>] [--hw <HW-...>] [--days <n> | --perpetual]");
    console.log("  node scripts/orin-keygen.mjs verify <ORIN1.token> [--pub <spki_b64_or_pem>] [--hw <HW-...>]");
  }
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
