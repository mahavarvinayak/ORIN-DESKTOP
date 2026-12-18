// GET /api/license: the licence state for the owner's own Settings (plan, seats, expiry, grace left, where it was read
// from, whether it is valid). Never the key: it is a credential, and bot shells never reach this route.
//
// One more reader: the ORIN connector on a connected server reads the state from the server's loopback and reports it
// (connector/src/customer-run.ts). Where loopback is a service (a shared server, where every bot's shell is a local caller
// too) it has no session, so it presents LICENSE_PROOF_HEADER, a digest of the licence it saved here, and gets six fields
// back. Only a caller that holds a licence this server accepted can make that digest, and such a caller could read those
// fields from the licence itself: the allowance lets nobody else in.
import type { IncomingMessage } from "node:http";

import { activateLicense, editionStatus, grantOrinLicense, licenseEverOffered, licenseFilesUsed, licenseProofMatch, licenseState, type EditionStatus, type LicenseState } from "../enterprise.ts";
import { hardwareId, orinHome } from "../hardware-id.ts";
import { getLayers } from "../layers/index.ts";
import { CONNECTOR_HEADER, LICENSE_PROOF_HEADER } from "../license-proof.ts";
import { MAX_LICENSE_BYTES } from "../license-source.ts";
import { seatDomains, seatsInUse } from "../license-seats.ts";
import { verifyLicenseWithCloudBroker } from "../orin-cloud-broker.ts";
import { ORIN_TOKEN_PREFIX, orinExpiresAt, orinPublicKey, readClockHighWaterMark, readOrinLicenseState, recordClockHighWaterMark, verifyOrinLicense, writeOrinLicense } from "../orin-license.ts";
import { ownerOrAdmin } from "../request-auth.ts";
import { PASS, type RouteContext } from "./pass.ts";

export const LICENSE_PATH = "/api/license";
export const LICENSE_ACTIVATE_PATH = "/api/license/activate";
export const ENGINE_PROVISIONING_REFUSAL = "engine provisioning requires a license";
/** The connector reads every 30 seconds; a licence it read this recently came from ORIN and is renewed by it. */
const CONNECTED_MS = 10 * 60_000;
const LAYER_PROVISIONING_PATH = /^\/api\/layers\/(?:start$|[^/]+\/(?:install|provision|skills\/install)(?:\/|$))/;

/** Installing layers provisions runtimes and engines, so it needs a licence in force: active, or inside the one grace
 * period. Limited mode still boots the app; it just installs nothing. */
export function engineProvisioningAllowed(status: EditionStatus = editionStatus()): boolean {
  return status.edition === "enterprise";
}

/** Runs ahead of the layer routes: in limited mode a manual install or provision answers with a clear refusal. */
export async function engineProvisioningRoutes({ res, path, method, json }: RouteContext): Promise<typeof PASS | void> {
  if (method !== "POST" || !LAYER_PROVISIONING_PATH.test(path) || engineProvisioningAllowed()) return PASS;
  res.setHeader("cache-control", "no-store");
  json(res, 403, { error: ENGINE_PROVISIONING_REFUSAL });
}

let connectorReadAt: number | null = null;
/** The connector's last read of any kind that reached this route: the server is connected, licensed or not yet. */
let connectorSeenAt: number | null = null;

/** What the connector reports: the server's own judgement of its licence, never its customer, features or notice. */
export function licenseForConnector(state: LicenseState) {
  return { valid: state.valid, plan: state.plan, seats: state.seats, expiresAt: state.expiresAt, graceDaysLeft: state.graceDaysLeft, source: state.source };
}

/** What the owner's Settings shows: the state, how many people can sign in now, whether licence files are used here at all
 * (false on a desktop or a Cloud home), whether the licence in force is one the ORIN connector delivered and still
 * reads, and `shown`: whether Settings has a licence card at all. That is a server that reads licence files and has, or
 * has had, a licence, or that the connector reads; a free server that never had a licence shows nothing new. */
export function licenseForSettings(state: LicenseState, now: number = Date.now()) {
  const recent = (at: number | null) => at !== null && now - at < CONNECTED_MS;
  const connected = recent(connectorReadAt) && state.source === "file";
  const files = licenseFilesUsed();
  return { ...state, seatsUsed: seatsInUse(), seatDomains: seatDomains(), files, connected, shown: files && (licenseEverOffered() || state.source !== null || recent(connectorSeenAt)) };
}

const proofOf = (req: IncomingMessage): string | undefined => {
  const value = req.headers[LICENSE_PROOF_HEADER];
  return typeof value === "string" ? value.trim() : undefined;
};

/** The key in an activation body, or null: a string, not empty, and no larger than a licence can be. */
function activationKey(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const key = (body as { key?: unknown }).key;
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_LICENSE_BYTES ? trimmed : null;
}

/** The ORIN desktop licence: verified here, bound to this computer when it names one, saved in ~/.orin. Never logs the key. */
async function activateOrin(key: string, res: RouteContext["res"], json: RouteContext["json"]): Promise<void> {
  const home = orinHome();
  let id: string;
  try {
    id = await hardwareId(home);
  } catch {
    return json(res, 503, { status: "error", plan: null, seats: null, expiresAt: null, hardwareId: null, error: "This computer's hardware fingerprint could not be read." });
  }
  const clockState = await readClockHighWaterMark(home, id);
  if (clockState.tampered) {
    return json(res, 400, { status: "invalid", plan: null, seats: null, expiresAt: null, hardwareId: id, error: "System clock state appears tampered with. Restore the correct date and time to activate this license." });
  }
  const now = Math.floor(Date.now() / 1000);
  const result = verifyOrinLicense(key, { publicKey: orinPublicKey(), hardwareId: id, now, lastSeenAt: clockState.lastSeenAt });
  if (!result.ok) {
    const claims = result.claims;
    const plan = claims?.plan ?? null;
    const seats = claims?.seats ?? null;
    const expiresAt = claims === null ? null : orinExpiresAt(claims);
    const error = result.reason === "expired"
      ? `This license expired${expiresAt === null ? "" : ` on ${expiresAt}`}. Renew it, or continue in limited mode.`
      : result.reason === "clock_tamper" ? "System clock appears to have been set backwards. Restore the correct date and time to activate this license."
        : result.reason === "hardware" ? "This license is bound to a different computer."
          : result.reason === "version" ? "This license was made for a newer version of ORIN."
            : result.reason === "signature" ? "This license's signature is not valid."
              : "This is not a valid ORIN license key.";
    return json(res, 400, { status: result.reason === "expired" ? "expired" : "invalid", plan, seats, expiresAt, hardwareId: id, error });
  }
  const remoteCheck = await verifyLicenseWithCloudBroker(key);
  if (!remoteCheck.ok) {
    return json(res, 403, { status: "invalid", plan: result.claims.plan, seats: result.claims.seats, expiresAt: orinExpiresAt(result.claims), hardwareId: id, error: remoteCheck.error });
  }
  try {
    await writeOrinLicense(home, key);
    await recordClockHighWaterMark(home, Math.max(now, clockState.lastSeenAt ?? 0, result.claims.issued_at), id);
  } catch {
    return json(res, 503, { status: "error", plan: result.claims.plan, seats: result.claims.seats, expiresAt: orinExpiresAt(result.claims), hardwareId: id, error: "This license could not be saved on this computer." });
  }
  const expiresAt = orinExpiresAt(result.claims);
  grantOrinLicense({ holder: result.claims.holder, expiresAt });
  void getLayers().lifecycle.start().catch((err: unknown) => {
    console.warn("layers: post-activation start failed", err instanceof Error ? err.message : String(err));
  });
  json(res, 200, { status: result.status, plan: result.claims.plan, seats: result.claims.seats, expiresAt, hardwareId: id });
}

// A function declaration, not a const: table.ts lists it, and a declaration is ready even when this module is the one
// imported first.
export async function licenseRoutes({ req, res, path, method, auth, json, readBody }: RouteContext): Promise<typeof PASS | void> {
  if (path === LICENSE_ACTIVATE_PATH) {
    if (method !== "POST") return json(res, 405, { error: "POST only" });
    if (!ownerOrAdmin(auth)) return json(res, 403, { error: "Only the owner or an admin can activate a licence." });
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      return json(res, 400, { status: "invalid", plan: null, seats: null, expiresAt: null });
    }
    const key = activationKey(body);
    if (key !== null && key.startsWith(ORIN_TOKEN_PREFIX)) {
      res.setHeader("cache-control", "no-store");
      return activateOrin(key, res, json);
    }
    const result = key === null ? { status: "invalid", plan: null, seats: null, expiresAt: null } : await activateLicense(key);
    const status = result.status === "active" || result.status === "grace" ? 200 : result.status === "error" ? 503 : 400;
    res.setHeader("cache-control", "no-store");
    return json(res, status, result);
  }
  if (path !== LICENSE_PATH) return PASS;
  if (method !== "GET") return json(res, 405, { error: "GET only" });
  const match = licenseProofMatch(proofOf(req));
  if (match === "in-force") connectorReadAt = Date.now();
  // Only a read this route answers marks the server as connected: the owner's loopback, or a proof it accepts.
  const connector = req.headers[CONNECTOR_HEADER] === "customer-run";
  if (connector && (ownerOrAdmin(auth) || match)) connectorSeenAt = Date.now();
  res.setHeader("cache-control", "no-store");
  if (ownerOrAdmin(auth)) {
    const base = licenseForSettings(licenseState());
    const home = orinHome();
    const hwId = await hardwareId(home).catch(() => null);
    let orin: {
      active: boolean;
      status: string;
      holder: string | null;
      plan: string | null;
      seats: number | null;
      expiresAt: string | null;
      lifetime: boolean;
    } = {
      active: editionStatus().edition === "enterprise",
      status: editionStatus().edition === "enterprise" ? "active" : "unlicensed",
      holder: base.customer ?? null,
      plan: base.plan ?? null,
      seats: base.seats ?? null,
      expiresAt: base.expiresAt ?? null,
      lifetime: editionStatus().edition === "enterprise" && base.expiresAt === null,
    };
    try {
      const check = await readOrinLicenseState(home);
      if (check.ok) {
        const exp = orinExpiresAt(check.claims);
        orin = {
          active: true,
          status: check.status,
          holder: check.claims.holder,
          plan: check.claims.plan,
          seats: check.claims.seats,
          expiresAt: exp,
          lifetime: exp === null,
        };
      }
    } catch {
      // Keep fallback status above
    }
    return json(res, 200, { ...base, hardwareId: hwId, orin });
  }
  if (match && auth.kind === "loopback" && licenseFilesUsed()) return json(res, 200, licenseForConnector(licenseState()));
  return json(res, 403, { error: "Only the owner or an admin sees this server's licence." });
}

/** For tests: forget the connector's last read. */
export function resetLicenseRouteForTests(): void {
  connectorReadAt = null;
  connectorSeenAt = null;
}
